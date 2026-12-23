// A local trait and its static implementations share one checked set of
// associated types. Distinct receiver shapes have distinct factories.
// A Rust generic may need layout information in addition to its TS type.
import {attributeComment} from "./item-attributes";
import {type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {attributes,declaration,type Declaration,type RecordIndex} from "./record-index";
import {indent} from "./record-code";
import {itemEnd} from "./rust";
import {readDirective,visibility,type Directives,type Use} from "./use";
import {scalar,types,type Method,type Type} from "./receiver-types";
import {InputPaths} from "./input-paths";
import {InputContracts} from "./input-contracts";
import {helper,implementation,resolveType,trait} from "./associated-impl-types";
import {helperBody,methodBody,type Call} from "./associated-impl-calls";

type Entry={d:Declaration;at:number;kind:string};
function parse(tokens:Row){
  const row:Row=[],comments=new Map<number,Row>();
  const groups:Use[][]=[],items:Entry[]=[];
  for(const token of tokens){
    if(token.startsWith("//"))comments.set(row.length,[...comments.get(row.length)??[],token]);
    else row.push(token);
  }
  for(let i=0;i<row.length;){
    const start=visibility(row,attributes(row,i).end).end,kind=row[start],end=itemEnd(row,start);
    if(end<=start)return;
    if(kind==="use"&&start===i&&!items.length){
      const dir:Directives={uses:[],modules:[]};
      if(readDirective(row,i,dir)!==end||dir.uses.some(u=>u.vis||u.extern))return;
      groups.push(dir.uses);
    }else{
      if(!["trait","impl","fn"].includes(kind))return;
      items.push({d:declaration(row.slice(i,end)),at:i,kind});
    }
    i=end;
  }
  const traits=items.filter(e=>e.kind==="trait");
  if(traits.length!==1||!items.some(e=>e.kind==="impl"))return;
  const pending=[...comments];let cursor=0;
  function notes(end:number){
    const lines:Row=[];
    while(cursor<pending.length&&pending[cursor][0]<end)lines.push(...pending[cursor++][1]);
    return lines;
  }
  return {items,groups,notes,base:traits[0]};
}

function translate(plan:NonNullable<ReturnType<typeof parse>>,ctx:RecordIndex,compat:string){
  const {items,groups,notes}=plan,{scope}=ctx,base=trait(scope,plan.base.d);
  const native=new Set<string>(),contracts=new InputContracts(ctx),helpers=new Map<string,Call>();
  const names=new Set([base.name]);
  let memory:Use|undefined;
  const uses=groups.map(g=>g.filter(u=>{
    if(u.glob||u.path.at(-1)!=="mem")return true;
    const direct=scope.find([...u.path,"needs_drop"]),local=scope.find([u.local,"needs_drop"]);
    if(!direct?.external||!/^(?:std|core)::mem::needs_drop$/.test(direct.external))return true;
    if(memory||names.has(u.local)||!["fn","external"].includes(direct.kind)||
       local?.external!==direct.external||local.owner!==direct.owner||local.name!==direct.name)
      throw SyntaxError("ambiguous memory import");
    typeName(u.local);
    memory=u;
    names.add(u.local);
    return false;
  }));
  const paths=new InputPaths(ctx,uses);
  for(const u of uses.flat()){
    if(u.glob)continue;
    if(names.has(u.local))throw SyntaxError("duplicate local import "+u.local);
    names.add(u.local);
  }
  if([...base.slots.keys()].some(k=>names.has(k)))throw SyntaxError("shadowed associated type");
  let readsMemory=false;
  for(const {kind,d} of items){
    if(kind!=="fn")continue;
    const op=helper(scope,d),name=typeName(op.fn.name);
    if(names.has(name)||name!==op.fn.name)throw SyntaxError("duplicate or invalid static operation "+name);
    names.add(name);
    for(const t of [...op.args,op.returns])contracts.observe(t,op.vars);
    const call=helperBody(scope,contracts,op,memory);
    if(call.type)readsMemory=true;
    helpers.set(name,{...op,...call});
  }
  if(!!memory!==readsMemory)throw SyntaxError("unused memory import");
  function show(t:Type):string{
    if(t.name==="()")return "void";
    if(!t.binding&&t.name.startsWith("Self::"))return t.name.slice(6);
    if(!t.binding&&scalar(t.name))return t.name==="bool"?"boolean":t.name.endsWith("64")?"bigint":"number";
    if(!t.binding&&(t.name==="Option"||t.name==="Result"))native.add(t.name);
    const name=t.binding?paths.bound(t.binding):t.name;
    return name+types(t.args.map(show));
  }
  function evidence(type:string){
    if(!memory)throw SyntaxError("missing memory import");
    return memory.local+": "+memory.local+"<"+type+">";
  }
  function args(fn:Method,render:(r:Row)=>string,extra?:string){
    const values=fn.params.map(p=>p.name+": "+render(p.type));
    if(extra)values.push(extra);
    return "("+values.join(", ")+")";
  }
  function annotations(d:Declaration){
    return d.attrs.map(a=>attributeComment(["#","[",...a,"]"]));
  }
  function render({kind,d,at}:Entry){
    const prefix=d.vis?"export ":"",row=d.row;
    const result:Row=[...notes(at+1),...annotations(d)];
    if(kind==="fn"){
      const call=helpers.get(row[d.start+1])!;
      const {fn,vars}=call;
      const param=args(fn,r=>show(resolveType(scope,r,vars)),call.type?evidence(call.type):undefined);
      result.push(...notes(at+row.length),prefix+"function "+fn.name+types([...vars.types.keys()])+param+
        ": "+show(call.returns)+" {",indent(call.body),"}");
      return result;
    }
    const impl=kind==="trait"?undefined:implementation(scope,d,base);
    const methods=impl?.methods??base.methods;
    const vars=impl?.vars??base.vars;
    if(memory&&vars.types.has(memory.local))throw SyntaxError("shadowed memory descriptor");
    const aliases:Row=[],lines:Row=[],nonnull=new Set<string>();
    let drop:string|undefined;
    for(let i=row.indexOf("{")+1;i<row.length-1;){
      const j=attributes(row,i).end,end=itemEnd(row,j);
      const name=row[j+1],item=declaration(row.slice(i,end));
      if(row[j]==="type"){
        if(lines.length)throw SyntaxError("interleaved associated types");
        aliases.push(...notes(at+end),...annotations(item));
        if(impl){
          const t=resolveType(scope,impl.slots.get(name)!,impl.vars);
          contracts.observe(t,impl.vars);
          aliases.push("type "+name+" = "+show(t)+";");
        }else aliases.push(name+(name===[...base.slots.keys()].at(-1)?"":","));
      }else{
        const fn=methods.get(name)!;
        const start=fn.body?end-fn.body.length-1:end;
        lines.push(...notes(at+start),...annotations(item));
        if(!impl){
          const type=(r:Row)=>show(resolveType(scope,r,base.vars));
          lines.push(name+args(fn,type)+": "+type(fn.result)+";");
        }else{
          const method=methodBody(scope,contracts,impl,fn,helpers,memory);
          if(method.drop&&drop&&drop!==method.drop)throw SyntaxError("multiple drop descriptors required");
          drop??=method.drop;
          if(method.nonnull)nonnull.add(method.nonnull);
          if(method.ok)native.add("Ok");
          const type=(r:Row)=>show(resolveType(scope,impl.expand(r),impl.vars));
          lines.push(name+args(fn,type)+" {",...notes(at+end).map(indent),indent("return "+method.code+";"),"},");
        }
      }
      i=end;
    }
    if(!impl){
      result.push(prefix+"interface "+base.name+"<"+[...base.vars.types.keys()].join(", ")+",",
        ...aliases.map(indent),"> {",...lines.map(indent),"}");
    }else{
      if(names.has(impl.name))throw SyntaxError("ambiguous trait implementation "+impl.name);
      names.add(impl.name);
      const params=[...impl.vars.types.keys()].map(name=>name+(nonnull.has(name)?" extends {}":""));
      // Associated aliases are scoped by the same binders as the methods.
      result.push("export function "+impl.name+types(params)+"("+(drop?evidence(drop):"")+") {",
        ...aliases.map(indent),"    return {",...lines.map(line=>indent(indent(line))),"    };","}");
    }
    result.push(...notes(at+row.length));
    return result;
  }
  const header=notes(items[0].at),result=items.flatMap(e=>[...render(e),""]);
  if([...native].some(n=>names.has(n)))throw SyntaxError("shadowed standard type");
  const imports=paths.render();
  const builtins=[...native];
  if(memory)builtins.unshift(memory.local==="mem"?"mem":"mem as "+memory.local);
  if(builtins.length)imports.unshift("import { "+builtins.join(", ")+" } from "+JSON.stringify(compat)+";");
  contracts.publish();
  return [...header,...imports,"",...result,...notes(Infinity)].join("\n").trim()+"\n";
}

export function associatedImpl(tokens:Row,index:()=>RecordIndex,compat:string){
  if(!["trait","impl","type","fn"].every(t=>tokens.includes(t)))return;
  try{
    const plan=parse(tokens);
    if(plan)return translate(plan,index(),compat);
  }catch(error){
    if(!(error instanceof SyntaxError))throw error;
  }
}
