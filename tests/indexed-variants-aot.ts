import {CounterId,ExpressionId,START_BCB,BasicCoverageBlock,CoverageKind,Op,OpMethods,impl} from "../output/rustc_middle/src/mir/coverage";
import type {HirId,Formatter,fmt} from "../output/rustc_middle/src/mir/coverage.api";
import {impl as codegen} from "../output/rustc_codegen_ssa/src/mir/coverageinfo";
import type {BuilderMethods,FunctionCx} from "../output/rustc_codegen_ssa/src/mir/@coverageinfo";
import type {SourceScope} from "../output/rustc_middle/src/mir/mod.SourceScope.input";
import type {CoverageKind as Projected} from "../output/rustc_mir_transform/src/coverage/@from_mir";
import type {CoverageKind as Statement} from "../output/rustc_middle/src/mir/coverage.types";
import type {Op as NodeOp} from "../output/rustc_middle/src/mir/coverage.indexed";

class Sink implements Formatter {
  text="";
  write_str(s:string):fmt.Result{this.text+=s;return {ok:true,value:undefined};}
  debug_tuple(name:string){
    const sink=this;
    return {field(n:number){return {finish(){return sink.write_str(name+"("+n+")");}};}};
  }
}
const hir_id:HirId={
  owner:{def_id:{local_def_index:17}},local_id:{index(){return 1}},
  debug(f){return f.write_str("HirId(🦀.1)")}
};
const direct:CoverageKind={tag:"Point",Point:{point_kind:{tag:"BranchOutcome",BranchOutcome:{outcome:true}},hir_id}};
const indirect:CoverageKind={tag:"VirtualCounter",VirtualCounter:{bcb:BasicCoverageBlock.from_u16(9)}};
const point:Projected=direct,tagged:Statement=indirect,op:NodeOp=Op.Subtract;
const f=new Sink();
impl.Debug_forCovTerm({tag:"Zero"},f);
impl.Debug_forCovTerm({tag:"Counter",Counter:CounterId.from_u32(18)},f);
impl.Debug_forCovTerm({tag:"Expression",Expression:ExpressionId.from_usize(5)},f);
impl.Debug_forCoverageKind(direct,f);
impl.Debug_forCoverageKind(indirect,f);
console.log(f.text);
console.log(START_BCB,point.tag,tagged.tag,OpMethods.is_add(Op.Add),OpMethods.is_subtract(op));

type Builder=BuilderMethods<"a","tcx">;
type Context=FunctionCx<"a","tcx",Builder>;
const cx:Context={
  mir:{source_scopes:{} as Context["mir"]["source_scopes"]},
  instance:{} as Context["instance"],
  monomorphize(){throw Error("non-inlined scope");}
};
const scope:SourceScope={inlined_instance(){return null;}};
const builder:Builder={
  add_coverage(_,kind){
    console.log(CoverageKind.is_removed_after_analysis(kind));
  }
};
const api=codegen<"a","tcx",Builder>(cx);
api.codegen_coverage(builder,direct,scope);
api.codegen_coverage(builder,indirect,scope);
