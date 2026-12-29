// Constructor-only trait families. A Rust static fn new is a property
// named "new", not the JS construct signature. Each macro expansion adds
// one keyed interface, and the type-only lookup exposes named imports.
import {bind,read} from "./choice-head";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {expandImports,importRules} from "./macro-imports";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

export function constructorInputs(ctx:RecordIndex,bridge:RecordBinding,tables:RecordBinding,context:RecordBinding,def:string,alloc:string){
  const s=ctx.scope,api=bridge.owner,view=context.owner;
  need(bridge.kind==="trait"&&api.local&&api===tables.owner&&tables.kind==="struct"&&
    view.local&&context.kind==="struct"&&sameBinding(view.find([bridge.name]),bridge),"common bridge bound");
  signature(api,"pub trait "+bridge.name+":Sized{");
  signature(api,"pub trait Cacheable=Copy+Debug+PartialEq+IndexedVal;");
  const d=api.source().items.get(bridge.name);
  need(d?.vis==="pub"&&d.row.filter(x=>x===def).length===1&&d.row.filter(x=>x===alloc).length===1,"distinct associated identifiers");
  for(const id of [def,alloc]){
    const i=d.row.indexOf(id);
    read(d.row.slice(i-1,i+4),"type "+id+":Cacheable;");
  }
  signature(api,"pub struct "+tables.name+"<'tcx,B:"+bridge.name+">{");
  signature(view,"pub struct "+context.name+"<'tcx,B:"+bridge.name+">{pub tcx:TyCtxt<'tcx>,_marker:PhantomData<B>,}");
  const id=["rustc_middle","mir","interpret","AllocId"],mut=["rustc_middle","mir","Mutability"];
  const a=s.find(id),m=s.find(mut);
  need(a?.kind==="struct"&&a.name===id.at(-1)&&m?.kind==="enum"&&m.name===mut.at(-1),"MIR allocation inputs");
  const idPath=ctx.typeImport(s,id),mutPath=ctx.typeImport(s,mut);
  const table=ctx.contractType(bridge,[
    "declare const bridge: unique symbol, tables: unique symbol;",
    "export interface "+bridge.name+" { readonly [bridge]: true; readonly "+def+": unknown; readonly "+alloc+": unknown }",
    "export interface "+tables.name+"<tcx, B extends "+bridge.name+"> { readonly [tables]: (tcx: tcx, b: B) => [tcx, B] }",
    "export namespace rustc_middle.mir {",
    "    type Mutability = import("+JSON.stringify(mutPath)+").Mutability;",
    "    namespace interpret { type AllocId = import("+JSON.stringify(idPath)+").AllocId; }",
    "}",""
  ].join("\n"));
  ctx.contractType(context,[
    "import type { "+bridge.name+" } from "+JSON.stringify(table)+";",
    "declare const context: unique symbol;",
    "export interface "+context.name+"<tcx, B extends "+bridge.name+"> { readonly [context]: (tcx: tcx, b: B) => [tcx, B] }",""
  ].join("\n"));
  return {api:ctx.relative(api,bridge.name+".input"),ctxt:ctx.relative(view,context.name+".input")};
}

