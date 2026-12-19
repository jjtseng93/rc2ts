import {item} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,projection,upstream,writeFragments} from "./projection";

export async function fallbackFragment(input?:string){
  const file="rustc_hir_typeck/src/fallback",t=await upstream(file,input),impl=item(t,"impl","FnCtxt");
  const source=macroUses(t,["Ty","DUMMY_SP","FnCtxt"]);
  source.push(impl.head.join(" ")+" {");
  const out=['import { Ty, DUMMY_SP, bool } from "../../../src/typeck";',
    'import { FnCtxt as Base } from "./expr.partial";',"",
    "export class FnCtxt<tcx = unknown> extends Base<tcx> {"];
  const method=methods(impl.body,source,out);
  method("type_inference_fallback","()",[
    "self.select_obligations_where_possible(|_|{});",
    "let fallback_occurred=self.fallback_types();if fallback_occurred{self.select_obligations_where_possible(|_|{});}"],`
self.select_obligations_where_possible();
let fallback_occurred = self.fallback_types();
if (fallback_occurred) {
    self.select_obligations_where_possible();
}`);
  // No trait obligations imply From<float> for f32 on this path. An explicit
  // f32 constraint will already have removed the variable from unresolved_float.
  method("fallback_types","(): bool",[
    "let(unresolved_ty,unresolved_int,unresolved_float)=self.unresolved_root_variables();if unresolved_ty.is_empty()&&unresolved_int.is_empty()&&unresolved_float.is_empty(){return false;}",
    "let mut fallback_occurred=!unresolved_int.is_empty()||!unresolved_float.is_empty();",
    "for vid in unresolved_int{self.demand_eqtype(DUMMY_SP,Ty::new_int_var(self.tcx,vid),self.tcx.types.i32);}",
    "for vid in unresolved_float{let fallback=","self.tcx.types.f64",";let span=self.float_var_origin(vid).span;self.demand_eqtype(span,Ty::new_float_var(self.tcx,vid),fallback);}fallback_occurred"],`
let {unresolved_ty, unresolved_int, unresolved_float} = self.unresolved_root_variables();
if (!unresolved_ty.length && !unresolved_int.length && !unresolved_float.length) {
    return false;
}
let fallback_occurred = !!unresolved_int.length || !!unresolved_float.length;
for (let vid of unresolved_int) {
    self.demand_eqtype(DUMMY_SP, Ty.new_int_var(self.tcx, vid), self.tcx.types.i32);
}
for (let vid of unresolved_float) {
    let fallback = self.tcx.types.f64;
    let span = self.float_var_origin(vid).span;
    self.demand_eqtype(span, Ty.new_float_var(self.tcx, vid), fallback);
}
return fallback_occurred;`);
  source.push("}");out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await fallbackFragment()]);
