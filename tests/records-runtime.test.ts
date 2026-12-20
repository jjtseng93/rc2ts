import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const cwd=resolve(import.meta.dir,"..");
function commands(dir:string,file:string,config:string|null){
  const {causes,log,probe}=buildProbe(dir,file,config);
  expect(causes,log).toBe(0);
  return [[process.execPath,file],[probe]];
}
function run(cmd:string[],key:string,value?:string){
  const env={...process.env};
  delete env[key];
  Reflect.deleteProperty(env,"toString");
  if(value!==undefined)env[key]=value;
  const result=Bun.spawnSync(cmd,{cwd,env});
  return {status:result.exitCode,out:result.stdout.toString(),err:result.stderr.toString()};
}

test("translated build scripts read the runtime environment and preserve diagnostic streams",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-build-env-"));
  try{
    const file="output/rustc_macros/build.ts";
    const source=readFileSync(join(cwd,"compiler/rustc_macros/build.rs"),"utf8");
    const ts=readFileSync(join(cwd,file),"utf8");
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain('env.var("RUSTC_BOOTSTRAP")');
    const out='cargo:rerun-if-changed=build.rs\ncargo:rerun-if-env-changed=RUSTC_BOOTSTRAP\n';
    const warnings=[...source.matchAll(/eprintln!\(\s*"([^"]+)"/g)].map(m=>m[1]);
    expect(warnings.length).toBe(3);
    for(const cmd of commands(dir,file,"output/tsconfig.json")){
      for(const value of ["","0","成功🦀"]){
        expect(run(cmd,"RUSTC_BOOTSTRAP",value)).toEqual({status:0,out,err:""});
      }
      const missing=run(cmd,"RUSTC_BOOTSTRAP");
      expect(missing.status).not.toBe(0);
      expect(missing.out).toBe(out);
      expect(missing.err.split("\n").slice(0,warnings.length)).toEqual(warnings);
      expect(missing.err).toContain("wrong command used for building");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("standalone queries use runtime keys and panic with formatted Unicode only on failure",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-var-"));
  try{
    const file=join(dir,"main.ts");
    const source=`
      pub fn present(key:&str) -> bool {std::env::var(key).is_ok()}
      pub fn check(n:i32) -> i32 {
        if n>0 { n } else { panic!("🦀 缺少設定 {n}") }
      }
      fn main() {
        let missing=std::env::var("RC2TS_TEST_VALUE").is_err();
        let env=present("toString");
        println!("{missing} {env}");
        if missing { check(0); }
        println!("{}",check(42));
      }
    `;
    const text=translate(source);
    expect(text).toContain("Reflect.get");
    expect(text).not.toContain("import ");
    await Bun.write(file,text);
    for(const cmd of commands(dir,file,null)){
      for(const value of ["","🍊"]){
        expect(run(cmd,"RC2TS_TEST_VALUE",value)).toEqual({status:0,out:"false false\n42\n",err:""});
      }
      const missing=run(cmd,"RC2TS_TEST_VALUE");
      expect(missing.status).not.toBe(0);
      expect(missing.out).toBe("true false\n");
      expect(missing.err).toContain("🦀 缺少設定 0");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("queries respect shadowing and only consume valid result methods",()=>{
  const expr='std::env::var("KEY").is_ok()';
  const source='pub fn present()->bool{'+expr+'}';
  expect(()=>translate("pub struct std; "+source)).toThrow();
  expect(()=>translate(source.replace("is_ok","unchecked"))).toThrow();
  expect(()=>translate(source.replace("is_ok()","is_err(1)"))).toThrow();
  expect(()=>translate(source.replace('"KEY"',"42"))).toThrow();
  expect(()=>translate('fn panic() {} fn main(){panic!("wrong");}')).toThrow();
  expect(translate("fn main(){panic!()}")).toContain('throw new globalThis.Error("explicit panic")');
  expect(()=>translate('fn main(){panic!("{missing}");}')).toThrow();
});
