import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,relative} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {flagSources} from "./bitflags-fixture";
import {passSources} from "./pass-sources";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),input=join(root,"compiler"),out=join(root,"output");
const title="rustc_codegen_ssa/src/traits/builder",file=join(input,title+".rs");
function output(path:string){
  try{return readFileSync(join(out,relative(input,path).replace(/\.rs$/,".ts")),"utf8");}catch{return;}
}
async function sources(dir:string){
  for(const [path,source] of Object.entries(flagSources))await Bun.write(join(dir,"inputs",path),source);
  const lib=join(dir,"sys");
  for(const name of ["core","std"]){
    const deps=name==="std"?'\n[dependencies]\ncore={path="../core"}':"";
    await Bun.write(join(lib,name,"Cargo.toml"),'[package]\nname="'+name+'"\nedition="2024"'+deps);
  }
  await Bun.write(join(lib,"core/src/lib.rs"),`
    pub mod cell { pub struct RefCell<T> { value: T } }
    pub mod iter {
      pub trait Iterator {}
      pub trait ExactSizeIterator: Iterator { fn len(&self) -> usize { 0 } }
    }
    pub mod ops {
      pub const trait Deref { type Target: ?Sized; fn deref(&self) -> &Self::Target; }
      mod range { pub struct Range<T> { pub start:T, pub end:T } } pub use range::Range;
    }
    pub mod marker { pub trait Sized {} pub trait Copy {} pub macro Copy($item:item) {} }
    pub mod fmt { pub trait Debug {} pub trait Display {} pub struct Formatter; pub type Result = (); }
    pub mod cmp { #[lang="Ordering"] #[repr(i8)] pub enum Ordering { Less = -1, Equal = 0, Greater = 1 } }`);
  await Bun.write(join(lib,"std/src/lib.rs"),`
    pub struct String {}
    pub use core::{cell, ops, fmt, iter, cmp};
    pub mod prelude { pub mod rust_2024 {
      pub use crate::{String,vec::Vec}; pub use core::marker::{Copy, Sized}; pub use crate::iter::ExactSizeIterator;
    } }
    pub mod string { pub use crate::String; } pub mod vec { pub struct Vec<T> {} }`);
  return {lib,deps:[...await passSources(dir),join(dir,"flags")],syn:await deriveRegistration(dir)};
}
test("typed context defaults bind concrete functions and scoped static methods",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-context-"));
  try{
    const rs=readFileSync(file,"utf8"),targets=sourceOptions(["--compiler-targets"]).targets;
    const {lib,deps,syn}=await sources(dir);
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(input,join(dir,arch),hostCfg(arch,"linux"),syn,lib,deps,undefined,undefined,undefined,targets);
      const target=index.target(file);
      const run=(text:string,load=output)=>translate(text,target,index.resolver(file,target,load,true));
      const ts=run(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('import { Ordering } from "@rc2ts/collections";');
      expect(ts).toContain("typetree_from_ty(this.tcx(), layout.ty)");
      expect(ts).toContain("tt$.clone()");
      expect(ts).toContain("TypeTree.new()");
      expect(ts).toContain("const alloca$ = alloca<");
      expect(ts).toContain("temp.val.store(this, with_type(right, layout))");
      expect(run(rs.replaceAll(/\btt\b/g,"payload").replaceAll(/\btemp\b/g,"scratch")))
        .toContain("payload$.clone()");
      for(const [before,after] of [
        ["typetree_from_ty(self.tcx(), layout.ty)","typetree_from_ty(layout.ty, self.tcx())"],
        ["Some(fnc_tree)","Some(tt)"],
        ["TypeTree::new()","FncTree::new()"],
        ["OperandValue::Ref(..)","OperandValue::Missing(..)"],
        ["PlaceRef::alloca(self, layout)","PlaceRef::alloca_scalable(self, layout)"],
        ["PlaceRef::alloca(self, layout)","PlaceRef::alloca(self, left)"],
        ["temp.val.store(self, right.with_type(layout))","temp.val.store(self, right)"],
        ["let mut temp = self.load_operand","let temp = self.load_operand"]
      ]){
        expect(rs).toContain(before);
        expect(()=>run(rs.replace(before,after)),after).toThrow();
      }
      for(const [before,after] of [
        ["export function typetree_from_ty","function typetree_from_ty"],
        ["ty:Ty<$tcx>):TypeTree","ty:TyCtxt<$tcx>):TypeTree"],
        ["ret: TypeTree,","ret: Other,"],
        ["extends fmt.TypeTree","extends fmt.Type"],
        ["add_indirection()","other()"],
        ["static new()","new()"]
      ]){
        expect(()=>run(rs,p=>output(p)?.replace(before,after)),before).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);


const mixed=()=>`
import {Type} from ${JSON.stringify(join(out,"rustc_ast/src/expand/typetree"))};
import {Base} from ${JSON.stringify(join(out,title))};
import {OptLevel} from "enum:rustc_session::config::OptLevel";
const calls=[];
let scalable=false,byRef=false;
const layout={
 size:{bytes(){return 8}},
 align:4,
 ty:{is_scalable_vector(){return scalable}},
 is_sized(){return true}, is_zst(){return false}, is_unsized(){return false}, is_uninhabited(){return false},
 deref(){return this.ty},
 peel_transparent_wrappers_from_non_1zst(cx){if(cx!==backend)throw Error("context");return this;}
};
class Value {
 constructor(slot){this.slot=slot;this.tag=byRef?"Ref":"Immediate";}
 store(bx,dst){if(bx!==backend||dst.layout!==layout)throw Error("invalid store");calls.push(this.slot+"->"+dst.val.llval);}
}
class Backend extends Base {
 deref(){return this;}
 sess(){return {early_sess:{opts:{optimize:OptLevel.More}}}}
 tcx(){return {sess:{opts:{unstable_opts:{autodiff:{contains(){return false;}}}}}};}
 const_usize(n){return n;}
 type_i64(){return 64;}
 vscale(n){if(n!==64)throw Error("type");return 3;}
 mul(x,y){return x*y;}
 memcpy(dst,da,src,sa,size,flags,tree){
   const a=tree.args[0].v[0],b=tree.args[1].v[0];
   if(!(a instanceof Type)||!(b instanceof Type))throw Error("not trees");
   if(tree.args.length!==2||tree.args[0]===tree.args[1]||tree.ret.v.length!==0||
       tree.args[0].v.length!==1||a.child===b.child||
       da!==4||sa!==4||flags!==0)throw Error("invalid metadata");
   calls.push("copy "+src+"->"+dst+" "+size);
 }
 load_operand(p){
   if(p.layout!==layout||p.val.llextra!==null)throw Error("invalid operand");
   return {val:new Value(p.val.llval)};
 }
 alloca(size,align){if(size!==layout.size||align!==4)throw Error("allocation");return 71;}
 alloca_with_ty(ty){if(ty!==layout)throw Error("typed allocation");return 81;}
}
const backend=new Backend(),left={llval:3,llextra:null,align:4},right={llval:4,llextra:null,align:4};
backend.typed_place_swap(left,right,layout);
byRef=true;
backend.typed_place_swap(left,right,layout);
scalable=true;
backend.typed_place_swap(left,right,layout);
console.log(JSON.stringify(calls));

`;

test("typed swaps preserve reference storage, vector scaling and independent metadata in JIT and native code",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-typed-swap-"));
  try{
    const cfg=join(out,"tsconfig.json"),entry=join(dir,"caller.js");
    await Bun.write(entry,mixed());
    for(const target of [join(out,title+".ts"),join(out,"rustc_codegen_ssa/src/mir/place.PlaceRef.alloca.ts")]){
      const result=auditProbe(dir,target,cfg);
      expect(result.causes,result.log).toBe(0);
    }
    const native=buildProbe(dir,entry,cfg);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override="+cfg,entry],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(JSON.parse(run.stdout.toString())).toEqual([
        "copy 4->3 8","3->4","copy 3->71 8","copy 4->3 8","71->4","copy 3->81 24","copy 4->3 24","81->4"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
