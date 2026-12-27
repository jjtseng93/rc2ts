// Compose a numeric FromStr implementation with local enum factories.
// The full module is eligible only when every enabled item and method is
// emitted. Partial factories remain available to other callers separately.
import {functionHeader,parts,type Row} from "./item-syntax";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {itemEnd} from "./rust";
import {recordFields,typeName} from "./record-fields";
import {attributes,type Declaration,type RecordIndex} from "./record-index";
import {members,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {RecordSchema} from "./record-schema";
import {recordFamily} from "./record-modules";
import {RecordFunctions,signature} from "./record-functions";
import {projectionUses,renderImports,publishProjections} from "./record-projection";
import {factory} from "./record-factories";
import {parseMethod,standard,type Numbers} from "./numeric-parse";
import {displayMethod} from "./numeric-display";
import {numericMethod} from "./numeric-match";
import {visibility} from "./use";

function checked(d:Declaration){
  const m=method(d);
  if(!m||!m.body||m.generics.length||m.predicates.length||d.row[d.start]!=="fn"||
     !d.attrs.every(a=>metadataAttribute(a)))throw SyntaxError("unsupported numeric method");
  return m;
}

function numericClass(r:Numbers,code:RecordFunctions,d:Declaration,parse:Method,error:string,methods:Map<string,Method>){
  const {name,fields}=r;
  if(!d.attrs.every(a=>metadataAttribute(a)||a[0]==="derive"&&a[1]==="("&&
     parts(a.slice(2,-1)).every(p=>p.length===1&&["Copy","Clone","PartialEq","Eq","PartialOrd","Ord","Hash","Debug"].includes(p[0])&&r.scope.prelude(p[0]))))
    throw SyntaxError("unsupported derived number record");
  const params=[...fields].map(([id,type])=>"public "+id+": "+r.use(type));
  const head=(d.vis&&d.vis!=="self"?"export ":"")+"class "+name+" {";
  const result=[head,indent("constructor("+params.join(", ")+") {}"),indent(parseMethod(r,parse,error))];
  for(const m of methods.values()){
    if(["constructor","from_str","prototype","name","length"].includes(m.name)||fields.has(m.name))
      throw SyntaxError("conflicting member "+m.name);
    result.push(indent(m.result[0]==="impl"?displayMethod(r,m,code):numericMethod(r,m,code,methods)));
  }
  return result.join("\n")+"\n}";
}

function moduleItems(tokens:Row,ctx:RecordIndex){
  const {scope}=ctx;
  const clean=tokens.filter(s=>!s.startsWith("//")),source=scope.source();
  if(source.tokens.length!==clean.length||clean.some((t,i)=>t!==source.tokens[i]))
    throw SyntaxError("numeric module changed after indexing");
  const notes=new Map<string,Row>(),order:Row=[],all=new Set<string>();
  let i=0,count=0;
  for(let at=0;at<clean.length;){
    const attr=attributes(clean,at),start=visibility(clean,attr.end).end;
    const end=itemEnd(clean,start),kind=clean[start];
    if(end<=at||!["use","fn","struct","enum","impl"].includes(kind))throw SyntaxError("unsupported companion "+kind);
    if(kind==="use"&&attr.end!==start)throw SyntaxError("unhandled reexport");
    const id=kind==="impl"?clean[clean[start+2]==="for"?start+3:start+1]:kind==="use"?"":clean[start+1];
    if(kind!=="impl"&&kind!=="use"){
      if(all.has(id))throw SyntaxError("duplicate numeric module item");
      all.add(id);order.push(id);
    }
    const block=notes.get(id)??[];
    for(const a of attr.attrs)block.push(attributeComment(["#","[",...a,"]"]));
    for(;i<tokens.length&&count<end;i++){
      if(tokens[i].startsWith("//"))block.push(tokens[i]);
      else count++;
    }
    notes.set(id,block);
    at=end;
  }
  return {source,notes,order,footer:tokens.slice(i)};
}

export function numericRecords(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("struct")||!tokens.includes("impl")||!tokens.includes("from_str")||
     !tokens.includes("parse")||!tokens.includes("type")||!tokens.includes("Err")||
     !tokens.some((id,i)=>id==="impl"&&tokens[i+2]==="for"&&tokens[i+4]==="{"))return;
  const ctx=index(),{scope}=ctx;
  const source=scope.source();
  const parses=source.implementations.filter(({row,start})=>row[start+2]==="for"&&
      standard(scope,row[start+1],/^(?:std|core)::str::(?:traits::)?FromStr$/));
  if(parses.length!==1||parses[0].row[parses[0].start+4]!=="{")return;
  const name=typeName(parses[0].row[parses[0].start+3]),d=source.items.get(name);
  if(!d||d.row[d.start]!=="struct"||d.row[d.start+2]!=="{")return;
  const data=recordFields(d.row.slice(d.start+3,-1)),fields=new Map<string,string>();
  if(!data.size)return;
  for(const f of data.values()){
    if(f.vis!=="pub"||f.initial||f.type.length!==1||!/^u(8|16|32)$/.test(f.type[0])||!scope.primitive(f.type[0]))return;
    fields.set(typeName(f.name),f.type[0]);
  }
  const {notes,order,footer}=moduleItems(tokens,ctx);
  const methods=new Map<string,Method>(),other=new Set<string>();
  let parse:Method|undefined,error:string|undefined;
  for(const impl of source.implementations){
    const {row,start,attrs}=impl;
    if(impl.vis||!attrs.every(a=>metadataAttribute(a)))throw SyntaxError("invalid implementation");
    if(impl===parses[0]){
      for(const item of members(row,start+4)){
        const body=item.row.slice(item.start);
        if(body.length===5&&body.slice(0,3).join("")==="typeErr="&&body[4]===";"&&!item.vis&&!item.attrs.length&&!error)
          error=typeName(body[3]);
        else if(!parse)parse=checked(item);
        else throw SyntaxError("unsupported FromStr member");
      }
    }else{
      const owner=row[start+1];
      for(const item of members(row,start+2)){
        const m=checked(item),key=owner+"::"+m.name;
        if(owner===name){
          if(methods.has(m.name))throw SyntaxError("duplicate method "+m.name);
          methods.set(m.name,m);
        }else if(!other.has(key))other.add(key);
        else throw SyntaxError("duplicate method "+key);
      }
    }
  }
  if(!parse||!error)throw SyntaxError("missing FromStr items");
  const inputs=[...methods.values()].flatMap(m=>m.params).filter(p=>p.type.length===2&&p.type[0]==="&")
    .map(p=>scope.find([p.type[1]])).filter(b=>b?.kind==="struct"&&b.owner!==scope&&b.owner.local);
  const family=inputs[0]?recordFamily(ctx,inputs[0]):undefined;
  const schema=family?.schema.fork()??new RecordSchema(),spec=(owner:typeof scope)=>{
    const s=family?.full.get(owner)??family?.groups.get(owner)?.spec;
    if(!s)throw SyntaxError("missing record dependency "+owner.id);
    return s;
  };
  const code=new RecordFunctions(schema,scope,ctx.env);
  const emitted=new Map<string,string>(),host=new Set<string>();
  if(family){
    const callable=[...family.groups.values()].find(g=>g.directory)?.directory?.record;
    for(const id of order){
      const item=source.items.get(id)!;
      if(item.row[item.start]!=="fn"||functionHeader(item.row,item.start)?.result[0]!=="(")continue;
      const b=scope.find([id]);
      if(!b||b.owner!==scope||emitted.size)throw SyntaxError("unsupported record factory group");
      const p=factory(schema,b,item,ctx.env,spec,callable,true);
      if(!p)throw SyntaxError("unknown factory "+id);
      code.imports=p.imports;
      for(const [key,value] of p.blocks)emitted.set(key,value);
      for(const key of p.methods)if(!other.delete(key))throw SyntaxError("mismatched enum receiver "+key);
    }
  }
  if(other.size)throw SyntaxError("untranslated methods");
  const model:Numbers={scope,name,fields,host,use:(id,value)=>code.use(id,value)};
  emitted.set(name,numericClass(model,code,d,parse,error,methods));
  for(const id of order)if(!emitted.has(id)){
    const item=source.items.get(id)!;
    if(item.row[item.start]!=="fn"||!item.attrs.every(a=>metadataAttribute(a)))throw SyntaxError("untranslated item "+id);
    const fn=signature(schema,scope,item.row,item.start,item.vis);
    code.locals.clear();emitted.set(id,code.emit(fn));
  }
  if(emitted.size!==order.length)throw SyntaxError("mismatched declaration count");
  for(const id of host)code.use(id,true);
  const uses=projectionUses(scope,code.imports);
  const lines=[...notes.get("")??[],...renderImports(code.imports,spec,uses.order)];
  for(const id of order)lines.push("",...notes.get(id)??[],emitted.get(id)!);
  if(family)publishProjections(ctx,family.groups);
  return [...lines,...footer].join("\n")+"\n";
}
