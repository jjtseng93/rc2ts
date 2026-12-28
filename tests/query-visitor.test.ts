import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {visitorQuery} from "../src/query-visitor";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {onSpanTransition,onTrace} from "../src/flow";
import {determine_parameters_to_be_inferred,type VarianceTerm} from "../output/rustc_hir_analysis/src/variance/terms";
import {add_constraints_from_crate} from "../output/rustc_hir_analysis/src/variance/constraints";
import {solve_constraints} from "../output/rustc_hir_analysis/src/variance/solve";
import type {TyCtxt,Ty,Region,Const,DefId,GenericArgs} from "../output/rustc_hir_analysis/src/variance/@constraints";
import {Variance as V} from "../output/rustc_type_ir/src/lib.Variance";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const query="rustc_hir_analysis/src/variance/constraints",terms="rustc_hir_analysis/src/variance/terms";
function ty(value:ReturnType<Ty["kind"]>):Ty{return {kind:()=>value,display:()=>"例🙂"+value.tag};}
const param=(index:number)=>ty({tag:"Param",Param:{index}});
const bool=ty({tag:"Bool"});
function region(index:number):Region{return {kind:()=>({tag:"ReEarlyParam",ReEarlyParam:{index}}),debug:()=>"'a"};}
const local={local_def_index:9,to_def_id(){return {index:9,krate:0};}};
function id(index:number,remote=false):DefId{
  return {index,krate:remote?1:0,as_local(){return remote?null:local;}};
}
function adt(did:DefId,args:GenericArgs):Ty{
  return ty({tag:"Adt",Adt:{did:()=>did,all_fields:()=>[{did:id(11)}]},Adt1:args});
}
function types(...types:Ty[]):GenericArgs{return types.map(Type=>({kind:()=>({tag:"Type",Type})}));}
const arena={alloc(x:VarianceTerm){return x;},alloc_slice(values:readonly V[]){return [...values];}};
const rootTy=adt(id(9),[]);
function collect(field:Ty,count:number,remote:V[]=[],top=rootTy){
  const own_params=Array.from({length:count},(_,index)=>({index,kind:"Type" as const}));
  const context:TyCtxt={
    arena,
    lang_items:()=>({phantom_data:()=>null,unsafe_cell_type:()=>null,covariant_unsafe_cell_type:()=>null}),
    hir_crate_items:()=>({definitions:()=>[local]}),
    def_kind:()=>"Struct",
    adt_def:()=>({variants:()=>[]}),
    generics_of:()=>({count:()=>count,is_empty:()=>count===0,parent:null,own_params}),
    type_of:d=>({instantiate_identity:()=>({skip_norm_wip:()=>"index" in d?field:top})}),
    def_path_str:()=>"例🙂",
    def_span:()=>({lo:71}),
    fn_sig(){throw Error("unexpected function");},
    variances_of:d=>{if(!d.krate)throw Error("local query");return remote;},
    expand_free_alias_tys:()=>param(0),
  };
  const state=determine_parameters_to_be_inferred(context,arena);
  const built=add_constraints_from_crate(state);
  return {constraints:built.constraints,result:solve_constraints(built).variances.get(local.to_def_id())};
}
test("nested nominal types use local terms, remote variances and checked slices",()=>{
  expect(collect(bool,0)).toEqual({constraints:[],result:null});
  const remote=adt(id(8,true),types(param(1),param(0)));
  expect(collect(remote,2,[V.Contravariant,V.Covariant]).result).toEqual([V.Covariant,V.Contravariant]);
  expect(()=>collect(remote,2,[V.Bivariant])).toThrow("bounds");
  const nested=adt(id(9),types(param(1),param(0)));
  const tuple=ty({tag:"Tuple",Tuple:[nested,ty({tag:"Slice",Slice:param(0)})]});
  const {result,constraints}=collect(tuple,2);
  expect(result).toEqual([V.Covariant,V.Covariant]);
  expect(constraints.map(c=>c.inferred)).toEqual([1,0,0]);
  expect(constraints[0].variance).toEqual({TransformTerm:[{ConstantTerm:V.Covariant},{InferredTerm:0}]});
});

