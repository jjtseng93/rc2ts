import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {mappedConstructor} from "../src/constructor-map";
import {familyModule} from "../src/family-module";
import {moduleIndex} from "../src/modules";
import {protocolModule} from "../src/protocol-module";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {at,ifAt,ifLet,is,matches} from "../src/std-cases";
import {Some,None,expect as expectValue,unwrapRef} from "../src/std-pull";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {familyPackage} from "./family-package";

function run(dir:string,entry:string,cfg:string,expected:string){
  const native=buildProbe(dir,entry,cfg);
  expect(native.causes,native.log).toBe(0);
  for(const command of [[process.execPath,"--tsconfig-override="+cfg,entry],[native.probe]]){
    const result=Bun.spawnSync(command,{cwd:dir});
    expect(result.exitCode,result.stderr.toString()).toBe(0);
    expect(result.stdout.toString().trim()).toBe(expected);
  }
}
test("real caller-owned methods, enum branches and lazy constructor projections",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-family-")),compiler=resolve(import.meta.dir,"../compiler");
  try{
    const {lib,deps,syn}=await familyPackage(dir);
    const targets=sourceOptions(["--compiler-targets"]).targets;
    const out=join(dir,"output"),cfg=join(out,"tsconfig.json");
    const index=moduleIndex(compiler,out,hostCfg("arm64","linux"),syn,lib,deps,undefined,undefined,undefined,targets);
    const generated=new Map<string,string>();
    for(const name of ["interner","term_kind","generic_arg","inherent"]){
      const file=join(compiler,"rustc_type_ir/src/"+name+".rs"),source=await Bun.file(file).text();
      const path=index.target(file),resolver=index.resolver(file,path,p=>generated.get(p),true);
      const code=translate(source,path,resolver);
      expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
      if(name==="inherent"){
        expect(code).toContain("return this.kind().fn_sig(interner)");
        expect(code).toContain("AliasTy.new(interner");
        expect(code).toContain("AliasTy.new_from_args(interner");
        expect(code).toContain("ifValue(\"ty::TermKind::Ty\"");
        expect(code).toContain("new Copied(this.self)");
        expect(code).toContain('ifAt("ty::GenericArgKind::Type", 1, this.kind(), SomeAt) ?? None');
        const table=join(compiler,"rustc_type_ir/src/generic_arg.rs");
        for(const [before,after] of [
          ["Type = v1<","Type = v2<"],
          ['Const = v2<Const<I>>','Const = v2<I["Ty"]>'],
          ["v0, v1, v2","v0, wrong, v2"],
          ["v2, Const, Interner","v2, Other, Interner"],
          ["Interner, Region, Eq","Interner, Other, Eq"],
        ]){
          const invalid=index.resolver(file,path,p=>p===table?generated.get(p)?.replace(before,after):generated.get(p),true);
          expect(()=>familyModule(rustTokens(source),invalid.recordIndex!,true)).toThrow(/unverified ordinal/);
        }
      }
      generated.set(file,code);
      await Bun.write(path,code);
    }
    await index.writePaths(generated,true);
    for(const name of ["inherent","ty_kind.construct","term_kind","generic_arg"]){
      const check=auditProbe(dir,join(out,"rustc_type_ir/src/"+name+".ts"),cfg);
      expect(check.causes,check.log).toBe(0);
    }
    await Bun.write(join(out,"bridge.ts"),`
import type { GenericArgKind } from "./rustc_type_ir/src/generic_arg";
import type { Interner, ty, Region, Const } from "type:rustc_type_ir::inherent::Ty::@input";
export function fromType<I extends Interner<I>>(table:GenericArgKind<I>, value:I["Ty"]):ty.GenericArgKind<I>{
    return table.Type(value);
}
export function fromRegion<I extends Interner<I>>(table:GenericArgKind<I>, value:Region<I>):ty.GenericArgKind<I>{
    return table.Lifetime(value);
}
// The old table preserves the nominal Rust identity. A caller may have
// additional methods, which remain valid only on this exact input.
function sameConst<T,U extends T>(arg:{v2:T},value:U):arg is {v2:U}{
    return arg.v2===value;
}
export function fromConst<I extends Interner<I>>(table:GenericArgKind<I>, value:Const<I>):ty.GenericArgKind<I>{
    const result=table.Const(value);
    if(!sameConst(result,value))throw new Error("wrong constructor payload");
    return result;
}
function invalid<I extends Interner<I>>(table:GenericArgKind<I>, region:Region<I>, c:Const<I>){
    // @ts-expect-error unrelated Rust identities with the same context
    table.Const(region);
    // @ts-expect-error a Const cannot stand for Region
    table.Lifetime(c);
    // @ts-expect-error the plain table does not prove these extra methods
    const bare:ty.GenericArgKind<I>=table.Const(c);
    // @ts-expect-error wrong ordinal for this variant
    const wrong:ty.GenericArgKind<I>={v0:c};
}`);
    for(const [name,classes,constant,results] of [
      ["handles",handles,'new Handle("Error",6,"Const")',"5 6 true false false true 3 3"],
      ["kinds",kinds,"new Constant(6)","5 6 true true false false 3 3"]
    ]){
      const client=join(out,name+".js");
      await Bun.write(client,mixed(classes,constant));
      run(dir,client,cfg,[
        "3 4 true","false true 3 2","7 8 false","7 8 9","false false false 3 3 3","true false",
        "38 1 7,8,args,1,ProjectionTy,1,1",results,"failed"
      ].join("\n"));
    }
    const client=join(out,"second.js");
    await Bun.write(client,second);
    run(dir,client,cfg,[
      "3 4 true","false true 3 2","7 8 false","7 8 9","false false false 3 3 3","true false",
      "38 1 7,8,args,1,ProjectionTy,1,1","5 6 true true false false 3 3","failed",
      "7 8 false true false false 3 3","11 12 13","14 15 16"
    ].join("\n"));
    const terms=join(out,"terms.js");
    await Bun.write(terms,termSource);
    run(dir,terms,cfg,"5 6 false true true false 3 3\nfailed");
    const slices=join(out,"slices.js");
    await Bun.write(slices,sliceSource);
    run(dir,slices,cfg,"true true true 3 1 true 2 true true");
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);

const context=`use crate::other;
use crate::operations::Packet;
pub trait Archive {
    type Value: Packet<Self>;
    fn enabled(self)->bool { true }
    fn combine(self, a:Self::Value,b:Self::Value)->Self::Value;
    fn accept(self, a:Self::Value,b:Self::Value)->Self::Value { self.combine(a,b) }
}
impl<X: Archive> other::Report for X {
    type Value = X::Value;
    fn read(self, left:X::Value, right:X::Value)->X::Value { X::combine(self,left,right) }
}`;
const report=`pub trait Report {
    type Value;
    fn read(self, a:Self::Value, b:Self::Value)->Self::Value;
}`;
const body=`use crate::context::Archive;
use crate::data::Node;
pub trait Inspect {
    type Kind;
    fn inspect(self) -> Self::Kind;
}
pub trait Packet<C: Archive<Value=Self>>: Inspect<Kind=Node<C>> {
    fn forwarded(self, cx: C) -> usize { self.inspect().measure(cx) }
    fn read(self) -> Option<usize> {
        if let Node::Entry(n) = self.inspect() { Some(n) } else { None }
    }
    fn is_present(self) -> bool {
        match self.inspect() {
            Node::Entry(_) => true,
            Node::Child(_) | Node::Empty => false,
        }
    }
}`;
const data=`use crate::context::Archive;
pub enum Node<J: Archive> { Entry(usize), Child(J), Empty }
pub enum Other<J: Archive> { Entry(usize), Child(J), Empty }
impl<J: Archive> Node<J> {
    pub fn measure(self, cx: J) -> usize { if cx.enabled() { 1 } else { 0 } }
}`;

async function fixture(dir:string,operations=body,values=data,provider=true){
  const root=join(dir,"input"),pkg=join(root,"project"),out=join(dir,"output");
  await Bun.write(join(pkg,"Cargo.toml"),'[package]\nname="project"\nversion="0.0.0"\nedition="2024"');
  await Bun.write(join(pkg,"src/lib.rs"),"pub mod other; pub mod context; pub mod data; pub mod operations;");
  for(const [name,source] of Object.entries({other:report,context,data:values,operations})){
    await Bun.write(join(pkg,"src/"+name+".rs"),source);
  }
  const index=moduleIndex(root,out,hostCfg("arm64","linux")),generated=new Map<string,string>();
  const base=join(pkg,"src/context.rs"),path=index.target(base),resolver=index.resolver(base,path,()=>undefined,true);
  const contract=protocolModule(rustTokens(context),resolver.recordIndex!,true)!;
  generated.set(base,contract);
  await Bun.write(path,contract);
  const file=join(pkg,"src/operations.rs"),target=index.target(file);
  const use=index.resolver(file,target,p=>provider?generated.get(p):undefined,true);
  const read=(source=operations)=>familyModule(rustTokens(source),use.recordIndex!,true);
  return {read,out,target,async write(code:string){
    generated.set(file,code);
    await Bun.write(target,code);
    await index.writePaths(generated,true);
  }};
}

test("renamed family verifies the defining impl, context identity and enum owner",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-packet-"));
  try{
    const x=await fixture(dir),code=x.read()!;
    expect(code).toContain("return this.inspect().measure(cx)");
    expect(code).toContain('C["Value"]');
    expect(()=>x.read(body.replaceAll("Archive","Changed"))).toThrow(/unindexed/);
    await x.write(code);
    const client=join(x.out,"client.js");
    await Bun.write(join(x.out,"bridge.ts"),`
import type { Archive } from "type:project::operations::Packet::@input";
export function measure<C extends Archive<C>>(value:C["Value"], cx:C){
    return value.forwarded(cx);
}`);
    await Bun.write(client,`
import { PacketImpl } from "./project/src/operations";
import { measure } from "./bridge";
class Node {
    constructor(tag,n) { this.tag=tag; this._0=n; }
    measure(cx) { return cx.enabled() ? this._0 : 0; }
}
class Context { enabled() { return true; } }
class Input extends PacketImpl {
    calls=0;
    constructor(node) { super(); this.node=node; }
    inspect() { this.calls++; return this.node; }
}
const a=new Input(new Node("Entry",5)),b=new Input(new Node("Empty",0));
console.log(measure(a,new Context()),a.read().value,b.read().some,a.is_present(),b.is_present(),a.calls,b.calls);`);
    run(dir,client,join(x.out,"tsconfig.json"),"5 5 false true false 3 2");
    const missing=await fixture(dir,body,data,false);
    expect(()=>missing.read()).toThrow(/unavailable context/);
    for(const mutation of [
      data.replace("impl<J: Archive> Node","impl<J: Archive> Other"),
      data.replace("pub fn measure","fn measure"),
      data.replace("fn measure(self","fn measure(&mut self"),
      data.replace("cx: J","cx: usize"),
      data.replace("-> usize","-> bool"),
      data.replace("cx: J","cx: C"),
      data.replace("impl<J: Archive>","impl<J: Archive + Copy>"),
      data.replace("Entry(usize)","Entry(bool)"),
      data.replace("Entry(usize)","Entry(usize, usize)"),
      data.replace("Child(J), Empty","Child(J), Empty, More"),
    ]){
      const bad=await fixture(dir,body,mutation);
      expect(()=>bad.read(),mutation).toThrow();
    }
    for(const mutation of [
      body.replace("use crate::data::Node;","use crate::data::{Node,Other};").replace("Node::Entry(n)","Other::Entry(n)"),
      body.replace("Entry(n)","Entry(ref n)"),
      body.replace("Node::Child(_)","Node::Empty"),
      body.replace("Value=Self","Missing=Self"),
      body.replace("measure(cx)","measure(self)"),
      body.replace("forwarded(self,","forwarded(&self,"),
      body.replace("measure(cx)","measure()"),
      body.replace("measure(cx)","unknown(cx)"),
      body.replace("Some(n)","Some(true)"),
      body.replace("Empty => false","Empty if false => false"),
    ]){
      const bad=await fixture(dir,mutation);
      expect(()=>bad.read(),mutation).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

type Payload={tag:"Cut";$case?:"Local::Cut";_0:number}|{tag:"End";$case?:"Local::End"};
function select(input:Payload){
  const log:string[]=[];
  const source=()=>{log.push("read");return input;};
  const result=ifLet("Local::Cut",source(),n=>{log.push("yes");return n+1;},()=>{log.push("no");return 0;});
  if(false){
    // @ts-expect-error identical suffix, distinct enum
    is("Other::Cut",input);
    // @ts-expect-error a scalar payload cannot be tested as a nested variant
    at("Local::Cut","Other::Cut",input);
    // @ts-expect-error names must belong to this exact type
    matches(input,"Local::Cut","Other::End");
    // @ts-expect-error the selected payload is a number
    ifLet("Local::Cut",input,(n:string)=>n,()=>"");
  }
  return [result,...log];
}
test("typed case identifiers evaluate the input and the chosen branch exactly once",()=>{
  expect(select({tag:"Cut",_0:4})).toEqual([5,"read","yes"]);
  expect(select({tag:"End"})).toEqual([0,"read","no"]);
});

const sliceSource=`
import { SliceLikeSlice,SliceLikeArray,SliceLikeRef } from "./rustc_type_ir/src/inherent";
const row=new SliceLikeArray([1,2,3]),forward=new SliceLikeRef(row),it=forward.iter();
const empty=new SliceLikeSlice([]),items=new SliceLikeSlice([null,undefined]);
console.log(empty.is_empty(),items.get(0).some,items.get(1).some,it.next_back().value,it.next().value,
    forward.contains(2,(a,b)=>a===b),it.next().value,it.next().done,empty.split_last().some===false);
`;


// A single interner can store type, const and region identifiers in a
// common handle. The second client uses distinct concrete classes.
function mixed(classes:string,constant:string){
  return `
import { TyImpl, GenericArgImpl, TermImpl, PredicateImpl } from "./rustc_type_ir/src/inherent";
import { GenericArgKind } from "./rustc_type_ir/src/generic_arg";
import { fromType, fromConst, fromRegion } from "./bridge";
const table=new GenericArgKind();
const events=[];
class Signature { constructor(id) { this.id=id; } }
class Args { constructor(first) { this.first=first; } }
class IntoArg {
    constructor(id) { this.id=id; }
    into() { events.push(this.id); return new Arg("Type",this.id); }
}
class Context {
    constructor(id) { this.id=id; }
    mk_args_from_iter(values) { events.push("args"); return new Args(values.next().value); }
    debug_assert_alias_term_args_compatible(term,args) { events.push(term.tag,args.first.id); }
}
class TyVar { tag="TyVar"; constructor(id){this.id=id;} }
class Metadata {
    constructor(tag,key) { this.tag=tag;this._0=new TyVar(key); }
    fn_sig(context) { return new Signature(context.id); }
    is_known_rigid() { return true; }
}
${classes}
class Term extends TermImpl {
    calls=0;
    constructor(tag,value) { super(); this.tag=tag;this.value=value;this.id=value.id; }
    kind(){ this.calls++;return {tag:this.tag,value:this.value}; }
}
class Arg extends GenericArgImpl {
    calls=0;
    constructor(tag,id) { super(); this.tag=tag; this.id=id; }
    kind() { this.calls++; return argKind(this.tag,this.id); }
}
class Clause { constructor(tag) { this.tag=tag; } }
class PredicateKind { tag="Clause";constructor(t) { this._0=new Clause(t); } }
class Binder {
    constructor(tag) { this.tag=tag; }
    skip_binder() { return new PredicateKind(this.tag); }
}
class Predicate extends PredicateImpl {
    constructor(tag) { super(); this.tag=tag; }
    kind() { return new Binder(this.tag); }
}
const x=new Handle("Bool"),y=new Handle("Slice");
console.log(x.fn_sig(new Context(3)).id,x.fn_sig(new Context(4)).id,y.is_known_rigid());
console.log(x.is_guaranteed_unsized_raw(),y.is_guaranteed_unsized_raw(),x.calls,y.calls);
const a=new Arg("Type",7),b=new Arg("Const",8),c=new Arg("Lifetime",9);
console.log(a.as_term().value.id,b.as_term().value.id,c.as_term().some);
console.log(a.as_type().value.id,b.as_const().value.id,c.as_region().value.id);
console.log(a.as_const().some,b.as_type().some,c.as_type().some,a.calls,b.calls,c.calls);
console.log(new Predicate("Trait").allow_normalization(),new Predicate("WellFormed").allow_normalization());
const args=[new IntoArg(1),new IntoArg(2)];
const p=x.new_projection(new Context(6),1,38,args);
console.log(p.kind.def_id,p.args.first.id,events.join(","));

const d=new Term("Ty",new Handle("Infer",5)),e=new Term("Const",${constant});
console.log(d.expect_ty().id,e.expect_const().id,d.is_infer(),e.is_infer(),d.is_error(),e.is_error(),d.calls,e.calls);
try{ e.expect_ty(); }catch{ console.log("failed"); }
export { Term, Handle, Arg };
`;

}

const handles=`
class Handle extends TyImpl {
    calls=0;
    constructor(tag,id=0,role="Ty") { super(); this.tag=tag;this.id=id;this.role=role; }
    into(){ events.push(this.id); return new Term(this.role,this); }
    is_ct_var(){ return this.tag==="Variable"; }
    is_ct_error(){ return this.tag==="Error"; }
    kind() { this.calls++; return new Metadata(this.tag,this.id); }
    new_alias(cx,rigid,value) { events.push(rigid); return value; }
}
function argKind(tag,id){
    if(tag==="Type")return fromType(table,new Handle("Infer",id));
    if(tag==="Const")return fromConst(table,new Handle("Const",id,"Const"));
    return fromRegion(table,new Handle("Lifetime",id,"Lifetime"));
}`;

const kinds=`
function asTerm(){ events.push(this.id); return new Term(this.valueTag,this); }
class Handle extends TyImpl {
    calls=0;
    constructor(tag,id=0) { super(); this.tag=tag;this.id=id; }
    valueTag="Ty";
    into=asTerm;
    kind() { this.calls++; return new Metadata(this.tag,this.id); }
    new_alias(cx,rigid,value) { events.push(rigid); return value; }
}
class Constant {
    constructor(id){ this.id=id; }
    is_ct_var(){ return true; }
    is_ct_error(){ return false; }
    valueTag="Const";
    into=asTerm;
}
class Region { constructor(id){ this.id=id; } }
function argKind(tag,id){
    if(tag==="Type")return fromType(table,new Handle("Infer",id));
    if(tag==="Const")return fromConst(table,new Constant(id));
    return fromRegion(table,new Region(id));
}`;

// Independent consumers of one implementation share the actual receiver
// classes, with distinct values and separate evaluations of kind().
const second=`
import { Term, Handle, Arg } from "./kinds.js";
const a=new Term("Ty",new Handle("Bool",7)),entry=new Arg("Const",8).as_term();
if(!entry.some)throw new Error("missing converted term");
const b=entry.value;
console.log(a.expect_ty().id,b.expect_const().id,a.is_infer(),b.is_infer(),a.is_error(),b.is_error(),a.calls,b.calls);
const x=new Arg("Type",11),y=new Arg("Const",12),z=new Arg("Lifetime",13);
console.log(x.expect_ty().id,y.expect_const().id,z.expect_region().id);
const first=new Arg("Const",14).expect_const().into();
const other=new Term("Const",new Arg("Const",15).expect_const());
console.log(first.expect_const().id,other.expect_const().id,new Arg("Type",16).expect_ty().id);
`;

const termSource=`
import { TermImpl } from "./rustc_type_ir/src/inherent";
class Ty {
    constructor(key) { this.key=key; }
    is_ty_var(){ return false; }
    is_ty_error(){ return true; }
}
class Constant {
    constructor(key) { this.key=key; }
    is_ct_var(){ return true; }
    is_ct_error(){ return false; }
}
class Term extends TermImpl {
    calls=0;
    constructor(input){super();this.input=input}
    kind(){this.calls++;return this.input}
}
const a=new Term({tag:"Ty",value:new Ty(5)}),b=new Term({tag:"Const",value:new Constant(6)});
console.log(a.expect_ty().key,b.expect_const().key,a.is_infer(),b.is_infer(),a.is_error(),b.is_error(),a.calls,b.calls);
try{ b.expect_ty(); }catch{ console.log("failed"); }
`;

const mapped=`pub trait Store {
    type Item;
    type List;
    fn gather<It: Iterator<Item=Self::Item>>(self, it: It)->Self::List;
}
pub enum Label<Q: Store> { Parent(Q::Item), Root }
pub struct Row<Q: Store> { pub label:Label<Q>, pub input:Q::List }
impl<Q: Store> Row<Q> {
    pub fn attach(cx:Q, label:Label<Q>, input:Q::List)->Row<Q> { Row { label, input } }
    pub fn assemble(store:Q, tag:Label<Q>, values:impl IntoIterator<Item:Into<Q::Item>>)->Row<Q> {
        let values=store.gather(values.into_iter().map(Into::into));
        Self::attach(store, tag, values)
    }
}`;
test("mapped constructor discovers the sibling by shape and checks its delegation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-mapped-"));
  try{
    const root=join(dir,"input"),pkg=join(root,"project"),out=join(dir,"output"),file=join(pkg,"src/lib.rs");
    await Bun.write(join(pkg,"Cargo.toml"),'[package]\nname="project"\nversion="0.0.0"\nedition="2024"');
    async function render(source:string){
      await Bun.write(file,source);
      const index=moduleIndex(root,out,hostCfg("arm64","linux"));
      const resolver=index.resolver(file,index.target(file),()=>undefined,true);
      return mappedConstructor(resolver.recordIndex!().scope,{
        name:"Row",tag:"Label",context:"Store",collect:"gather",item:"Item",output:"List",base:"attach",convert:"ty.FromLabel"
      });
    }
    const r=await render(mapped);
    expect(r?.method).toBe("assemble");
    expect(r?.code).toContain("new IntoIterator(values).map(Into.into)");
    expect(r?.code).toContain("Row.attach(store,tag,values_,into)");
    const projection=mapped.replace("fn gather<It: Iterator<Item=Self::Item>>(self, it: It)->Self::List;",
      "fn gather<X,Y>(self, it:X)->Y::Final where X:Iterator<Item=Y>, Y:Pack<Self::Item, Self::List>;")+
      "pub trait Pack<T,U>{type Final;} impl<A,R> Pack<A,R> for A {type Final=R;}";
    expect((await render(projection))?.code).toBe(r?.code);
    expect(await render(mapped.slice(0,mapped.indexOf("pub fn assemble"))+"}")).toBeUndefined();
    for(const s of [
      projection.replace("type Final=R;", "type Final=A;"),
      projection.replace("Pack<A,R> for A", "Pack<A,R> for R"),
      projection.replace("Self::Item, Self::List", "Self::List, Self::Item"),
      mapped.replace("input:Q::List)->Row", "input:Q::Item)->Row"),
      mapped.replace("fn attach(", "fn other("),
      mapped.replace("store.gather","tag.gather"),
      mapped.replace("Item=Self::Item","Item=Self::List"),
      mapped.replace("->Self::List;","->Self::Item;"),
      mapped.replace("self, it: It","self, it: usize"),
      mapped.replace("type List;","type Other;"),
      mapped.replace("store.gather","store.unchecked"),
      mapped.replace("Into::into","Other::into"),
      mapped.replace("Self::attach","Self::assemble"),
      mapped.replace("store, tag, values","store, values, tag"),
      mapped.replace("values.into_iter()","tag.into_iter()"),
      mapped.replace("let values","let extra"),
      mapped.replaceAll("store","values_"),
    ])await expect(render(s)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

type Sparse={v0:null|undefined;$case?:"Local::Element"}|{v1:number;$case?:"Local::Number"}|{v5:string;$case?:"Local::Later"};
function projected(input:Sparse){
  if(false){
    // @ts-expect-error the variant's ordinal is part of its identity
    is("Local::Element",1,input);
    // @ts-expect-error an ordinal from a different enum cannot be reused
    ifAt("Other::Number",1,input,Some);
    // @ts-expect-error the indexed payload has type number
    ifAt("Local::Number",1,input,(s:string)=>({s}));
  }
  return ifAt("Local::Element",0,input,Some)??None;
}
test("object option expectations keep identity and error messages without changing primitive options",()=>{
  const value={key:42};
  expect(unwrapRef(Some(value),"missing")).toBe(value);
  expect(unwrapRef(Some(()=>value),"missing")()).toBe(value);
  expect(()=>unwrapRef(None,"missing")).toThrow("missing");
  expect(expectValue(Some(null),"missing")).toBeNull();
  expect(expectValue(Some(undefined),"missing")).toBeUndefined();
  expect(expectValue(Some(0),"missing")).toBe(0);
  expect(expectValue(Some(None),"missing")).toBe(None);
  // @ts-expect-error primitive arguments require the generic expectation
  expect(()=>unwrapRef(Some(42),"missing")).toThrow(TypeError);
});
test("ordinal constructors distinguish absent keys from present null and unit values",()=>{
  expect(projected({v0:null})).toEqual(Some(null));
  expect(projected({v0:undefined})).toEqual(Some(undefined));
  expect(projected({v1:3})).toBe(None);
  const x:Sparse={v5:"payload"};
  expect(is("Local::Later",5,x)).toBeTrue();
  expect(ifAt("Local::Later",5,x,Some)).toEqual(Some("payload"));
});
