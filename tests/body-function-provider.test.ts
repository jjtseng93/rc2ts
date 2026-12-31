import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const common=`
pub(crate) fn available(value:i32)->i32 {
    let mut total = shift(value);
    total += shift(value + 1);
    total += shift(value + 2);
    total += shift(value + 3);
    total
}
fn shift(n:i32)->i32{
    let a = n + 1;
    let b = n - 1;
    let c = a*b;
    c+4
}
`;
const other="pub fn unavailable(){unhandled!()}";
const source=`
use crate::common::available as compute;
pub fn total(value:i32)->i32 {
    let current = compute(value);
    let following = compute(value + 1);
    let previous = compute(value - 2);
    current + following + previous
}
`;
function temporary(){return mkdtempSync(join(tmpdir(),"rc2ts-free-fn-"));}
async function fixture(dir:string,provider:string,arch="arm64",math="",consumer=source){
  const base=join(dir,"sample"),out=join(dir,"out",arch);
  const path=(name:string)=>join(base,"src",name+".rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(path("lib"),'pub mod consumer; pub mod common; pub mod math;');
  await Bun.write(path("common"),provider);
  await Bun.write(path("math"),math);
  const file=path("consumer");
  await Bun.write(file,consumer);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"));
  const run=(code?:string)=>{
    const resolver=idx.resolver(file,idx.target(file),p=>p===path("common")?code:undefined,true);
    return bodyModule(rustTokens(consumer,true),resolver.recordIndex!(),resolver);
  };
  return {idx,file,out,run};
}

test("compile the reachable functions with their original private helpers, aliases, order and cfg",async()=>{
  const dir=temporary();
  try{
    for(const arch of ["arm64","x64"])for(const namespace of [false,true]){
      const configured=common.replace("fn shift",`#[cfg(target_arch="x86_64")]
fn shift(n:i32)->i32 { n + 1 }
#[cfg(target_arch="aarch64")]
fn shift`);
      const rs=namespace?source.replace("common::available as compute","common as ops")
        .replaceAll("compute(","ops::available("):source;
      const {out,idx,file,run}=await fixture(dir,configured+other,arch,"",rs);
      const ts=run(),target=idx.target(file);
      expect(ts).toContain(namespace?'import * as ops from "sample/common/@fn.available"':
        'import { available as compute } from "sample/common/@fn.available"');
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const dep=join(out,"src/common.fn.available.ts"),code=await Bun.file(dep).text();
      expect(code).not.toContain("unavailable");
      expect(code).not.toContain("export function shift");
      expect(code.indexOf("function shift")).toBeGreaterThan(code.indexOf("function available"));
      expect(code.includes("let c = a * b")).toBe(arch==="arm64");
      const active=arch==="arm64"?common:common.slice(0,common.indexOf("fn shift"))+"fn shift(n:i32)->i32 { n + 1 }";
      expect(similarity(active,code)).toBeGreaterThanOrEqual(.6);
      const config=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,'import {total} from "./src/consumer"; console.log(total(2));');
      for(const path of [dep,target]){
        const a=auditProbe(dir,path,config);
        expect(a.causes,a.log).toBe(0);
      }
      const build=buildProbe(dir,main,config);
      expect(build.causes,build.log).toBe(0);
      for(const args of [[process.execPath,main],[build.probe]]){
        const result=Bun.spawnSync(args,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe(arch==="arm64"?"190\n":"50\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("existing providers remain authoritative and incomplete dependencies cannot become executable",async()=>{
  const dir=temporary();
  try{
    const {run}=await fixture(dir,common+other);
    expect(run('export function available(value: number): number { return value; }'))
      .toContain('import { available as compute } from "sample/common"');
    for(const code of ["","export type available = boolean;","export const available = 3;",
      "export function available(): number { return 0; }"])expect(()=>run(code)).toThrow();
    for(const code of [
      common,
      common.replace("pub(crate) ","")+other,
      common.replace("pub(crate) ","pub(self) ")+other,
      "#[cfg(windows)]"+common+other,
      common.replace("fn shift","#[cfg(windows)] fn shift")+other,
      common.replace("c+4","false")+other,
      common.replace("c+4","available(n)")+other,
      common.replace("c+4","shift(n)")+other,
      common.replace("c+4","impl_missing!(n)")+other,
      common+"fn shift(_:i32)->i32{1}"+other,
      "pub fn available(v:i32)->i32{v}"+other,
    ]){
      const {run}=await fixture(dir,code);
      expect(()=>run(),code).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("a projected function resolves nested imports in the defining module and rejects cross-file cycles",async()=>{
  const dir=temporary();
  try{
    const caller=`use crate::math::{square as shift, unavailable};\n`+
      common.slice(0,common.indexOf("fn shift"))+other;
    const math=`
pub(super) fn square(n:i32)->i32 {
    let a = n + 1;
    let b = n - 1;
    let c = a*b;
    let correction = 4;
    c + correction
}
`+other;
    const {idx,file,out,run}=await fixture(dir,caller,"arm64",math);
    const ts=run();
    await Bun.write(idx.target(file),ts);
    await idx.writePaths(new Map([[file,ts]]));
    const dep=await Bun.file(join(out,"src/common.fn.available.ts")).text();
    expect(dep).toContain('import { square as shift } from "sample/math/@fn.square"');
    expect(dep).not.toContain("unavailable");
    const mathFile=join(out,"src/math.fn.square.ts");
    expect(await Bun.file(mathFile).text()).toContain("export function square(n: i32)");
    const main=join(out,"main.ts"),config=join(out,"tsconfig.json");
    await Bun.write(main,'import {total} from "./src/consumer"; console.log(total(2));');
    for(const p of [mathFile,main]){
      const a=auditProbe(dir,p,config);
      expect(a.causes,a.log).toBe(0);
    }
    const result=Bun.spawnSync([process.execPath,main],{cwd:out});
    expect(result.exitCode,result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toBe("190\n");
    for(const invalid of [
      math.replace("pub(super) ",""),
      math.replace("pub(super) ","#[cfg(windows)] pub(super) "),
      "use crate::common::available;\n"+math.replace("c + correction","c + available(correction)"),
      math.replace("c + correction","c + unknown(correction)"),
    ]){
      const bad=await fixture(dir,caller,"arm64",invalid);
      expect(()=>bad.run(),invalid).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);
