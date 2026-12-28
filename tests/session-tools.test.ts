import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {deriveRegistration} from "./derivation";
import {buildProbe} from "./native-audit";
import {CanonicalizedPath} from "../output/rustc_session/src/utils";

test("profile inputs, path fallback and command-line policy come from the configured crate",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-session-"));
  try{
    const root=resolve(import.meta.dir,".."),src=join(root,"compiler"),name="rustc_session/src/utils";
    const file=join(src,name+".rs"),rs=readFileSync(file,"utf8"),targets=sourceOptions(["--compiler-targets"]).targets;
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(src,join(dir,arch),hostCfg(arch),await deriveRegistration(dir),"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=index.target(file);
      const run=(text:string)=>translate(text,target,index.resolver(file,target,()=>undefined,true));
      const ts=run(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("// A non-space option");
      const changed=run(rs.replaceAll("extra_compiler_flags","報告").replaceAll("ICE_REPORT_COMPILER_FLAGS","策略")
        .replace("metadata","略過").replace('"-Z"','"--數值🌳"').replace("[REDACTED]","[已隱藏]")
        .replaceAll("CanonicalizedPath","路徑對").replaceAll("verbatim","原樣"));
      expect(changed).toContain('const 策略 = str.slice(["--數值🌳"');
      expect(changed).toContain('策略_EXCLUDE = str.slice(["略過"');
      expect(changed).toContain('option + "=[已隱藏]"');
      expect(changed).toContain("class 路徑對");
      expect(changed).toContain("Option(this.原樣).is_some()");
      for(const [a,b] of [
        ["a.len() + 1","a.len() + 2"],["args_os()","args()"],["contains(&option)","contains(&arg)"],
        ["Some(arg) => arg","Some(arg) => content"],["None => continue","None => break"],
        ["{option}=[REDACTED]","{content}"],["verbatim: Option<bool>","verbatim: bool"],
        ["|| self.kind","&& self.kind"],[".ok()",".unwrap()"],[".run(f)",".run(f())"],
        ["Option<PathBuf>","Option<String>"],["use rustc_fs_util","use missing"],
      ]){
        expect(rs).toContain(a);
        expect(()=>run(rs.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("owned and canonical path views remain distinct",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-real-path-"));
  try{
    const real=join(dir,"資料🌳"),alias=join(dir,"別名");
    writeFileSync(real,"abc");
    symlinkSync(real,alias);
    const path=CanonicalizedPath.new(alias);
    expect(path.original()).toBe(alias);
    expect((await path.canonicalized()).endsWith("/資料🌳")).toBe(true);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("JIT and Native preserve flag order, exclude build defaults and redact only designated values",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-session-aot-"));
  try{
    const entry=join(import.meta.dir,"session-tools-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]])for(const [argv,value] of [
      [[],null],[["-C","metadata=消失","-Cextra-filename=hidden"],null],
      [["-Z🍊","-C","增量","--crate-type=rlib","--crate-type","bin","-C=","-Z"],[["-Z","🍊","-C","增量","--crate-type","rlib","--crate-type","bin","-C",""],false]],
      [["-Cmetadata=🦀","-C=incremental=不外洩","-Z","incremental","-Cextra-filename=data","-Copt-level=2"],[["-C","incremental=[REDACTED]","-Z","incremental=[REDACTED]","-C","opt-level=2"],true]],
    ] as const){
      const run=Bun.spawnSync([...cmd,...argv],{cwd:dir,env:{...process.env,CARGO_CRATE_NAME:""}});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("true "+JSON.stringify(value));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
