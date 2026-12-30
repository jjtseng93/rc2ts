import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
const model=`
pub struct Item<'a> {pub n:i32, pub title:&'a str}
pub struct Pair<'a,'b> {pub x:Item<'a>, pub y:Item<'b>}
impl<'a> Item<'a>{
    pub fn keep<T>(&self, pair:&Pair<'_, 'a>, value:T)->T {value}
    pub fn dispatch(&self,item:&Item<'_>, f:impl FnOnce(&Item<'_>)->i32)->i32 {f(item)}
    pub fn mixed(&self, first:&Item<'_>, second:&Item<'_>)->i32 {self.n+first.n+second.n}
    pub fn coupled(&self,other:&Pair<'_,'a>)->i32 {other.x.n+other.y.n}
    pub fn tied(&self,other:&Item<'a>)->i32 {other.n}
}
pub fn explicit<'in0>(first:&Item<'in0>, pair:&Pair<'_, 'in0>)->i32 {first.n+pair.x.n}
pub fn pick(first:&Item<'_>, second:&Item<'_>)->i32 {first.n-second.n}
`;
const body=`
use crate::model::{Item,Pair,pick,explicit};
fn nested<'a>(item:&Item<'a>, pair:&Pair<'_, 'a>)->i32 {explicit(item,pair)}
fn local(item:&Item<'_>, pair:&Pair<'_,'_>)->i32 {item.n+pair.x.n+pair.y.n}
pub fn run<'a,'b>(left:&Item<'a>, right:&Item<'b>, pair:&Pair<'b,'a>)->i32 {
  nested(left,pair)+local(left,pair)+pick(left,right)+left.mixed(right,left)+left.coupled(pair)+left.tied(left)
}
pub fn title<'a>(item:&Item<'a>)->&'a str {item.title}
pub struct Tag<'a>(pub &'a str);
fn fresh<'a>()->Tag<'a>{Tag("新")}
fn through<'a>(t:Tag<'a>)->Tag<'a>{t}
pub fn contexts<'a>(text:&'a str,t:Tag<'a>,f:impl Fn(Tag<'_>)->bool)->bool{
    f(Tag(text)) && f(fresh()) && f(through(t))
}
pub fn apply(item:&Item<'_>, mut f:impl FnMut(&Item<'_>)->i32)->i32 {f(item)}
pub fn call<'a,'b>(left:&Item<'a>,right:&Item<'b>,pair:&Pair<'b,'a>)->i32 {
    left.keep(pair, left.dispatch(right, |x| x.n)) + apply(left, |x| x.n)
}
pub fn relay(left:&Item<'_>,right:&Item<'_>)->i32 { left.mixed(left,right) }
`;

test("each path placeholder binds independently without capturing the receiver's lifetime",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-regions-"));
  try{
    const base=join(dir,"sample"),provider=join(base,"src/model.rs"),file=join(base,"src/run.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    await Bun.write(join(base,"src/lib.rs"),"pub mod model;pub mod run;");
    await Bun.write(provider,model);
    await Bun.write(file,body);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(base,out,hostCfg(arch,"linux"));
      const emit=(f:string,source:string,code?:string)=>{
        const r=idx.resolver(f,idx.target(f),dep=>dep===provider?code:undefined,true);
        return bodyModule(rustTokens(source,true),r.recordIndex!(),r);
      };
      const code=emit(provider,model),ts=emit(file,body,code);
      expect(code).toContain("keep<T, $in0>(pair: Pair<$in0, $a>, value: T)");
      expect(ts).toContain("f: <$arg0>(a0: Item<$arg0>) => i32");
      expect(code).toContain("mixed<$in0, $in1>(first: Item<$in0>, second: Item<$in1>)");
      expect(code).toContain("explicit<$in0, $in1>(first: Item<$in0>, pair: Pair<$in1, $in0>)");
      expect(code).toContain("coupled<$in0>(other: Pair<$in0, $a>)");
      expect(ts).toContain("local<$in0, $in1, $in2>(item: Item<$in0>, pair: Pair<$in1, $in2>)");
      const files=new Map([[file,ts],[provider,code]]);
      for(const [f,s] of files)await Bun.write(idx.target(f),s);
      await idx.writePaths(files);
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      const inputs=await Bun.file(join(out,"src/@run.d.ts")).text();
      expect(inputs).toContain("mixed<$in0, $in1>(x0: Item<$in0>, x1: Item<$in1>)");
      expect(inputs).toContain("tied(x0: Item<$a>)");
      await Bun.write(main,`import {Item} from "./model";
import {run,relay,title,apply,call,contexts,Tag} from "./run";
const left=new Item<"left">({n:5,title:"left"});
const right=new Item<"right">({n:3,title:"right"});
const observed:string[]=[];
if(!contexts("先",new Tag("末"),t=>observed.push(t._0)>0)||observed.join("")!=="先新末")throw Error("context");
if(call(left,right,{x:right,y:left})!==8||apply(left,x=>x.n)!==5)throw Error("callback");
if(run(left,right,{x:right,y:left})!==49||relay(left,right)!==13||title(left)!=="left")throw Error("call");
`);
      for(const f of files.keys())expect(auditProbe(dir,idx.target(f),config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
      for(const bad of [
        body.replace("left.keep(pair","right.keep(pair"),
        body.replace("nested(left,pair)","nested(right,pair)"),
        body.replace("left.tied(left)","left.tied(right)"),
        body.replace("left.coupled(pair)","right.coupled(pair)"),
        body.replace("left.mixed(right,left)","left.mixed(pair,left)"),
      ])expect(()=>emit(file,bad,code)).toThrow(/E0308/);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
