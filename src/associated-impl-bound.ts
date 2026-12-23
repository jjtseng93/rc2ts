// A blanket impl can require a second trait on an unconstrained runtime
// type. Pass the implementation of that trait under the Rust type's name.
// Unlike an instance call this also handles methods without a receiver.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {bind,constraints,members,method,types,wherePredicates,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {Declaration,RecordIndex,RecordScope} from "./record-index";
import {groupEnd} from "./rust";

function annotations(d:Declaration){
  if(!d.attrs.every(a=>metadataAttribute(a)))throw SyntaxError("unsupported trait attribute");
  return d.attrs.map(a=>attributeComment(["#","[",...a,"]"]));
}

function identifier(name:string){
  if(typeName(name)!==name||name==="constructor")throw SyntaxError("unsupported trait identifier "+name);
  return name;
}

type Signature={receiver:boolean;params:{name:string;type:string}[];result:string};
type Operation=Signature&{fn:Method;offset:number};
function operations(d:Declaration,open:number,params:Map<string,string>,body:boolean){
  const methods=new Map<string,Operation>();
  function parameter(row:Row){
    const type=row.length===1&&params.get(row[0]);
    if(!type)throw SyntaxError("expected a type parameter");
    return type;
  }
  let offset=open+1;
  for(const item of members(d.row,open)){
    const fn=method(item);
    if(!fn||item.vis||item.row[item.start]!=="fn"||!!fn.body!==body||fn.generics.length||
       fn.predicates.length||fn.receiver&&fn.receiver!=="value"||methods.has(identifier(fn.name)))
      throw SyntaxError("unsupported trait operation");
    const args=fn.params.map(p=>({name:identifier(p.name),type:parameter(p.type)}));
    if(args.some(p=>p.name==="self")||new Set(args.map(p=>p.name)).size!==args.length)
      throw SyntaxError("duplicate method parameter");
    if(fn.receiver)args.unshift({name:"self",type:params.get("Self")!});
    methods.set(fn.name,{fn,offset,receiver:!!fn.receiver,params:args,result:parameter(fn.result)});
    offset+=item.row.length;
  }
  if(!methods.size)throw SyntaxError("expected trait methods");
  return methods;
}

function contract(scope:RecordScope,{d}:Entry){
  const {row,start}=d,name=identifier(row[start+1]),g=parametersAt(row,start+2),binding=scope.find([name]);
  if(!binding||binding.owner!==scope||binding.kind!=="trait"||g.params.some(p=>p.length!==1)||
     scope.source().items.get(name)?.row.join(" ")!==row.join(" "))
    throw SyntaxError("unverified local trait "+name);
  const params=[...bind(g.params).keys(),"Self"];
  if(params.includes(name))throw SyntaxError("shadowed trait "+name);
  const methods=operations(d,g.end,new Map(params.map(p=>[p,p])),false);
  return {name,params,methods,prefix:d.vis?"export ":""};
}
type Trait=ReturnType<typeof contract>;
function instantiate(trait:Trait,args:Row){
  if(trait.params.length!==args.length)throw SyntaxError("invalid trait arity");
  const names=new Map(trait.params.map((n,i)=>[n,args[i]]));
  return (name:string):Signature=>{
    const fn=trait.methods.get(name);
    if(!fn)throw SyntaxError("unknown trait method "+name);
    return {receiver:fn.receiver,result:names.get(fn.result)!,
      params:fn.params.map(p=>({...p,type:names.get(p.type)!}))};
  };
}

type Evidence={signature:ReturnType<typeof instantiate>;type:string};
function expression(op:Operation,required:Map<string,Evidence>){
  const values=new Map(op.params.map(p=>[p.name,p.type]));
  function emit(row:Row,type:string):string{
    if(row.length===1&&values.get(row[0])===type){
      // The method owns each parameter. There is no Copy bound.
      values.delete(row[0]);
      return row[0];
    }
    const [owner,sep,name,open]=row,evidence=required.get(owner);
    if(!evidence||sep!=="::"||open!=="("||groupEnd(row,3)!==row.length)
      throw SyntaxError("expected a bound method call");
    const fn=evidence.signature(name),args=parts(row.slice(4,-1));
    if(fn.result!==type||fn.params.length!==args.length)
      throw SyntaxError("mismatched bound method "+name);
    return "this."+owner+"."+name+"("+args.map((r,i)=>emit(r,fn.params[i].type)).join(", ")+")";
  }
  return emit(op.fn.body!,op.result);
}

