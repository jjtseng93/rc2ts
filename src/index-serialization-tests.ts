// Checked projection of tuple structs using a shared pair of index and
// Serialize macros. Keep the invocations at the definition site and make
// each original declaring module reexport its own constructors.
import {posix} from "node:path";
import {bind,read} from "./choice-head";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {readDirective,type ResolveUse,type Directives} from "./use";

function packagePart(s:RecordScope|undefined,...items:string[]){
  const row=s?.packageTokens?.();
  for(const text of items){
    const v=rustTokens(text);
    need(row?.some((t,i)=>v[0]===t&&v.every((x,j)=>x===row[i+j])),"serde integer operation "+text);
  }
}
function packages(s:RecordScope,jsonRequired=true){
  const ser=s.find(["serde","Serialize"]),serializer=s.find(["serde","Serializer"]),json=s.find(["serde_json","to_string"]);
  need(ser?.kind==="trait"&&ser.owner.registry?.startsWith("serde_core-")&&ser.owner.id==="serde_core::ser"&&
    serializer?.owner===ser.owner&&serializer.kind==="trait"&&(!jsonRequired||json?.kind==="fn"&&
    json.owner.id==="serde_json::ser"&&json.owner.registry?.startsWith("serde_json-")),"locked serde and serde_json");
  packagePart(ser.owner.child("impls"),
    "primitive_impl!(usize, serialize_u64 as u64);",
    "macro_rules! primitive_impl {($ty:ident,$method:ident $($cast:tt)*)=>{impl Serialize for $ty {#[inline] fn serialize<S>(&self,serializer:S)->Result<S::Ok,S::Error> where S:Serializer,{serializer.$method(*self $($cast)*)}}}}");
  if(jsonRequired)packagePart(json?.owner,
    "pub fn to_string<T>(value:&T)->Result<String> where T:?Sized+Serialize,{let vec=tri!(to_vec(value));let string=unsafe{String::from_utf8_unchecked(vec)};Ok(string)}",
    "pub fn to_vec<T>(value:&T)->Result<Vec<u8>> where T:?Sized+Serialize,{let mut writer=Vec::with_capacity(128);tri!(to_writer(&mut writer,value));Ok(writer)}",
    "pub fn to_writer<W,T>(writer:W,value:&T)->Result<()> where W:io::Write,T:?Sized+Serialize,{let mut ser=Serializer::new(writer);value.serialize(&mut ser)}",
    "fn serialize_u64(self,value:u64)->Result<()>{self.formatter.write_u64(&mut self.writer,value).map_err(Error::io)}");
  return {ser,serializer};
}
type Decl={name:string;owner:RecordScope;head:Row;call:string;plain:boolean};
function definition(site:RecordScope,name:string){
  const row=site.source().tokens;
  const i=row.findIndex((t,j)=>t==="macro_rules"&&row[j+1]==="!"&&row[j+2]===name);
  need(i>=0&&row[i+3]==="{","index macro definition");
  const item=row.slice(i,groupEnd(row,i+3));
  read(item,"macro_rules! "+name+" { ($name:ident)=>@@body; }");
  return item;
}
function project(ctx:RecordIndex,names:Map<string,boolean>,marker:string,trait:string,roots:Map<string,RecordScope>,family?:RecordScope){
  const s=ctx.scope,api=(family??s).find([trait]),tag=s.find([marker]),{ser,serializer}=packages(s,!family);
  need(api?.kind==="trait"&&api.name===trait&&tag?.kind==="const"&&tag.name===marker,"marker and index trait");
  signature(api.owner,"pub trait "+trait+"{fn to_val(index:usize)->Self;fn to_index(&self)->usize;}");
  signature(tag.owner,"pub(crate) struct "+marker+"{_phantom:PhantomData<*const ()>,}");
  signature(tag.owner,"pub(crate) const "+marker+":"+marker+"="+marker+"{_phantom:PhantomData};");
  need(tag.owner.find(["PhantomData"])?.external==="core::marker::PhantomData","thread-local marker");
  let site:RecordScope|undefined,index="",serialize="";
  const entries:Decl[]=[];
  for(const [name,plain] of names){
    const b=(family?roots.get(name):s)?.find([name]);
    need(b?.kind==="struct"&&b.name===name&&b.owner.local&&b.owner.primitive("usize"),"index type "+name);
    const owner=b.owner,d=owner.source().items.get(name);
    need(d?.vis==="pub"&&sameBinding(owner.find([marker]),tag),"marker field "+name);
    const head=d.row.slice(d.start-1);
    need(bind(head,"pub struct "+name+"(usize,"+marker+");")||bind(head,"pub struct "+name+"(pub(crate) usize,"+marker+");"),"tuple "+name);
    const row=owner.source().tokens,calls=row.filter((t,i)=>row[i+1]==="!"&&row[i+2]==="("&&row[i+3]===name&&row[i+4]===")"&&row[i+5]===";");
    need(calls.length===1,"unique index invocation "+name);
    const call=typeName(calls[0]),m=owner.macro([call]);
    need(m?.owner.local&&m.name===call&&m.rules.length===1&&(!site||site===m.owner),"resolved index macro");
    site=m.owner;
    const expanded=owner.expand([call],[name]);
    need(expanded,"index macro expansion");
    let encoding=expanded;
    if(!plain){
      const match=read(expanded,"impl crate::"+trait+" for "+name+" {fn to_val(index:usize)->Self{"+name+"(index,crate::"+marker+")}fn to_index(&self)->usize{self.0}}crate::@mod::@encode!("+name+");");
      const path=["crate",match.mod[0],match.encode[0]];
      const nested=owner.macro(path),body=owner.expand(path,[name]);
      need(body&&nested?.owner===site&&sameBinding(owner.find(["crate",trait]),api)&&
        sameBinding(owner.find(["crate",marker]),tag)&&(!index||index===call),"nested index serializer");
      index=call;encoding=body;
      need(!serialize||serialize===nested.name,"one serialization macro");serialize=nested.name;
    }else{
      need(!serialize||serialize===call,"direct serialization macro");serialize=call;
    }
    need(sameBinding(owner.find(["","serde","Serialize"]),ser)&&sameBinding(owner.find(["","serde","Serializer"]),serializer),"serde in receiver scope");
    read(encoding,"impl ::serde::Serialize for "+name+" {fn serialize<S>(&self,serializer:S)->Result<S::Ok,S::Error> where S: ::serde::Serializer,{let n:usize=self.0;::serde::Serialize::serialize(&n,serializer)}}");
    entries.push({name,owner,head,call,plain});
  }
  need(site&&index&&serialize&&index!==serialize,"index and serializer macros");
  const from=' from "@rc2ts/collections";';
  const local=marker==="ThreadLocalIndex"?marker:"ThreadLocalIndex as "+marker;
  // One canonical constructor per declaration regardless of the consumer.
  entries.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  const source=[...definition(site,index),...definition(site,serialize),...entries.flatMap(e=>[...e.head,e.call,"!","(",e.name,")",";"])].join(" ");
  const code=[
    "import { struct, impl, Self, indexSize as usize, "+local+", serde, IndexResult as Result }"+from,"",
    "function "+index+"(name: struct) {",
    "    impl(name, {",
    "        to_val(index: usize): Self {",
    "            return name.make(index, "+marker+")",
    "        },",
    "        to_index(self: Self): usize {",
    "            return self._0",
    "        }",
    "    });",
    "    "+serialize+"(name);",
    "}",
    "function "+serialize+"(name: struct) {",
    "    impl(name, {",
    '        serialize<S extends serde.Serializer>(self: Self, serializer: S): Result<S["Ok"], S["Error"]> {',
    "            const n: usize = self._0;",
    "            return serde.Serialize.serialize(n, serializer)",
    "        }",
    "    });",
    "}","",
    ...entries.flatMap(e=>["export const "+e.name+" = struct(usize, "+marker+(e.plain?", true":"")+");",e.call+"("+e.name+");"]),""
  ].join("\n");
  checkSimilarity(site.id+"::"+index,source,code);
  ctx.provide(site,index,code);
  const spec=ctx.relative(site,index);
  if(family)return {paths:new Map([[site,spec]]),dep:spec};
  const views=new Map<RecordScope,Map<string,string[]>>();
  function forward(owner:RecordScope,name:string){
    if(owner===site)return;
    const dest=ctx.relative(owner,"indices");
    let rel=posix.relative(posix.dirname(dest),spec);if(!rel.startsWith("."))rel="./"+rel;
    const exports=views.get(owner)??new Map<string,string[]>(),list=exports.get(rel)??[];
    if(!list.includes(name))list.push(name);
    exports.set(rel,list);views.set(owner,exports);
  }
  for(const {owner,name} of entries){
    forward(owner,name);
    forward(roots.get(name)!,name);
  }
  const paths=new Map<RecordScope,string>([[site,spec]]);
  for(const [owner,items] of views){
    const view=[...[...items].map(([rel,names])=>'export { '+names.join(", ")+' } from "'+rel+'";'),
      ...(owner===tag.owner?['export { '+local+' }'+from]:[]),""].join("\n");
    ctx.provide(owner,"indices",view);paths.set(owner,ctx.relative(owner,"indices"));
  }
  need(paths.has(tag.owner),"marker source");
  const dep=ctx.provide(api.owner,trait,'export interface '+trait+'<T> { to_val(index: number | bigint): T; to_index(self: T): number | bigint }\n');
  return {paths,dep};
}
// Discover siblings by macro resolution, not by assuming which index
// names a test suite imports. Both producers validate the same expansions.
export function indexFamily(ctx:RecordIndex,marker:string,index:string){
  const s=ctx.scope,root=s.find([marker])?.owner,site=s.macro([index])?.owner;
  need(root?.local&&site?.local,"local tuple index definitions");
  const names=new Map<string,boolean>(),roots=new Map<string,RecordScope>();
  const seen=new Set<RecordScope>();
  function visit(owner:RecordScope){
    if(seen.has(owner)||!owner.local)return;
    seen.add(owner);
    const t=owner.source().tokens;
    for(let i=0;i<t.length-5;i++){
      if(t[i+1]!=="!"||t[i+2]!=="("||t[i+4]!==")"||t[i+5]!==";")continue;
      const name=t[i+3],m=owner.macro([t[i]]);
      if(!m||m.owner!==site||owner.find([name])?.owner!==owner)continue;
      need(!names.has(name),"unique index constructors");
      names.set(name,m.name!==index);roots.set(name,owner);
    }
    for(const child of owner.children())visit(child);
  }
  visit(root);
  const projected=project(ctx,names,marker,"IndexedVal",roots,root);
  return projected.dep;
}
export function indexSerializationTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["serde","serde_json","to_string","to_val","track_caller","assert_eq"].every(t=>tokens.includes(t)))return;
  const ctx=resolver.recordIndex(),s=ctx.scope,u:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,u);
  const c=new MethodSyntax(tokens.slice(i));
  c.need("#","[","track_caller","]","fn");
  const helper=typeName(c.take());
  c.need(...rustTokens("<T:serde::Serialize>(value:T,expected_json:&str)"));
  const body=read(c.group("{"),"let @v=serde_json::to_string(&value).unwrap();assert_eq!(@v,expected_json,@@msg);");
  const value=typeName(body.v[0]),message=stringToken(body.msg[0]);
  need(message!==undefined&&!/[{}]/.test(message)&&s.prelude("assert_eq")&&s.primitive("str"),"serialization assertion");
  const suite:Row=[],tests=new Set<string>(),names=new Map<string,boolean>();
  let marker="";
  while(c.peek()){
    c.need("#","[","test","]","fn");const key=typeName(c.take());c.need("(",")");
    need(!tests.has(key)&&key!==helper,"test name");tests.add(key);
    const call=c.group("{");
    const tuple=bind(call,helper+"(@id(@@n,@local),@@expected);");
    const a=tuple??read(call,helper+"(@id::to_val(@@n),@@expected);");
    const id=typeName(a.id[0]),n=a.n[0],expected=stringToken(a.expected[0]);
    need(expected!==undefined&&/^(?:0|[1-9]\d*)$/.test(n)&&BigInt(n)<=18446744073709551615n,"usize and expected JSON string");
    need(!names.has(id)||names.get(id)===!!tuple,"consistent constructor form");names.set(id,!!tuple);
    if(tuple){need(!marker||marker===tuple.local[0],"marker name");marker=tuple.local[0];}
    const literal=Number.isSafeInteger(Number(n))?n:n+"n";
    suite.push("function "+key+"() {","    "+helper+"("+id+(tuple?".make("+literal+", "+marker:".to_val("+literal)+"), "+JSON.stringify(expected)+");","}","");
  }
  const trait=u.uses.find(v=>!names.has(v.local)&&v.local!==marker)?.local;
  need(marker&&trait&&u.uses.length===names.size+2&&s.find([trait])?.kind==="trait","index imports");
  const roots=new Map<string,RecordScope>();
  for(const {path,local} of u.uses)if(local!==trait){
    need(path[0]==="crate"&&path.at(-1)===local,"crate index import");
    let owner=s.find([marker])?.owner;
    for(const key of path.slice(1,-1))owner=owner?.child(key);
    need(owner&&owner.find([local]),"named index module");roots.set(local,owner);
  }
  need([...names.keys()].every(k=>roots.has(k)),"all index imports");
  const {paths,dep}=project(ctx,names,marker,trait,roots);
  const groups=new Map<string,string[]>(),seen=new Set<string>();
  for(const use of u.uses){
    const name=typeName(use.local),b=s.find(use.path);
    need(b&&!use.glob&&!use.vis&&!seen.has(name)&&name===b.name&&sameBinding(s.find([name]),b),"index import "+name);
    const spec=name===trait?dep:paths.get(roots.get(name)!);
    need(spec&&(name===trait||names.has(name)||name===marker),"index source "+name);
    seen.add(name);
    const list=groups.get(spec)??[];list.push(name);groups.set(spec,list);
  }
  return [
    ...[...groups].map(([path,items])=>"import { "+items.join(", ")+" } from "+JSON.stringify(path)+";"),
    'import { serde, serde_json, str, assert_eq } from "@rc2ts/collections";',"",
    "function "+helper+"<T extends serde.Serialize>(value: T, expected_json: str) {",
    "    const "+value+" = serde_json.to_string(value).unwrap();",
    "    assert_eq("+value+", expected_json, "+JSON.stringify(message)+");",
    "}","",...suite,"if (import.meta.main) {",...[...tests].map(name=>"    "+name+"();"),"}",""
  ].join("\n");
}
