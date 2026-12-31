import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {BodyInference} from "../src/body-inference";
import {BodyObligations} from "../src/body-obligations";
import {bodyModule} from "../src/body-emitter";
import {parseBodyType} from "../src/body-type";
import {type Term,type Variables,substitute} from "../src/body-values";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const model=`
pub trait Allowed { fn id(&self) -> u32; }
pub trait Check<C> {}
pub struct Token<'a> { pub id: u32, pub source: &'a u32 }
pub struct Context<'a> { pub source: &'a u32 }
pub struct Counter { pub value: u32 }
pub struct Pack<T>(pub T);
pub struct Table<I: Allowed> { pub first: I }
impl<'a> Allowed for Token<'a> { fn id(&self)->u32 { self.id } }
impl Allowed for Counter { fn id(&self)->u32 { self.value } }
impl<'a> Check<Context<'a>> for Token<'a> {}
impl<'a,T:Allowed> Check<Context<'a>> for Pack<T> {}
impl<'a> Context<'a> {
    pub fn apply<T>(&self, value: T) -> T where T: Check<Context<'a>> { value }
    pub fn plain<T>(&self, value:T) -> T { value }
}
impl<I:Allowed> Table<I> {
    pub fn get(&self) -> &I { &self.first }
    pub fn replace<T:Allowed>(&self, current:I, other:T)-> T { other }
}
`;
const consumer=`
use crate::model::{Context, Token, Table};
pub fn read<'q>(cx: &Context<'q>, value: Token<'q>, table: &Table<Token<'q>>) -> u32 {
    let copied = cx.apply(value);
    copied.id + table.get().id
}
`;
function setup(dir:string,arch="arm64",source=consumer,input=model){
  const base=join(dir,"example"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="example"\nversion="0.1.0"\nedition="2024"\n');
  writeFileSync(join(src,"lib.rs"),"pub mod other; pub mod model; pub mod consumer;");
  writeFileSync(join(src,"other.rs"),"pub trait Check<C> {} pub trait Allowed { fn id(&self)->u32; }");
  writeFileSync(join(src,"model.rs"),input);
  const file=join(src,"consumer.rs");
  writeFileSync(file,source);
  const index=moduleIndex(base,out,hostCfg(arch,"linux"));
  const resolver=index.resolver(file,index.target(file),()=>undefined,true),ctx=resolver.recordIndex!();
  return {index,out,file,scope:ctx.scope,emit:()=>bodyModule(rustTokens(source,true),ctx,resolver)};
}
const region=(name:string):Term=>({name:"$"+name,args:[],region:true,parameter:true});
const read=(s:string)=>parseBodyType(rustTokens(s));
test("project method-specific bounds after argument inference and preserve receiver parameters",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bounds-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,emit}=setup(dir,arch);
      const code=emit();
      expect(code).toContain("cx.apply(value)");
      await Bun.write(index.target(file),code);
      await index.writePaths(new Map([[file,code]]));
      const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(input).toContain("apply(x0: Token<$a>): Token<$a>;");
      expect(input).toContain("get(): I;");
      expect(input).not.toContain("apply<T>");
      expect(input).not.toContain("$q");
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {read} from "./src/consumer";
const cx={apply(x:{id:number}){return x;}};
const table={get(){return {id:5};}};
console.log(read(cx,{id:34},table));
`);
      expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("39\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("an unrelated trait, unmet condition, lifetime mismatch or incomplete impl cannot satisfy a call",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-rejections-"));
  try{
    const failed=[
      [consumer,model.replace("impl<'a> Check<Context<'a>> for Token<'a> {}","")],
      [consumer,model.replace("where T: Check<","where T: crate::other::Check<")],
      [consumer,model.replace("impl<I:Allowed>","impl<I:crate::other::Allowed>")],
      [consumer,model.replace("fn id(&self)->u32 { self.id }","")],
      [consumer,model.replace("Table<I: Allowed>","Table<I>")],
      [consumer,model.replace("impl<'a> Check<Context<'a>>","impl<'a> Check<Context<'static>>")],
      [consumer,model.replace("impl<'a> Check<Context<'a>>","impl<'a> !Check<Context<'a>>")],
      [consumer.replace("read<'q>","read<'q,'r>").replace("value: Token<'q>","value: Token<'r>"),model],
      [consumer.replace("cx.apply(value)","cx.apply(table)"),model],
      [consumer.replace("cx.apply(value)","cx.apply(false)"),model],
    ];
    for(const [caller,input] of failed)expect(setup(dir,"arm64",caller,input).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("receiver substitutions cannot be overwritten by inferred method arguments",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-inference-"));
  try{
    const infer=new BodyInference(setup(dir).scope),proof=new BodyObligations(infer);
    const vars:Variables=new Map([["$q",region("q")]]);
    const ty=(s:string)=>infer.resolve(read("crate::model::"+s),vars);
    const table=ty("Table<crate::model::Token<'q>>"),t=ty("Token<'q>"),other=ty("Counter");
    const actual=infer.method(table,"replace")!,formal=infer.method(infer.generic(table),"replace")!;
    const inferred=new Map([["T",other],["I",other]]);
    const projected=proof.project(table,actual,formal,inferred,[t,other]);
    expect(projected.params).toEqual([]);
    expect(projected.args.map(a=>a.name)).toEqual(["I","Counter"]);
    expect(projected.result.name).toBe("Counter");
    expect(()=>proof.project(table,actual,formal,inferred,[other,other])).toThrow("mismatched argument 0");
    expect(()=>proof.project(table,actual,formal,inferred,[t,t])).toThrow("mismatched argument 1");
    expect(()=>proof.project(table,actual,formal,new Map(),[t,other])).toThrow("unbound method argument");
    const cx=ty("Context<'q>"),pack=ty("Pack<crate::model::Token<'q>>");
    const apply=infer.method(cx,"apply")!,api=infer.method(infer.generic(cx),"apply")!;
    const nested=proof.project(cx,apply,api,new Map([["T",pack]]),[pack]);
    expect(nested.result.args[0].args[0].name).toBe("$a");
    const absent=ty("Pack<bool>");
    expect(()=>proof.project(cx,apply,api,new Map([["T",absent]]),[absent])).toThrow("missing implementation");
    const plain=infer.method(cx,"plain")!,generic=infer.method(infer.generic(cx),"plain")!;
    expect(proof.project(cx,plain,generic,new Map([["T",other]]),[other]).params).toEqual(["T"]);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("real cross-module trait witnesses require the same interner and lifetime",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-compiler-"));
  try{
    const root=realpathSync(resolve(import.meta.dir,"../compiler"));
    const file=join(root,"rustc_mir_transform/src/function_item_references.rs");
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(root,join(dir,arch),hostCfg(arch,"linux"),new Map(),undefined,[],
        undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const source=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
      const infer=new BodyInference(source),proof=new BodyObligations(infer);
      const vars:Variables=new Map([["$q",region("q")],["$z",region("z")]]);
      const type=(s:string)=>infer.resolve(read(s),vars);
      const tx=type("TyCtxt<'q>"),generic=infer.generic(tx),ty=type("Ty<'q>");
      for(const name of ["erase_and_anonymize_regions","normalize_erasing_regions","expand_abstract_consts"]){
        const m=infer.method(tx,name)!,f=infer.method(generic,name)!;
        const check=(v:Term)=>{
          const concrete=new Map([["T",v]]);
          return proof.project(tx,m,f,concrete,m.args.map(a=>substitute(a,concrete)));
        };
        expect(check(ty).result).toMatchObject({name:"Ty",args:[{name:"$tcx"}]});
        expect(check(type("GenericArgs<'q>")).result.name).toBe("GenericArgs");
        expect(()=>check(type("Span"))).toThrow(SyntaxError);
        expect(()=>check(type("Ty<'z>"))).toThrow(SyntaxError);
        expect(()=>check(tx)).toThrow(SyntaxError);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("relax only the declared parameter's real Sized bound and keep its other witnesses",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-relax-"));
  try{
    const source=`use crate::model::{Context,Token,Table};
pub fn read<'q>(cx:&Context<'q>,value:&Token<'q>,table:&Table<Token<'q>>)->u32 {
    cx.inspect(value) + table.get().id
}`;
    const input=`
