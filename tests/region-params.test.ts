import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {captureDebug} from "../src/linked";
import {slice_iter} from "../src/collections";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";
import {NiceRegionError,find_param_with_region} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/util";
import {type TyCtxt,type Ty,type Region,BoundVarIndexKind,Kind} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/util.api";
import {fold_regions,RegionFolder} from "../output/rustc_type_ir/src/fold.region";
import {DebruijnIndex} from "../output/rustc_type_ir/src/lib.binder";
import {Ctx,key,Key,Term,first,early,other,span,bound} from "./region-params-aot";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_trait_selection/src/error_reporting/infer/nice_region_error/util",ir="rustc_type_ir/src/";
const read=(f:string)=>readFileSync(f,"utf8"),file=join(compiler,id+".rs"),source=read(file);
const emitted=(path:string)=>read(join(output,path+".ts")),code=emitted(id);

test("region replacement respects variadic slots, closure exclusions, identity and query order",()=>{
  const cx=new Ctx();
  const q=find_param_with_region(cx,key,first,other)!;
  expect(q.param).toBe(cx.params[1]);
  expect(q.param_ty_span).toBe(span);
  expect(q.is_first).toBeFalse();
  expect(q.kind).toEqual({tag:"Anon",index:0});
  const t=q.param_ty;
  expect(q.orig_param_ty).toBe(cx.sig.terms[1]);
  expect(cx.sig.terms[1].regions[0]).toBe(first);
  expect(t instanceof Term&&t.regions[0]).toBe(other);
  expect(t instanceof Term&&t.regions[1]).toBe(early);
  const named=NiceRegionError.find_param_with_region(cx,early,first)!;
  expect(named.kind).toEqual({tag:"Named",def_id:key});
  expect(NiceRegionError.find_param_with_region(cx,other,early)).toBeNull();
  cx.sig.terms[0]=new Term([first]);
  expect(NiceRegionError.find_param_with_region(cx,first,other)?.is_first).toBeTrue();
  cx.sig.variadic=false;
  expect(()=>NiceRegionError.find_param_with_region(cx,first,other)).toThrow();
  cx.closure=true;
  expect(NiceRegionError.find_param_with_region(cx,first,other)).toBeNull();
  cx.closure=false;
  const foreign=new Key();foreign.local=false;
  const late=Kind.Late({scope:foreign,kind:{tag:"ClosureEnv"}});
  expect(NiceRegionError.find_param_with_region(cx,{kind:()=>late},other)).toBeNull();
  if(false){
    // @ts-expect-error a region is not a type
    find_param_with_region(cx,key,cx.result,first);
    // @ts-expect-error two distinct index domains
    key.index=key.krate;
  }
});

test("async return types use the future output or fall back to the direct return binder",()=>{
  const cx=new Ctx(),check=()=>NiceRegionError.is_return_type_anon(cx,key,key,cx);
  expect(check()).toBe(span);expect(cx.visited).toBeTrue();
  cx.async=false;expect(check()).toBe(span);expect(cx.visited).toBeFalse();
  cx.async=true;cx.future=null;
  expect(check()).toBe(span);expect(cx.visited).toBeFalse();
  cx.collect_referenced_late_bound_regions=()=>[{tag:"ClosureEnv",def_id:null}];
  expect(check()).toBeNull();
  expect(NiceRegionError.is_self_anon(cx,true,key)).toBeTrue();
  expect(NiceRegionError.is_self_anon(cx,false,key)).toBeFalse();
});

test("folds skip locally bound and canonical regions and report by-value binder indices",()=>{
  const cx=new Ctx();
  const local=bound(BoundVarIndexKind.Bound,0),free=bound(BoundVarIndexKind.Bound,1),canonical=bound(BoundVarIndexKind.Canonical,0);
  const depths:DebruijnIndex[]=[],events:{pattern:string;args:unknown[]}[]=[];
  captureDebug(events);
  try{
    const out=fold_regions<TyCtxt,Ty>(cx,new Term([local,free,early,canonical],true),(r,d)=>{
      depths.push(d);return other;
    });
    expect(out instanceof Term&&out.regions).toEqual([local,other,other,canonical]);
    expect(depths.map(d=>d.as_u32())).toEqual([1,1]);
    depths[0].shift_in(2);
    expect(depths[1].as_u32()).toBe(1);
    expect(events.map(e=>e.pattern)).toEqual(["skipped bound region","folding free region","folding free region","skipped bound region"]);
  }finally{captureDebug();}
  const f=RegionFolder.new<TyCtxt,(r:Region,d:DebruijnIndex)=>Region>(cx,r=>r);
  expect(f.cx()).toBe(cx);
  expect(f.current_index.i).toBe(0);
  const d=DebruijnIndex.from_u32(3),to=DebruijnIndex.from_u32(2);
  expect(d.shifted_out_to_binder(to).i).toBe(1);
  expect(d.shifted_in(2).i).toBe(5);expect(d.i).toBe(3);
  d.shift_out(2);expect(d.i).toBe(1);
  expect(()=>d.shift_out(2)).toThrow();
  expect(()=>DebruijnIndex.from_u32(0xffff_ff01)).toThrow();
  expect(()=>DebruijnIndex.from_u32(0xffff_ff00).shift_in(1)).toThrow();
  let visits=0;
  const result=slice_iter([4,2,1]).rev().take(4).enumerate().find_map((i,n)=>{
    visits++;return n===2?i:null;
  });
  expect(result).toBe(1);expect(visits).toBe(2);
});

test("caller, fold and index projections meet raw and native gates",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-params-aot-"));
  try{
    const fold=read(join(compiler,ir+"fold.rs")),lib=read(join(compiler,ir+"lib.rs"));
    const start=fold.indexOf("pub fn fold_regions<"),end=fold.indexOf("\n}",fold.indexOf("TypeFolder<I> for RegionFolder",start))+2;
    const impl=lib.indexOf("impl DebruijnIndex {");
    expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
    expect(similarity(fold.slice(start,end),emitted(ir+"fold.region"))).toBeGreaterThanOrEqual(.6);
    expect(similarity(lib.slice(impl,lib.indexOf("\n}",impl)+2),emitted(ir+"lib.binder"))).toBeGreaterThanOrEqual(.6);
    for(const part of [id,id+".api",ir+"fold.region",ir+"fold.regions",ir+"lib.binder",ir+"lib.idx"])
      expect(auditProbe(work,join(output,part+".ts")).causes).toBe(0);
    const caller=join(import.meta.dir,"region-params-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    for(const argv of [[process.execPath,caller],[native.probe]]){
      const p=Bun.spawnSync(argv);
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString()).toBe("Anon\nNamed\nundefined\nundefined\ntrue\ntrue\n");
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);
test("parameter and binder captures reject changes in control flow",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-params-"));
  try{
    const dep=join(work,"tracing");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.44"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,join(work,arch),hostCfg(arch),await deriveRegistration(work),"../rust/library",[dep],
        undefined,undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
      const dest=db.target(file),resolver=db.resolver(file,dest,()=>undefined,true);
      const render=(s:string)=>translate(s,dest,resolver);
      expect(code).toEndWith(render(source));
      expect(render(source.replaceAll("found_anon_region","seen"))).toContain("seen=true");
      if(arch==="x64")continue;
      for(const [a,b] of [["r == anon_region","r != anon_region"],["is_first = index == 0","is_first = index == 1"],
        ["is_method()","is_trait()"],["liberate_late_bound_regions","liberate_other"],["find_map","map"],["hir_span","def_span"]]){
        expect(source.replace(a,b)).not.toBe(source);
        expect(()=>render(source.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);