export function constructorTraits(tokens:Row,get?:()=>RecordIndex){
  if(!get||!["trait","macro_rules","Debug","Self","new","Vec","Option","pub"].every(t=>tokens.includes(t)))return;
  const u:Directives={uses:[],modules:[]},docs:Row=[];
  let i=0;
  while(tokens[i]?.startsWith("//"))docs.push(tokens[i++]);
  while(tokens[i]==="use")i=readDirective(tokens,i,u);
  if(tokens[i]!=="pub"||tokens[i+1]!=="trait"||u.uses.length!==4||u.uses[0].path.join("::")!=="std::fmt::Debug")return;
  const ctx=get(),s=ctx.scope,uses=u.uses.map(x=>{
    const b=s.find(x.path);
    need(b&&b.name===x.local&&!x.vis&&!x.glob&&sameBinding(s.find([x.local]),b),"trait type import");
    return b;
  });
  const [debug,context,bridge,tables]=uses;
  need(debug.external==="core::fmt::Debug"&&["String","Vec","Option"].every(k=>s.prelude(k))&&
    ["usize","u64","u8"].every(k=>s.primitive(k)),"standard trait and primitive types");
  const c=new MethodSyntax(tokens.slice(i)),seen=new Set<string>([...uses.map(v=>v.name),"Traits","Self","S","B","Option","u8","usize","u64","Vec","rustc_middle"]);
  function unique(word:string){
    const id=typeName(word);
    need(!seen.has(id)&&id===word,"distinct trait identifier "+id);seen.add(id);return id;
  }
  function trait(generic:boolean){
    c.need("pub","trait");
    const name=unique(c.take());
    if(generic)c.need("<","B",":",bridge.name,">");
    return {name,body:c.group("{")};
  }
  const error=trait(false),provenance=trait(true),allocation=trait(true);
  const e=read(error.body,"fn new(@msg:String)->Self;fn @convert<@t:Debug>(@err:@t)->Self;");
  const p=read(provenance.body,"fn new(@aid:B::@id)->Self;");
  const a=read(allocation.body,"fn new<'@l>(@bytes:Vec<Option<u8>>,@ptrs:Vec<(usize,rustc_middle::mir::interpret::AllocId)>,@align:u64,@mutability:rustc_middle::mir::Mutability,@tables:&mut "+tables.name+"<'@l,B>,@cx:&"+context.name+"<'@l,B>,)->Self;");
  for(const v of [e,p,a])for(const [w] of Object.values(v))typeName(w);
  need(e.convert[0]!=="new"&&e.t[0]!=="Self"&&new Set(Object.values(a).map(v=>v[0])).size===7,"distinct constructor parameters");
  c.need("macro_rules","!");
  const macro=unique(c.take()),rules=importRules(c.group("{"),true);
  need(rules.length===1&&bind(rules[0].pattern,"$@id:ident"),"one identifier trait rule");
  const names:Row=[];
  let def="",did="";
  while(c.peek()){
    c.need(macro,"!","(");
    const name=unique(c.take());c.need(")",";");
    const item=s.find([name]),expanded=expandImports(rules,[name]);
    need(item?.owner===s&&item.kind==="trait"&&expanded,"declared trait expansion "+name);
    const v=read(expanded,"pub trait "+name+"<B:"+bridge.name+">{fn new(@did:B::@id)->Self;}");
    need(!def||(def===v.id[0]&&did===v.did[0]),"same associated id and argument");
    def=typeName(v.id[0]);did=typeName(v.did[0]);
    names.push(name);
  }
  need(names.length&&def!==p.id[0],"nonempty constructor family");
  const {api,ctxt}=constructorInputs(ctx,bridge,tables,context,def,p.id[0]);
  const B=bridge.name,arg="B extends "+B;
  const aliases=ctx.inputs(s,[
    "import type { "+B+" } from "+JSON.stringify(api)+";",
    "import type { Traits } from "+JSON.stringify(ctx.relative(s))+";",
    ...names.map(n=>"export type "+n+"<"+arg+", S> = Traits<B, S>["+JSON.stringify(n)+"];"),""
  ].join("\n"));
  return [
    ...docs,'import type { DebugValue as Debug, Vec, u8, usize, u64 } from "@rc2ts/collections";',
    'import type { Option } from "@rc2ts/compat";',
    "import type { "+context.name+" } from "+JSON.stringify(ctxt)+";",
    "import type { "+B+", "+tables.name+", rustc_middle } from "+JSON.stringify(api)+";","",
    "export interface "+error.name+"<Self> {",
    "    new: ("+e.msg+": string) => Self;",
    "    "+e.convert+"<"+e.t+" extends Debug>("+e.err+": "+e.t+"): Self;",
    "}","",
    "export interface "+provenance.name+"<"+arg+", Self> {",
    "    new: ("+p.aid+": B["+JSON.stringify(p.id[0])+"]) => Self;",
    "}","",
    "export interface "+allocation.name+"<"+arg+", Self> {",
    "    new: <"+a.l+">(",
    "        "+a.bytes+": Vec<Option<u8>>,",
    "        "+a.ptrs+": Vec<[usize, rustc_middle.mir.interpret.AllocId]>,",
    "        "+a.align+": u64,",
    "        "+a.mutability+": rustc_middle.mir.Mutability,",
    "        "+a.tables+": "+tables.name+"<"+a.l+", B>,",
    "        "+a.cx+": "+context.name+"<"+a.l+", B>,",
    "    ) => Self;",
    "}","",
    "type "+macro+"<K extends string, "+arg+", S> = {",
    "    [name in K]: { new: ("+did+": B["+JSON.stringify(def)+"]) => S }",
    "};","",
    "export type Traits<"+arg+", S> =",
    ...names.map((n,j)=>"    "+macro+"<"+JSON.stringify(n)+", B, S>"+(j+1===names.length?";":" &")),
    "export type * from "+JSON.stringify(aliases)+";",""
  ].join("\n");
}
