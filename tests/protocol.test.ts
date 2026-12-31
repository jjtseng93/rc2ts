import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyDeclarations,type ImplItem} from "../src/body-declarations";
import {moduleIndex} from "../src/modules";
import {protocolModule} from "../src/protocol-module";
import {pullProgram} from "../src/pull-program";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {into_iter} from "../src/std-pull";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {protocolPackage} from "./protocol-package";

const compiler=resolve(import.meta.dir,"../compiler"),unit="rustc_type_ir/src/interner";
function run(dir:string,entry:string,cfg:string,expected:string){
  const native=buildProbe(dir,entry,cfg);
  expect(native.causes,native.log).toBe(0);
  for(const command of [[process.execPath,"--tsconfig-override="+cfg,entry],[native.probe]]){
    const result=Bun.spawnSync(command,{cwd:dir});
    expect(result.exitCode,result.stderr.toString()).toBe(0);
    expect(result.stdout.toString().trim()).toBe(expected);
  }
}
test("real context, defaults, marker expansion and generic iterator implementations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-protocol-"));
  try{
    const {lib,deps,syn}=await protocolPackage(dir);
    const file=join(compiler,unit+".rs"),source=readFileSync(file,"utf8");
    const targets=sourceOptions(["--compiler-targets"]).targets;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const index=moduleIndex(compiler,out,hostCfg(arch,"linux"),syn,lib,deps,undefined,undefined,undefined,targets);
      const path=index.target(file),resolver=index.resolver(file,path,()=>undefined,true);
      const code=translate(source,path,resolver);
      expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
      expect(code).toContain('Self["LocalDefId"]');
      expect(code).toContain('GenericArgsSlice<Self, $a>');
      expect(code).toContain('Lift<J, { Lifted: J[K] }>');
      expect(code).toContain('return self.with_cached_task(task)');
      expect(code).toContain("Iter.results<T, E>");
      expect(code).toContain("into_iter<T>");
      expect(code).toContain("OutputOf<T,");
      await Bun.write(path,code);
      await index.writePaths(new Map([[file,code]]),true);
      const cfg=join(out,"tsconfig.json");
      const check=auditProbe(dir,path,cfg);
      expect(check.causes,check.log).toBe(0);
      const reader=join(out,"reader.ts"),session=join(out,"session.js");
      await Bun.write(reader,readerSource);
      await Bun.write(session,sessionSource);
      run(dir,reader,cfg,"nu23456nu8 1,2,3,4,5,6,7,8,9 broken 10 2");
      run(dir,session,cfg,"51 13 ok 26 6 0 1");
      const edges=join(out,"edges.ts");
      await Bun.write(edges,edgeSource);
      run(dir,edges,cfg,"ok");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);