function implementation(scope:RecordScope,d:Declaration,traits:Map<string,Trait>){
  const {row,start}=d,g=parametersAt(row,start+1),locals=bind(g.params);
  const trait=traits.get(row[g.end]),applied=parametersAt(row,g.end+1),target=row[applied.end+1];
  if(!trait||d.vis||row[applied.end]!=="for"||!locals.has(target)||
     applied.params.some(r=>r.length!==1||!locals.has(r[0])))
    throw SyntaxError("unexpected blanket impl target");
  const params=[...locals.keys()],args=[...applied.params.map(p=>p[0]),target];
  if(params.some(p=>!args.includes(p)||traits.has(p)))throw SyntaxError("unconstrained or shadowed type parameter");
  const where=wherePredicates(row,applied.end+2);
  const predicates=[...g.params.filter(p=>p.length>1),...where.rows];
  const required=new Map<string,Evidence>();
  for(const [name,type] of constraints(scope,predicates,locals)){
    const base=traits.get(type.name);
    if(!base||type.binding?.owner!==scope||type.binding.name!==base.name||type.copy||
       type.args.some(t=>t.binding||t.borrow||t.args.length||!locals.has(t.name)))
      throw SyntaxError("unsupported trait requirement");
    const actual=[...type.args.map(t=>t.name),name];
    required.set(name,{signature:instantiate(base,actual),type:base.name+types(actual)});
  }
  const names=new Map(params.map(p=>[p,p]));
  names.set("Self",target);
  const methods=operations(d,where.end,names,true),signature=instantiate(trait,args);
  if(methods.size!==trait.methods.size)throw SyntaxError("missing trait operation");
  for(const [name,op] of methods){
    const expected=signature(name);
    if(required.has(name)||op.receiver!==expected.receiver||op.result!==expected.result||
       op.params.length!==expected.params.length||op.params.some((p,i)=>required.has(p.name)||p.type!==expected.params[i].type))
      throw SyntaxError("mismatched trait implementation "+name);
  }
  return {trait,params,methods,required};
}

export function boundImpl(tokens:Row,index:()=>RecordIndex){
  if(!["trait","impl","fn"].every(t=>tokens.includes(t)))return;
  try{
    const plan=implementationItems(tokens,["trait","impl"]);
    if(!plan||plan.groups.length)return;
    const {items,notes}=plan,{scope}=index(),traits=new Map<string,Trait>(),implemented=new Set<string>();
    for(const entry of items){
      if(entry.kind!=="trait")continue;
      const trait=contract(scope,entry);
      if(traits.has(trait.name))throw SyntaxError("duplicate trait "+trait.name);
      traits.set(trait.name,trait);
    }
    const lines:Row=[];
    for(const {d,at,kind} of items){
      const impl=kind==="impl"?implementation(scope,d,traits):undefined;
      const {name,prefix,params,methods}=impl?.trait??traits.get(d.row[d.start+1])!;
      const body:Row=[];
      lines.push(...notes(at+1),...annotations(d));
      if(impl){
        if(implemented.has(name))throw SyntaxError("overlapping trait implementations");
        implemented.add(name);
        const evidence=[...impl.required].map(([key,b])=>key+": "+b.type).join(", ");
        lines.push(prefix+"function "+name+types(impl.params)+"("+evidence+") {");
      }else lines.push(prefix+"interface "+name+types(params)+" {");
      for(const [key,op] of impl?.methods??methods){
        const {fn,offset}=op,end=at+offset+fn.decl.row.length;
        body.push(...notes(end-(fn.body?fn.body.length+1:0)),...annotations(fn.decl));
        const head=key+"("+op.params.map(p=>p.name+": "+p.type).join(", ")+"): "+op.result;
        if(!impl)body.push(head+";");
        else{
          body.push(head+" {",...notes(end).map(indent),
            indent("return "+expression(op,impl.required)+";"),"},");
        }
      }
      if(impl){
        // Keep the concrete provider on the same receiver as the method.
        // A captured callback merges unrelated callees in Native AOT.
        const entries=[...impl.required.keys()];
        if(entries.some(key=>impl.methods.has(key)||key==="__proto__"))
          throw SyntaxError("bound conflicts with an associated method");
        lines.push("    return {",...entries.map(k=>"        "+k+","),
          ...body.map(s=>indent(indent(s))),entries.length?"    } as const;":"    };");
      }else lines.push(...body.map(indent));
      lines.push(...notes(at+d.row.length).map(indent),"}","");
    }
    return [...lines,...notes(Infinity)].join("\n").trim()+"\n";
  }catch(error){
    if(!(error instanceof SyntaxError))throw error;
  }
}
