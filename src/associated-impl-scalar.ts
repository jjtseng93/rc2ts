// Implement scalar record methods on their owning class. Collection
// aliases are types only. Verify the full Rust identity of the trait,
// builder, and each collection before using the native contracts.
import {attributeComment,metadataAttribute} from "./item-attributes";
import {genericBindings,parametersAt,parts,type Row} from "./item-syntax";
import {pathAt,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {indent,stringToken} from "./record-code";
import {RecordFunctions} from "./record-functions";
import {renderImports} from "./record-projection";
import {RecordSchema,ref,scalar,type Definition} from "./record-schema";
import {members,method,types,type Method} from "./receiver-types";
import {groupEnd} from "./rust";
import {implementationItems} from "./associated-impl-syntax";

type Plan=NonNullable<ReturnType<typeof implementationItems>>;
function identity(b:RecordBinding|undefined){
  if(!b)return;
  const path=b.external??(!b.owner.local?b.owner.id+"::"+b.name:"");
  if(/^(?:std|core)::hash::Hasher$/.test(path))return "Hasher";
  if(/^(?:std|core)::hash::BuildHasherDefault$/.test(path))return "BuildHasherDefault";
  if(/^std::collections::(?:hash::map::)?HashMap$/.test(path))return "HashMap";
  if(/^std::collections::(?:hash::set::)?HashSet$/.test(path))return "HashSet";
  if(/^indexmap::(?:map::)?IndexMap$/.test(path))return "IndexMap";
}

function checkHasher(fn:Method){
  const {receiver,params,result,name}=fn;
  if(name==="finish"&&receiver==="shared"&&!params.length&&result.join("")==="u64")return;
  if(receiver==="mut"&&params.length===1&&!result.length){
    const input=params[0].type.join("");
    if(name==="write"&&input==="&[u8]")return;
    if(/^write_[ui](?:8|16|32|64|size)$/.test(name)&&input===name.slice(6))return;
  }
  throw SyntaxError("incompatible Hasher method "+name);
}

class ScalarMethods extends RecordFunctions{
  debug=true;
  // This module consists exclusively of the classes and their type
  // aliases. Only these methods can access a private Rust field.
  place(row:Row){
    const place=super.place(row);
    const owner=this.locals.get(row[0]);
    const field=row.length===3&&owner?.type.def?.fields?.get(row[2]);
    if(field&&!field.vis)return {...place,code:owner!.code+".#"+field.name};
    return place;
  }
  statement(row:Row):string{
    const op=row[0];
    if(!["unimplemented","debug_assert_eq"].includes(op)||row[1]!=="!")return super.statement(row);
    if(row[2]!=="("||groupEnd(row,2)!==row.length||!this.scope.prelude(op)||
       this.scope.macro([op])?.owner.local||this.locals.has(op))
      throw SyntaxError("unverified macro "+op);
    const args=parts(row.slice(3,-1),true),count=op==="unimplemented"?0:2;
    const message=args[count]?.length===1?stringToken(args[count][0]):undefined;
    if(args.length!==count&&(args.length!==count+1||message===undefined||/[{}]/.test(message)))
      throw SyntaxError("expected a literal panic message");
    const values:Row=[];
    if(count){
      // A left-hand integer literal obtains its width from the other
      // operand. JS must compare two bigints for a Rust u64 assertion.
      const first=/^\d/.test(args[0][0])?1:0;
      const known=this.expr(args[first]);
      if(known.type.def||!scalar.test(known.type.name)||known.type.name==="str")
        throw SyntaxError("expected a scalar assertion");
      values[first]=known.code;
      values[1-first]=this.expr(args[1-first],known.type).code;
      if(!this.debug)return "";
    }
    if(message!==undefined)values.push(JSON.stringify(message));
    return this.use(op,true)+"("+values.join(", ")+");";
  }
  render(fn:Method,def:Definition){
    checkHasher(fn);
    this.locals=new Map([["self",{type:ref(def.name,[],def),code:"this",mutable:fn.receiver==="mut"}]]);
    const args=fn.params.map(p=>{
      const key=typeName(p.name),type=this.schema.type(this.scope,p.type);
      if(this.locals.has(key))throw SyntaxError("duplicate parameter "+key);
      this.locals.set(key,{code:key,type});
      return key+": "+this.type(type);
    });
    const result=fn.result.length?this.schema.type(this.scope,fn.result):undefined;
    const returns=result?": "+this.type(result):"";
    return fn.name+"("+args.join(", ")+")"+returns+" {\n"+indent(this.body(fn.body!,result))+"\n}";
  }
}

function translate({groups,items,notes}:Plan,ctx:RecordIndex,debug:boolean){
  const {scope}=ctx,schema=new RecordSchema(),code=new ScalarMethods(schema,scope,ctx.env);
  code.debug=debug;
  const names=new Map<string,string>(),records=new Map<string,Definition>();
  const classes=new Map<string,{trait:string;open:number}>();
  for(const u of groups.flat()){
    const origin=identity(scope.find(u.path));
    if(!origin||u.glob||u.selfImport||u.extern||names.has(u.local)||identity(scope.find([u.local]))!==origin)
      throw SyntaxError("invalid standard import");
    names.set(typeName(u.local),origin);
  }
  function imported(key:string){
    const id=names.get(key);
    if(!id)throw SyntaxError("unbound collection alias "+key);
    return code.use(id,false,undefined,key);
  }
  for(const {kind,d} of items){
    const {row,start,attrs}=d;
    if(kind==="struct"){
      const name=typeName(row[start+1]),b=scope.find([name]);
      const derives=attrs.filter(a=>!metadataAttribute(a));
      if(records.has(name)||!b||b.kind!=="struct"||b.name!==name||b.owner!==scope||
         derives.length!==1||derives[0].join("")!=="derive(Default)"||!scope.prelude("Default"))
        throw SyntaxError("expected local defaultable struct");
      const def=schema.include(b);
      if(!def.fields?.size||def.decl?.row.join(" ")!==row.join(" "))throw SyntaxError("mismatched record");
      records.set(name,def);
    }else if(kind==="impl"){
      const p=pathAt(row,start+1),trait=p.path[0],name=typeName(row[p.end+1]);
      if(d.vis||attrs.some(a=>!metadataAttribute(a))||p.path.length!==1||names.get(trait)!=="Hasher"||
         row[p.end]!=="for"||row[p.end+2]!=="{"||classes.has(name))
        throw SyntaxError("unsupported scalar trait implementation");
      classes.set(name,{trait,open:p.end+2});
    }
  }
  if(!classes.size||records.size!==classes.size)throw SyntaxError("missing local implementation");

  function alias(row:Row,vars:Set<string>):string{
    const p=pathAt(row),g=parametersAt(row,p.end),key=p.path[0];
    if(g.end!==row.length)throw SyntaxError("unexpected alias suffix");
    if(p.path.length===1&&vars.has(key)&&!g.params.length)return key;
    const id=identity(scope.find(p.path));
    if(!id||!["HashMap","HashSet","IndexMap"].includes(id)||g.params.length!==(id==="HashSet"?2:3))
      throw SyntaxError("unsupported native collection");
    const name=p.path.length===2&&id==="IndexMap"&&p.path[0]==="indexmap"&&p.path[1]===id
      ?code.use("indexmap")+".IndexMap":p.path.length===1?imported(key):undefined;
    const builder=g.params.at(-1)!,b=pathAt(builder),app=parametersAt(builder,b.end);
    if(!name||b.path.length!==1||names.get(b.path[0])!=="BuildHasherDefault"||
       app.end!==builder.length||app.params.length!==1||app.params[0].length!==1)
      throw SyntaxError("expected a default hasher builder");
    const hasher=app.params[0][0];
    if(!records.has(hasher)||vars.has(hasher))throw SyntaxError("unexpected hasher target");
    const args=g.params.slice(0,-1).map(r=>alias(r,vars));
    args.push(imported(b.path[0])+"<"+hasher+">");
    return name+types(args);
  }

  const header=notes(items[0].at),lines:Row=[],aliases=new Set<string>();
  let pending:string|undefined;
  for(const {kind,d,at} of items){
    const {row,start,attrs}=d,prefix=d.vis?"export ":"",end=at+row.length;
    const docs=attrs.map(a=>attributeComment(["#","[",...a,"]"]));
    if(kind==="type"){
      const name=typeName(row[start+1]),g=parametersAt(row,start+2),vars=genericBindings(g.params).types;
      if(pending||attrs.some(a=>!metadataAttribute(a))||g.params.some(p=>p.length!==1)||
         row[g.end]!=="="||row.at(-1)!==";"||aliases.has(name)||records.has(name)||names.has(name)||
         [...vars].some(n=>names.has(n)||records.has(n)))
        throw SyntaxError("invalid collection alias "+name);
      const rhs=row.slice(g.end+1,-1);
      if([...vars].some(v=>!rhs.includes(v)))throw SyntaxError("unused collection parameter");
      const target=alias(rhs,vars);
      aliases.add(name);
      lines.push(...notes(end),...docs,prefix+"type "+name+types([...vars])+" = "+target+";");
    }else if(kind==="struct"){
      const name=row[start+1],def=records.get(name)!,base=classes.get(name);
      if(pending||!base||names.has(name))throw SyntaxError("expected matching scalar implementation");
      pending=name;
      lines.push("",...notes(end),...docs,prefix+"class "+name+" implements "+imported(base.trait)+" {");
      for(const f of def.fields!.values()){
        if(f.ref.def||!scalar.test(f.ref.name)||f.ref.name==="str"||["constructor","default"].includes(f.name))
          throw SyntaxError("expected a defaultable scalar field");
        const value=f.initial?code.expr(f.initial,f.ref).code:f.ref.name==="bool"?"false":f.ref.name.endsWith("64")?"0n":"0";
        lines.push(indent((f.vis?"":"#")+f.name+": "+code.type(f.ref)+" = "+value+";"));
      }
      lines.push(indent("static default() { return new "+name+"(); }"));
    }else{
      const impl=pending&&classes.get(pending);
      if(!impl||!pending||row[impl.open-1]!==pending)throw SyntaxError("implementation order");
      const def=records.get(pending)!,seen=new Set<string>();
      let cursor=at+impl.open+1;
      lines.push(...notes(cursor).map(indent),...docs.map(indent));
      for(const item of members(row,impl.open)){
        const fn=method(item);
        if(!fn?.body||item.vis||item.row[item.start]!=="fn"||fn.generics.length||fn.predicates.length||
           seen.has(fn.name)||def.fields!.has(fn.name)||item.attrs.some(a=>!metadataAttribute(a)))
          throw SyntaxError("invalid scalar operation");
        cursor+=item.row.length;
        seen.add(fn.name);
        lines.push("",...notes(cursor).map(indent),
          ...item.attrs.map(a=>indent(attributeComment(["#","[",...a,"]"]))),indent(code.render(fn,def)));
      }
      for(const required of ["finish","write"])if(!seen.has(required))throw SyntaxError("missing method "+required);
      lines.push(...notes(end).map(indent),"}");
      pending=undefined;
    }
  }
  if(pending||[...names.keys()].some(k=>!code.imports.has(k)))throw SyntaxError("unused scalar input");
  for(const k of code.imports.keys())if(records.has(k)||aliases.has(k))throw SyntaxError("conflicting import "+k);
  const imports=renderImports(code.imports,()=>{throw SyntaxError("unexpected extra module");},[...names.keys()]);
  return [...header,...imports,"",...lines,...notes(Infinity)].join("\n").trim()+"\n";
}

export function scalarTrait(tokens:Row,index:()=>RecordIndex,debug:boolean){
  if(!["struct","impl","for","fn","derive"].every(t=>tokens.includes(t)))return;
  try{
    const plan=implementationItems(tokens,["struct","type","impl"]);
    if(plan)return translate(plan,index(),debug);
  }catch(error){
    if(!(error instanceof SyntaxError))throw error;
  }
}
