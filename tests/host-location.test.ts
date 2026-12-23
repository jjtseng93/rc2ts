import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {hostModule} from "../src/host-module";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

function execute(dir:string,target:string,out:string){
  const {causes,probe,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
  expect(causes,log).toBe(0);
  for(const cmd of [[process.execPath,target],[probe]]){
    const run=Bun.spawnSync(cmd,{cwd:out});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe("");
  }
}

test("the two independent upstream callers preserve Rust line, file and column on both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-location-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const expected=new Map<string,string>();
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=moduleIndex(root,out,hostCfg(arch),undefined,undefined,undefined,undefined,undefined,undefined,targets);
      const output=new Map<string,string>();
      for(const pkg of ["rustc_codegen_cranelift","rustc_codegen_gcc"]){
        const path=pkg+"/example/track-caller-attribute.rs",file=join(root,path),target=index.target(file);
        const source=readFileSync(file,"utf8");
        const ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
        expect(ts).toContain("const $file = "+JSON.stringify(path)+";");
        expect(ts).toContain("return tracked(Location.caller($file, 17, 5));");
        expect(ts).toContain("let tracked$ = tracked(Location.caller($file, 26, 19));");
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        if(expected.has(file))expect(ts).toBe(expected.get(file)!);
        expected.set(file,ts);
        output.set(file,ts);
        await Bun.write(target,ts);
      }
      await index.writePaths(output);
      for(const file of output.keys())execute(dir,index.target(file),out);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("caller propagation follows private wrappers, shadows and Unicode scalar columns",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-call-sites-"));
  try{
    const root=join(dir,"source"),out=join(dir,"out"),file=join(root,"fields.rs");
    const source=`use core::panic::Location as Here;
#[track_caller]
fn caller(_n:u32) -> &'static Here<'static> { Here::caller() }
#[track_caller]
fn chained(n:u32) -> &'static Here<'static> {
    let caller = caller(n);
    caller
}
fn untracked() -> &'static Here<'static> {
    chained(7)
}
fn main() {
    let position = /* 🐈 農場 */ chained(9);
    assert_eq!(position.file(), file!());
    assert_eq!(position.file(), "fields.rs");
    assert_eq!(position.line(), 13);
    assert_eq!(position.column(), 31);
    let other = untracked();
    assert_eq!(other.column(), 5);
    assert_eq!(other.line(), 10);
    let number = line!();
\tlet column = /* Á😀 */ column!();
    assert_eq!(number, 21u32);
    assert_eq!(column, 25);
}`.replaceAll("\n","\r\n");
    await Bun.write(file,source);
    const cfg=hostCfg(),index=moduleIndex(root,out,cfg,new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:["fields.rs"]});
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const run=(text:string)=>{
      const offsets:number[]=[],row=rustTokens(text,"docs",offsets);
      return hostModule(row,resolver.recordIndex!,cfg,true,{text,offsets});
    };
    const ts=translate(source,target,resolver);
    expect(run(source)).toBe(ts);
    // Relocation changes both the source tree and the destination. file!()
    // still names the original root-relative Rust source, even on Termux.
    const otherRoot=join(dir,"relocated","語言 🚸"),otherFile=join(otherRoot,"fields.rs");
    await Bun.write(otherFile,source);
    const other=moduleIndex(otherRoot,join(dir,"different-output"),cfg,new Map(),undefined,[],new Map(),
      new Map(),new Map(),{roots:["fields.rs"]});
    const otherTarget=other.target(otherFile);
    expect(translate(source,otherTarget,other.resolver(otherFile,otherTarget,()=>undefined,true))).toBe(ts);
    expect(ts).not.toContain(dir);
    for(const sourcePath of ["D:/workspace/fields.rs","D:\\workspace\\fields.rs","/data/data/example/fields.rs","../escaped.rs"]){
      const offsets:number[]=[],row=rustTokens(source,"docs",offsets);
      expect(hostModule(row,()=>({...resolver.recordIndex!(),sourcePath}),cfg,true,{text:source,offsets})).toBeUndefined();
    }
    expect(ts).toContain("Location as Here");
    expect(ts).toContain("return $caller;");
    expect(ts).toContain("let caller$ = caller(n, $caller);");
    expect(ts).toContain("chained(9, Here.caller($file, 13, 31))");
    for(const [a,b] of [
      ["core::panic","core::option"],["#[track_caller]","#[track_caller] #[track_caller]"],
      ["Here::caller()","Here::caller(32)"],["caller(n)","caller()"],["chained(9)","chained(true)"],
      ["position.file()","position.file(0)"],["position.column()","position.offset()"],
      ["line!()","line!(123)"],["column!()","unknown!()"],["file!()","42"],
    ])expect(run(source.replace(a,b)),b).toBeUndefined();
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    execute(dir,target,out);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
