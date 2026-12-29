import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {onTrace} from "../src/flow";
import {FunctionCx,Locals} from "../output/rustc_codegen_ssa/src/mir/locals";
import {Local,LocalRef,type OperandRef} from "../output/rustc_codegen_ssa/src/mir/locals.api";
import {with_no_trimmed_paths} from "../output/rustc_middle/src/ty/print/mod.flags";
import {with_no_trimmed_paths as printing} from "../output/rustc_middle/src/ty/print/pretty.thread_flags";
import {newtype_index,RowSlots} from "../src/collections";

const root=join(import.meta.dir,".."),src=join(root,"compiler");
const base="rustc_codegen_ssa/src/mir/locals",file=join(src,base+".rs");
test("checked MIR indices and independently cloned double-ended cursors",()=>{
  const key=newtype_index<number>(3);
  const x={name:"一"},y={name:"二"},z={name:"三"};
  const data=new RowSlots(key,[x,y,z]);
  const i=data.indices();
  expect(i.len()).toBe(3);
  expect(i.next_back()).toBe(2);
  const j=i.clone();
  expect(i.next()).toBe(0);
  expect([...j]).toEqual([0,1]);
  expect(i.next_back()).toBe(1);
  expect(i.next_back()).toBeNull();
  expect(i.next()).toBeNull();
  expect([...data.iter_enumerated()]).toEqual([[0,x],[1,y],[2,z]]);
  for(const n of [-1,.5,3,4,NaN,Infinity]){
    expect(()=>data.at(n)).toThrow(RangeError);
    expect(()=>data.set(n,x)).toThrow(RangeError);
  }
  expect(data.at(2)).toBe(z);
  const full=new RowSlots(key,[x,y,z,x]);
  expect(full.at(3)).toBe(x);
  expect(()=>full.indices()).toThrow(RangeError);
  expect(()=>[...full.iter_enumerated()]).toThrow(RangeError);
});
test("pending slots transition once and printing scopes unwind on subscriber errors",()=>{
  type Op=OperandRef<string,number>;
  const x={} as Op["layout"]["ty"],y={} as Op["layout"]["ty"];
  function make(ty:Op["layout"]["ty"]):Op{return {layout:{ty},val:{} as Op["val"],move_annotation:null};}
  const locals=Locals.empty<string,number>();
  const cx=new FunctionCx<string,string,{Value:number}>(locals,{local_decls:()=>({ty:x})},t=>t);
  cx.initialize_locals([{tag:LocalRef.PendingOperand,place:null,op:null}]);
  const i=Local.new(0);
  expect(()=>cx.initialize_locals([])).toThrow("assertion failed");
  expect(()=>locals.index(Local.new(1))).toThrow(RangeError);
  const op=make(y);
  const stop=onTrace(event=>{
    if(event.pattern!=="op.layout.ty")return;
    expect(event.value).toBe(y);
    expect(printing.get()).toBe(true);
    throw Error("中斷🦀");
  });
  try{
    expect(()=>with_no_trimmed_paths(()=>{
      expect(()=>cx.define_local(i,op)).toThrow("中斷🦀");
      expect(printing.get()).toBe(true);
      throw Error("outer");
    },null,null)).toThrow("outer");
  }finally{stop();}
  expect(printing.get()).toBe(false);
  expect(op.layout.ty).toBe(y);
  expect(locals.index(i).tag).toBe(LocalRef.PendingOperand);
  cx.define_local(i,op);
  expect(op.layout.ty).toBe(x);
  expect(locals.index(i).tag).toBe(LocalRef.Operand);
  expect(()=>cx.define_local(i,make(x))).toThrow("expected pending operand");
});
test("MIR local declarations resolve through both target indices and the original macros",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-locals-"));
  try{
    const dependencies=await passSources(dir);
    const macros=join(dependencies[0],"src/macros.rs");
    await Bun.write(macros,readFileSync(macros,"utf8")+`
#[macro_export] macro_rules! debug {
  ($($arg:tt)*)=>{$crate::event!(target:module_path!(),$crate::Level::DEBUG,$($arg)*)};
}
#[macro_export] macro_rules! warn {
  ($($arg:tt)*)=>{$crate::event!(target:module_path!(),$crate::Level::WARN,$($arg)*)};
}`);
    const rs=readFileSync(file,"utf8");
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(src,join(dir,arch),hostCfg(arch,"linux"),undefined,join(root,"../rust/library"),
        dependencies,undefined,undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
      const out=index.target(file);
      const translateText=(text:string)=>translate(text,out,index.resolver(file,out,()=>undefined,true));
      const ts=translateText(rs);
      expect(readFileSync(join(root,"output",base+".ts"),"utf8")).toEndWith(ts);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      for(const line of rs.split("\n").map(l=>l.trim()).filter(l=>l.startsWith("//")))expect(ts).toContain(line);
      const changed=translateText(rs.replaceAll("local_ty","slot_ty")
        .replace("expected pending operand","需要等候的值🦀").replace("fn indices","fn keys"));
      expect(changed).toContain("let slot_ty = self.monomorphize");
      expect(changed).toContain('debug,"slot_ty",slot_ty');
      expect(changed).toContain("public keys()");
      expect(changed).toContain('bug("需要等候的值🦀")');
      for(const bad of [
        rs.replace("!IndexMut","IndexMut"),rs.replace("!= op.layout.ty","== op.layout.ty"),
        rs.replace("self.values[index]","self.values[0]"),
        rs.replace("LocalRef::Operand(op),","LocalRef::PendingOperand,"),
        rs.replace("self.locals.values.is_empty()","true"),
        rs.replace("mut op: OperandRef","op: OperandRef")
      ]){
        expect(bad).not.toBe(rs);
        expect(()=>translateText(bad)).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("all four slot kinds, dynamic type substitution and scoped trace events in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-locals-aot-"));
  try{
    for(const suffix of [".api.ts",".ts"])expect(auditProbe(dir,"output/"+base+suffix).causes).toBe(0);
    const {probe,causes}=buildProbe(dir,"tests/codegen-locals-aot.ts");
    expect(causes).toBe(0);
    for(const cmd of [[probe],[process.execPath,"tests/codegen-locals-aot.ts"]]){
      const p=Bun.spawnSync(cmd);
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      const report=JSON.parse(p.stdout.toString());
      expect(report.events).toEqual([
        expect.stringContaining("warn Unexpected initial operand type:\nexpected {expected_ty:?}"),
        "debug updating type of operand due to subtyping","debug op.layout.ty","debug local_ty"
      ]);
      expect(report).toEqual({
        before:null,ends:[0,5],keys:[1,2,3,4],clone:[4,1,2,3,null],exhausted:null,
        calls:[true,false,true,false],events:report.events,guards:[false,false,true,true],
        identity:[true,true,true,true],after:false,tags:[0,1,2,2,2,2],stored:true,retained:true
      });
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