pub struct Context<'a>(pub &'a u32);
pub trait Check<C>{}
pub struct Token<'a> {pub id:u32,pub name:&'a str}
impl<'a> Check<Context<'a>> for Token<'a> {}
impl<'a> Context<'a>{
    pub fn inspect<T:?Sized>(&self,value:&T)->u32 where T:Check<Context<'a>> { *self.0 }
}
pub struct Table<I:?Sized> { pub first:I }
impl<I:?Sized> Table<I> {
    pub fn get(&self)->&I { &self.first }
}`;
    const emit=(rs:string,arch="x64")=>setup(dir,arch,source,rs).emit;
    for(const arch of ["arm64","x64"]){
      expect(emit(input,arch)()).toContain("cx.inspect(value)");
      const moved=input.replace("inspect<T:?Sized>","inspect<T>").replace("where T:Check","where T:?Sized+Check");
      expect(emit(moved,arch)()).toContain("table.get().id");
      expect(emit(input.replace("T:?Sized","T:?Sized+?Sized"),arch)).toThrow("duplicate relaxed bound");
      expect(emit(input.replace("T:?Sized","T:?Check"),arch)).toThrow("invalid relaxed bound");
      expect(emit(input.replace("impl<'a> Check<Context<'a>> for Token<'a> {}",""),arch)).toThrow("missing implementation");
      expect(emit("pub trait Sized {}"+input,arch)).toThrow("invalid relaxed bound");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