test("alias, range, existential and function-pointer payloads retain operand order",()=>{
  const c:Const={kind:()=>({tag:"Alias",Alias:null,Alias1:{args:types(param(1))}})};
  const val:Const={kind:()=>({tag:"Value",Value:null})};
  const range=ty({tag:"Pat",Pat:param(2),Pat1:{tag:"Or",Or:[{tag:"NotNull"},{tag:"Range",start:c,end:val}]}});
  const free=ty({tag:"Alias",Alias:null,Alias1:{kind:"Free",args:[]}});
  const opaque=ty({tag:"Alias",Alias:null,Alias1:{kind:"Opaque",args:types(param(3))}});
  const arr=ty({tag:"Array",Array:range,Array1:val});
  const field=ty({tag:"Tuple",Tuple:[free,arr,opaque]});
  const got=collect(field,4);
  expect(got.constraints.map(c=>c.inferred)).toEqual([0,1,2,3]);
  expect(got.result).toEqual([V.Covariant,V.Invariant,V.Covariant,V.Invariant]);
  const dyn=ty({tag:"Dynamic",Dynamic1:region(0),Dynamic:{
    principal:()=>({skip_binder:()=>({args:types(param(1))})}),
    projection_bounds:()=>[{skip_binder:()=>({term:{kind:()=>({tag:"Ty",Ty:param(2)})}})}]
  }});
  expect(collect(dyn,3).result).toEqual([V.Covariant,V.Invariant,V.Invariant]);
  const ptr=ty({tag:"FnPtr",FnPtr1:{fn_sig_kind:null},FnPtr:{
    with:()=>({skip_binder:()=>({inputs:()=>[param(1)],output:()=>param(0)})})
  }});
  expect(collect(ptr,2).result).toEqual([V.Covariant,V.Contravariant]);
});

test("a failed recursive visit closes all spans and reports the original input",()=>{
  const phases:string[]=[],values:unknown[]=[];
  const stop=onSpanTransition((_,phase)=>phases.push(phase)),off=onTrace(e=>values.push(e.value));
  try{
    const bad=ty({tag:"Infer",Infer:0});
    expect(()=>collect(ty({tag:"RawPtr",RawPtr:bad,RawPtr1:"Not"}),1)).toThrow("例🙂Infer");
    expect(phases).toEqual(["enter","enter","exit","exit"]);
    expect(values).toContain("例🙂");
    expect(()=>collect(bool,1,[],bool)).toThrow("byte 71");
    expect(()=>collect(ty({tag:"View",View:({did:()=>id(9),all_fields:()=>[]}),View1:[],View2:bool}),1)).toThrow("not implemented");
  }finally{stop();off();}
});

test("full variance pipeline runs with and without live trace callbacks",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-visitor-"));
  try{
    const entry=join(output,query+".ts");
    expect(similarity(readFileSync(join(compiler,query+".rs"),"utf8"),readFileSync(entry,"utf8"))).toBeGreaterThanOrEqual(.6);
    expect(auditProbe(dir,entry).causes).toBe(0);
    for(const path of ["query-visitor-aot.ts","query-visitor-trace-aot.ts"]){
      const caller=join(import.meta.dir,path),native=buildProbe(dir,caller);
      expect(native.causes,native.log).toBe(0);
      for(const cmd of [[process.execPath,caller],[native.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:root});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("the visitor follows real declarations, renamed methods and exhaustive arm bindings",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-walk-"));
  try{
    const deps=await passSources(dir);
    await Bun.write(join(deps[0],"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const {targets}=sourceOptions(["--compiler-targets"]);
    const file=join(compiler,query+".rs"),source=readFileSync(file,"utf8");
    const provider=readFileSync(join(output,terms+".ts"),"utf8");
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const index=moduleIndex(compiler,out,hostCfg(arch),undefined,"../rust/library",deps,undefined,undefined,undefined,targets);
      const render=(rs:string,ts=provider)=>{
        const r=index.resolver(file,index.target(file),p=>p===join(compiler,terms+".rs")?ts:undefined,true);
        const code=visitorQuery(rustTokens(rs,true),r.recordIndex);
        if(!code)throw SyntaxError("unsupported");
        return code;
      };
      expect(similarity(source,render(source))).toBeGreaterThanOrEqual(.6);
      expect(render(source.replaceAll("add_constraints_from_ty","visit_type"))).toContain("visit_type(self, current,");
      expect(()=>render(source,provider.replace("TermsContext","Other"))).toThrow();
      for(const [from,to] of [["ty::ReErased","ty::ReStatic"],["ty::Array(typ, len)","ty::Array(typ)"],
        ["ty::Foreign(..)","ty::Unknown(..)"],["ty::Opaque { .. }","ty::Projection { .. }"],
        ["current.inferred_start.0 +","current.inferred_start.0 -"],[".as_local()",".as_other()"],
        ["instrument(level = \"debug\"","instrument(level = \"info\""],[".iter().enumerate()",".iter().rev()"],
        ["tcx.def_path_str(","tcx.fake("],["v1, v2)),","v2, v1)),"]]){
        expect(source).toContain(from);
        expect(()=>render(source.replace(from,to))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
