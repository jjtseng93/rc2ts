import {item} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {functions,methods,projection,select,upstream,writeFragments} from "./projection";

export async function thirPatternFragment(input?:string){
  const file="rustc_mir_build/src/thir/pattern/mod",t=await upstream(file,input);
  const ctx=item(t,"struct","PatCtxt"),impl=item(t,"impl","PatCtxt");
  const source=macroUses(t,["LocalVarId","Pat","PatKind","Ascription","CanonicalUserTypeAnnotation","TyCtxt","ThirBuildCx"]);
  source.push([...ctx.head,"{",...select(ctx.body,"upper:&'ptcx mut ThirBuildCx<'tcx>,tcx:TyCtxt<'tcx>,","typeck_results:&'tcx ty::TypeckResults<'tcx>,"),"}"].join(" "));
  const out=['import { hir, LocalVarId, Pat, PatKind, PatBinding, PatExtra, TypeckResults, TyCtxt, Base as ThirBuildCx, ty, Span, Option, Box, None, BindingPat, CanonicalUserTypeAnnotation } from "../../../../../src/thir-cx";',""];
  out.push("export class PatCtxt<tcx> {",
    "    constructor(readonly upper: ThirBuildCx<tcx>, readonly tcx: TyCtxt<tcx>, readonly typeck_results: TypeckResults) {}","");
  const factory:string[]=[];
  functions(t,source,factory)("pat_from_hir","<tcx>(upper: ThirBuildCx<tcx>, tcx: TyCtxt<tcx>, typeck_results: TypeckResults, pat: hir.Pat<tcx>, let_stmt_type: Option<hir.Ty<tcx>>): Box<Pat<tcx>>",[
    "let mut pcx=PatCtxt{upper,tcx,","typeck_results,","};let mut thir_pat=pcx.lower_pattern(pat);",
    "if let Some(let_stmt_type)=let_stmt_type&&let Some(&user_ty)=typeck_results.user_provided_types().get(let_stmt_type.hir_id){",
    "let annotation=CanonicalUserTypeAnnotation{user_ty:Box::new(user_ty),span:let_stmt_type.span,inferred_ty:typeck_results.node_type(let_stmt_type.hir_id),};",
    "thir_pat.extra.get_or_insert_default().ascriptions.push(Ascription{annotation,variance:ty::Covariant});}","thir_pat"],`
let pcx = new PatCtxt(upper, tcx, typeck_results);
let thir_pat = pcx.lower_pattern(pat);
if (let_stmt_type) {
    let user_ty = typeck_results.user_provided_types().get(let_stmt_type.hir_id);
    if (user_ty !== undefined) {
        let annotation: CanonicalUserTypeAnnotation<tcx> = {
            user_ty,
            span: let_stmt_type.span,
            inferred_ty: typeck_results.node_type(let_stmt_type.hir_id),
        };
        thir_pat.extra ??= PatExtra.default();
        thir_pat.extra.ascriptions.push({ annotation, variance: ty.Covariant });
    }
}
return thir_pat;`,true);
  source.push(impl.head.join(" ")+" {");
  out.push(...factory.map(v=>v?"    "+v.replace(/^export function /,"static "):v));
  const method=methods(impl.body,source,out);
  method("lower_pattern","(pat: hir.Pat<tcx>): Box<Pat<tcx>>",[
    "let unadjusted_pat=match pat.kind{","_=>self.lower_pattern_unadjusted(pat),};"],`
let unadjusted_pat = self.lower_pattern_unadjusted(pat);
return unadjusted_pat;`);
  method("lower_pattern_unadjusted","(pat: hir.Pat<tcx>): Box<Pat<tcx>>",[
    "let ty=self.typeck_results.node_type(pat.hir_id);let span=pat.span;let kind=match pat.kind{hir::PatKind::Missing=>PatKind::Missing,hir::PatKind::Wild=>PatKind::Wild,",
    "hir::PatKind::Binding(explicit_ba,id,ident,sub)=>{let mut thir_pat_span=span;if let Some(ident_span)=ident.span.find_ancestor_inside(span){thir_pat_span=span.with_hi(ident_span.hi());}",
    "let mode=*self.typeck_results.pat_binding_modes().get(pat.hir_id).expect(\"missing binding mode\");",
    "let var_ty=ty;let mut thir_pat_ty=ty;",
    "let kind=PatKind::Binding{mode,name:ident.name,var:LocalVarId(id),ty:var_ty,subpattern:self.lower_opt_pattern(sub),is_primary:id==pat.hir_id,is_shorthand:false,};return Box::new(Pat{ty:thir_pat_ty,span:thir_pat_span,kind,extra:None});}",
    "};Box::new(Pat{span,ty,kind,extra:None})"],`
let ty = self.typeck_results.node_type(pat.hir_id);
let span = pat.span;
let kind: PatKind<tcx>;
if (pat.kind instanceof BindingPat) {
    let { binding_id: id, ident, sub } = pat.kind;
    let thir_pat_span = span;
    let ident_span = ident.span;
    if (Span.contains(span, ident_span)) {
        thir_pat_span = Span.with_hi(span, ident_span.hi);
    }
    let mode = self.typeck_results.pat_binding_modes().get(pat.hir_id);
    if (mode === undefined) throw Error("missing binding mode");
    let var_ty = ty;
    let thir_pat_ty = ty;
    kind = new PatBinding({
        mode, name: ident.name, var: LocalVarId(id), ty: var_ty,
        subpattern: self.lower_opt_pattern(sub),
        is_primary: id === pat.hir_id,
        is_shorthand: false,
    });
    return { ty: thir_pat_ty, span: thir_pat_span, kind, extra: None };
}
kind = pat.kind;
return { span, ty, kind, extra: None };`);
  method("lower_opt_pattern","(pat: Option<hir.Pat<tcx>>): Option<Box<Pat<tcx>>>",["pat.map(|p|self.lower_pattern(p))"],`
return pat && self.lower_pattern(pat);`);
  source.push("}");out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await thirPatternFragment()]);