const report=`pub trait Report {
    type Value;
    fn read(self, a:Self::Value, b:Self::Value)->Self::Value;
}`;
const base=`use crate::other;
pub trait Engine {
    type Value;
    fn enabled(self)->bool { true }
    fn combine(self, a:Self::Value,b:Self::Value)->Self::Value;
    fn accept(self, a:Self::Value,b:Self::Value)->Self::Value { self.combine(a,b) }
}
impl<X: Engine> other::Report for X {
    type Value = X::Value;
    fn read(self, left:X::Value, right:X::Value)->X::Value { X::combine(self,left,right) }
}`;
async function fixture(dir:string,body=base,contract=report){
  const root=join(dir,"input"),pkg=join(root,"project"),out=join(dir,"output"),file=join(pkg,"src/core_ops.rs");
  await Bun.write(join(pkg,"Cargo.toml"),'[package]\nname="project"\nversion="0.0.0"\nedition="2024"');
  await Bun.write(join(pkg,"src/lib.rs"),"pub mod other; pub mod core_ops;");
  await Bun.write(file,body);
  await Bun.write(join(pkg,"src/other.rs"),contract);
  const index=moduleIndex(root,out,hostCfg("arm64","linux")),target=index.target(file);
  const resolver=index.resolver(file,target,()=>undefined,true),ctx=resolver.recordIndex!();
  const read=(source=body)=>protocolModule(rustTokens(source),()=>ctx,true);
  return {ctx,read,index,file,target,out};
}
test("renamed context keeps this, verifies each call and checks the source of its trait",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-protocol-scope-"));
  try{
    const {read,index,file,target,out}=await fixture(dir);
    const code=read()!;
    expect(code).toContain("return self.combine(left, right)");
    expect(code).toContain("return this.combine(a, b)");
    expect(()=>read(base.replaceAll("Engine","Different"))).toThrow(/unindexed/);
    await Bun.write(target,code);
    await index.writePaths(new Map([[file,code]]),true);
    const entry=join(out,"client.ts");
    await Bun.write(entry,`
import {EngineDefaults,implReport,type Engine} from "./project/src/core_ops";
class Small implements Engine<Small>{
    declare readonly Value:number;
    scale=7;
    enabled=EngineDefaults.enabled;
    accept=EngineDefaults.accept;
    combine(first:number,second:number){return first*this.scale+second;}
}
const x=new Small();
console.log(x.enabled(),x.accept(2,3),implReport.read(x,3,2));`);
    run(dir,entry,join(out,"tsconfig.json"),"true 17 23");
    for(const [from,to] of [
      ["X::combine(self,left,right)","X::wrong(self,left,right)"],
      ["self.combine(a,b)","self.combine(b,a)"],
      ["fn enabled(self)->bool","fn enabled(self)->Self::Value"],
      ["left:X::Value","left:&X::Value"],
      ["type Value = X::Value","type Value = bool"],
      ["other::Report","other::Wrong"],
      ["use crate::other;","use crate::other as nested;"],
      ["fn enabled(self)","fn enabled(&mut self)"],
      ["type Value;","type Value; type Value;"]
    ]){
      const attempted=await fixture(dir,base.replace(from,to));
      expect(()=>attempted.read(),from).toThrow();
    }
    for(const contract of [
      report.replace("fn read(self","fn read(&self"),
      report.replace("b:Self::Value","b:bool"),
      report.replace("trait Report","trait Report: Copy"),
      report.replace("type Value;","type Value: Copy;"),
      report.replace("pub trait","trait"),
    ]){
      const bad=await fixture(dir,base,contract);
      expect(()=>bad.read(),contract).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("pull programs validate post-error control flow, callback consumption and shadowed bindings",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-protocol-pull-"));
  try{
    const {ctx}=await fixture(dir);
    const source=readFileSync(join(compiler,unit+".rs"),"utf8");
    const snippet=source.slice(source.indexOf("pub trait CollectAndApply"),source.indexOf("impl<I: Interner> search_graph"))
      .replaceAll("CollectAndApply","FoldSlice").replaceAll("collect_and_apply","finish")
      .replaceAll(/\biter\b/g,"source").replaceAll(/\bt0\b/g,"head");
    const compile=(text:string)=>{
      const [api,...rest]=bodyDeclarations(rustTokens(text));
      if(api.kind!=="trait")throw SyntaxError("missing trait");
      return pullProgram(ctx.scope,api,rest.filter((m):m is ImplItem=>m.kind==="impl"));
    };
    expect(compile(snippet)).toContain("static finish<T, R>");
    for(const [from,to] of [
      ["source.next()","source.next_back()"],
      ["f(&[head])","f(&[head, head])"],
      ["let head = head?;","let head = head;"],
      ["let Some(head)","let Some(Ok)"],
      [".chain(source)",".chain(missing)"],
      ["return f(&[]);","return f(&[missing]);"],
      ["let Some(head) = source.next()","let duplicate = f(&[]); let Some(head) = source.next()"]
    ]){
      expect(snippet).toContain(from);
      expect(()=>compile(snippet.replace(from,to)),from).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("the first half of a chain stays lazy and preserves distinct empty payloads",()=>{
  let reads=0;
  const steps=into_iter([undefined,null,7]);
  const tail={next(){reads++;return steps.next();}};
  const joined=into_iter<number|null|undefined>([4,5]).chain(tail);
  expect(reads).toBe(0);
  expect(joined.next().value).toBe(4);
  expect(joined.next().value).toBe(5);
  expect(reads).toBe(0);
  expect(joined.collect()).toEqual([undefined,null,7]);
  expect(reads).toBe(4);
});

const sessionSource=`import {InternerDefaults,implCx,IncludeSizedImplicitBounds as Include} from "./rustc_type_ir/src/interner";
class Session {
 next_trait_solver_globally=InternerDefaults.next_trait_solver_globally;
 for_each_impl_reject_via_simplified_and_ground_self_ty=InternerDefaults.for_each_impl_reject_via_simplified_and_ground_self_ty;
 ticks=0;
 offset=13;
 for_each_impl_reject_via_simplified_self_ty(trait,f){
   this.ticks++;return f(trait+this.offset);
 }
 mk_tracked(data,index){this.ticks++;return {data,index};}
 get_tracked(value){this.ticks++;return value.data;}
 with_cached_task(task){this.ticks++;return [task(),this.offset];}
 with_global_cache(read){this.ticks++;return read(this.offset);}
 assert_evaluation_is_concurrent(){this.ticks++;}
}
const s=new Session();
if(!s.next_trait_solver_globally())throw Error("wrong default");
const item=s.for_each_impl_reject_via_simplified_and_ground_self_ty(4,x=>x*3);
const p=implCx.with_cached_task(s,()=>"ok"),a=implCx.mk_tracked(s,p[0],p[1]);
const value=implCx.get_tracked(s,a);
const answer=implCx.with_global_cache(s,id=>id*2);
implCx.assert_evaluation_is_concurrent(s);
console.log(item,p[1],value,answer,s.ticks,Include.Yes,Include.No);

`;

const readerSource=`import {implCollectAndApply as A,implCollectAndApplyResult as B} from "./rustc_type_ir/src/interner";
import {Ok,Err,type Result} from "@rc2ts/compat";
import {into_iter} from "@rc2ts/std-pull"; import {Iter} from "@rc2ts/std-iter";
type Cell=number|null|undefined;
let calls=0;
function describe(rows:readonly Cell[]){
 calls++;
 let out="";
 for(let i=0;i<rows.length;i++){
  const t=rows[i];out+=t===null?"n":t===undefined?"u":""+t;
 }
 return out;
}
function formatNumbers(rows:readonly number[]){
 if(!Array.isArray(rows))throw Error("expected a slice");
 calls++;
 let s="",sum=0;
 for(let i=0;i<rows.length;i++){
   const item=rows[i];
   if(typeof item!=="number")throw Error("expected numbers");
   sum+=item;
   s+=(i?",":"")+item;
 }
 if(sum!==45)throw Error("unexpected sum");
 return s;
}
const arr:Cell[]=[16,null,undefined,2,3,4,5,6,null,undefined,8];
const values=into_iter(arr);values.next();
const x=A.collect_and_apply(values,describe);
const ys:Result<number,string>[]=[Ok(1),Ok(2),Ok(3),Ok(4),Ok(5),Ok(6),Ok(7),Ok(8),Ok(9)];
const y=B.collect_and_apply(Iter.results(ys),formatNumbers);
const zs:Result<number,string>[]=[Ok(1),Ok(2),Ok(3),Ok(4),Ok(5),Ok(6),Ok(7),Ok(8),Err("broken"),Ok(10)];
const errors=Iter.results(zs);
const z=B.collect_and_apply(errors,formatNumbers),tail=errors.next();
if(!y.ok||z.ok||!tail||!tail.ok)throw Error("unexpected result");
console.log(x,y.value,z.error,tail.value,calls);

`;

const edgeSource=`import {implCollectAndApply as A,implCollectAndApplyResult as B} from "./rustc_type_ir/src/interner";
import {Ok,Err,type Result} from "@rc2ts/compat";
import {into_iter} from "@rc2ts/std-pull"; import {Iter} from "@rc2ts/std-iter";
const out:string[]=[];
let calls=0;
function formatRow(xs:readonly (string|number|null|undefined)[]){
 if(!Array.isArray(xs))throw Error("expected a slice");
 calls++;
 let s="";
 for(let i=0;i<xs.length;i++){
  const t=xs[i];
  s+=t===null?"n":t===undefined?"u":String(t);
 }
 return s;
}
for(let n=0;n<=12;n++){
 const rows=new Array<number|null|undefined>();
 for(let i=0;i<n;i++)rows.push(i%3===0?null:i%3===1?undefined:i);
 const x=A.collect_and_apply(into_iter(rows),formatRow);
 const ys=rows.map(t=>Ok(t));
 const y=B.collect_and_apply(Iter.results(ys),formatRow);
 if(!y.ok||x!==y.value)throw Error("bad result");
 out.push(x);
}
if(calls!==26)throw Error("expected exactly one callback per successful collection");
for(let i=0;i<=15;i++){
 const items:Array<Result<string,string>>=[];
 for(let j=0;j<16;j++)items.push(i===j?Err("bad"):Ok(String(j)));
 const it=Iter.results(items);
 const res=B.collect_and_apply(it,formatRow);
 const next=it.next();
 if(res.ok||res.error!=="bad"||calls!==26)throw Error("callback on err");
 if(i===15?next!==null:!next||!next.ok||next.value!==String(i+1))throw Error("missed error");
}
const cut=into_iter(["ignored","a","b","c"]);cut.next();out.push(A.collect_and_apply(cut,formatRow));
if(out.at(-1)!=="abc"||out[0]!==""||out[3]!=="nu2")throw Error("wrong output");
console.log("ok");
`;

test("private marker repetition checks the original slot, target witness and external evidence",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-protocol-marker-"));
  const source=`use crate::other::{self, Stone};
    pub trait Family {
      type First;
      type Second;
      fn ready(self)->bool;
    }
    macro_rules! bound {
      ($($k:ident),* $(,)?) => {
        pub trait Transfer<N>: Family<$($k:crate::other::Shift<N, Later=N::$k>,)*>
        where N: Family, {}
        impl<M,N> Transfer<N> for M
        where N: Family, M: Family<$($k:crate::other::Shift<N, Later=N::$k>,)*>, {}
      };
    }
    bound! { First, Second, }
    impl<R: Family> other::Receiver for R {
      type Entry=Stone;
      fn check(self)->bool { R::ready(self) }
    }`;
  const target=`#[derive(Clone, Copy)] pub struct Stone;
    pub trait Shift<N>{type Later;}
    pub trait Receiver { type Entry:Copy; fn check(self)->bool; }`;
  try{
    const valid=await fixture(dir,source,target);
    const ts=valid.read();
    expect(ts).toContain("Shift<N, { Later: N[K] }>");
    expect(ts).toContain('type bound = "First" | "Second"');
    expect(ts).toContain("readonly Entry: Stone");
    for(const [from,to] of [
      ["First, Second,","First, Lost,"],
      ["First, Second,","First, First,"],
      ["M: Family<","M: Other<"],
      ["Later=N::$k","Later=N::Second"],
      ["Transfer<N> for M","Transfer<M> for N"],
      ["crate::other::Shift","crate::other::NotShift"],
      ["bound! { First, Second, }","bound! { First, Second, } bound! { First }"]
    ]){
      const invalid=fixture(dir,source.replaceAll(from,to),target).then(x=>x.read());
      await expect(invalid,from).rejects.toThrow(SyntaxError);
    }
    for(const next of [target.replace("type Later","type Current"),target.replace("Clone, Copy","Clone"),
      target.replace("Clone, Copy","Copy"),target.replace("Entry:Copy","Entry:Eq"),
      target.replace("Shift<N>","Shift<N, A>")]){
      const bad=await fixture(dir,source,next);
      expect(()=>bad.read(),next).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);
