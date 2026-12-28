import {expect,test} from "bun:test";
import {appendFileSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {sourceOptions} from "../src/source-options";
import {impl} from "../output/rustc_type_ir/src/walk";
import {Interner,GenericArg,ty,Rows,MappedRows,FlatRows,SmallVec} from "../output/rustc_type_ir/src/walk.api";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_type_ir/src/walk";
test("all grouped kind arms resolve and every push is validated before emission",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-stack-"));
  try{
    const deps=await passSources(dir),vec=join(dir,"smallvec-1.16.6");
    appendFileSync(join(deps[0],"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    await Bun.write(join(vec,"Cargo.toml"),'[package]\nname="smallvec"\nversion="1.16.6"\nedition="2021"\n');
    await Bun.write(join(vec,"src/lib.rs"),"pub struct SmallVec<A>(A); #[macro_export] macro_rules! smallvec { ($t:expr) => { SmallVec([$t]) }; }");
    const {targets}=sourceOptions(["--compiler-targets"]);
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[...deps,vec],undefined,undefined,undefined,targets);
    const file=join(root,rel+".rs"),dest=index.target(file),rs=readFileSync(file,"utf8");
    const run=(s:string)=>translate(s,dest,index.resolver(file,dest,()=>undefined,true));
    const ts=run(rs);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(rs.replaceAll("push_inner","add_children"))).toContain("add_children<I>(self.stack,next)");
    expect(run(rs.replace("GenericArg; 8","GenericArg; 16"))).toContain('SmallVec<I["GenericArg"],16>');
    expect(run(rs.replace("ty::Bool\n            | ty::Char","ty::Char\n            | ty::Bool"))).toContain("case ty.Char:\n                case ty.Bool:");
    for(const [before,after] of [
      ["use crate::inherent::*","use crate::inherent::IntoKind"],["use tracing::debug","use other::debug"],
      ["self.visited.insert(next)","self.visited.contains(next)"],["pop()?","pop().unwrap()"],
      ["ty::Char","ty::Bool"],["ty::RawPtr(ty, _)","ty::RawPtr(_, ty)"],
      ["stack.push(end.into());","stack.push(start.into());"],
      ["stack.push(len.into());","stack.push(ty.into());"],["stack.extend(alias.args.iter().rev());","stack.extend(alias.args.iter());"],
      ["Some(p.term)","None"],["no_bound_vars().unwrap()","skip_binder()"],["ty::View(..) => unimplemented!()","ty::View(..) => {}"],
    ])expect(()=>run(rs.replace(before,after))).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("chain and flatten drain inner streams before advancing the outer stream",()=>{
  const order:number[]=[],stack=new SmallVec<number,8>();
  const mapped=new MappedRows([1,2,3]).iter().rev().map(i=>{order.push(i);return i});
  expect(order).toEqual([]);
  stack.extend(mapped);
  const flat=new FlatRows([4,5,6]).iter().rev().filter_map(i=>{
    order.push(i);
    return i===5?null:new Rows([i,i*10]).iter().rev().chain(i*100);
  }).flatten();
  expect(order).toEqual([3,2,1]);
  stack.extend(flat);
  expect(order).toEqual([3,2,1,6,5,4]);
  expect(stack.data).toEqual([3,2,1,60,6,600,40,4,400]);
});

test("upstream View remains an explicit failure, and skip before the first item does not extend the stack",()=>{
  const f=impl<Interner>();
  const root:GenericArg<Interner>={kind:()=>({tag:ty.GenericArgKind.Type,lt:null,ct:null,
    ty:{kind:()=>({tag:ty.View}),into:()=>root}})};
  const stack=f.new(root);
  f.skip_current_subtree(stack);
  expect(()=>f.next(stack)).toThrow("not implemented");
});

test("JIT and native preorder, identity, subtree skipping and dynamic predicate stack order",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-walk-aot-"));
  try{
    for(const path of [rel+".ts",rel+".api.ts"])expect(auditProbe(dir,"output/"+path).causes).toBe(0);
    const {causes,probe}=buildProbe(dir,"tests/type-walker-aot.ts");
    expect(causes).toBe(0);
    for(const entry of [[probe],[process.execPath,"tests/type-walker-aot.ts"]]){
      const run=Bun.spawnSync(entry);
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe("tuple,array,b,1,🦀,c\ntuple,array,🦀,c,b\ndyn,🦀,b,c,array,1,0,'a\npattern,c,0,1,🦀\nextra,Slice,b,Raw,🦀,Ref,'a,Alias,c,Closure,FnDef,FnPtr,Unsafe,Or,0,1,Expr,e,AliasC,x");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
