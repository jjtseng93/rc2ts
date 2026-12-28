import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {packed} from "../src/host-packed";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
const id="rustc_codegen_gcc/tests/run/packed_u128";
const program=readFileSync(join(root,"compiler",id+".rs"),"utf8");
test("packed u128 arrays retain the unaligned payload and byte tag in consecutive records",()=>{
  const max=(1n<<128n)-1n,word=(235n<<64n)|8567n;
  const src=[{x:0n,y:255},{x:word,y:1},{x:max,y:0}];
  const rows=packed(src);
  src[1].x=0n;
  expect(rows.map(r=>[r.offset,r.data,r.tag])).toEqual([[0,0n,255],[17,word,1],[34,max,0]]);
  for(const x of [max+1n,-1n])expect(()=>packed([{x,y:1}])).toThrow();
  for(const y of [-1,256,1.2])expect(()=>packed([{x:0n,y}])).toThrow();
});

test("packed record readers use their verified intrinsic, field order and actual C entry status",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-packed-"));
  try{
    const file=join(dir,"app/src/main.rs"),out=join(dir,"output");
    const provider='pub mod intrinsics { #[rustc_intrinsic] pub const fn black_box<T>(input:T)->T; }';
    await Bun.write(join(dir,"platform/Cargo.toml"),'[package]\nname="platform"\nedition="2024"');
    await Bun.write(join(dir,"app/Cargo.toml"),'[package]\nname="app"\nedition="2024"\n[dependencies]\nplatform={path="../platform"}');
    const render=async(source:string,lib=provider)=>{
      await Bun.write(join(dir,"platform/src/lib.rs"),lib);
      await Bun.write(file,source);
      const m=moduleIndex(dir,out),target=m.target(file);
      const code=translate(source,target,m.resolver(file,target,()=>undefined,true));
      await m.writePaths(new Map([[file,code]]),true);
      await Bun.write(target,code);
      return {target,code};
    };
    const sample=program.replaceAll("mini_core","platform").replaceAll("ScalarInt","Slot")
      .replaceAll("data:","payload:").replaceAll("size:","mark:").replace("a.data","a.mark")
      .replaceAll("payload: 0, mark: 1","mark: 255, payload: 1234").replace("\n    0\n}","\n    7\n}");
    const {target,code}=await render(sample);
    expect(code).toContain('from "platform";');
    expect(code).toContain("black_box(a.tag);");
    expect(code).toContain("<Slot>{ payload: 1234n, mark: 255 }");
    const original=join(root,"output",id+".ts");
    expect(similarity(program,readFileSync(original,"utf8"))).toBeGreaterThanOrEqual(.60);
    for(const [entry,status,config] of [[original,0,undefined],[target,7,join(out,"tsconfig.json")]] as const){
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync([...cmd,"🦀"],{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(status);
      }
    }
    const imported=Bun.spawnSync([process.execPath,"-e","import "+JSON.stringify(target)],{cwd:out});
    expect(imported.exitCode,imported.stderr.toString()).toBe(0);
    for(const lib of [provider.replace("->T","->u8"),provider.replace("intrinsics","other"),
      provider.replace("#[rustc_intrinsic]","")])await expect(render(sample,lib)).rejects.toThrow();
    for(const bad of [sample.replace("packed(1)","packed(2)"),sample.replace("u128","i128"),
      sample.replace("a.mark","a.missing"),sample.replace("data[1]","data[2]"),sample.replace("255","256"),
      sample.replace("1234",(1n<<128n).toString())])await expect(render(bad)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
