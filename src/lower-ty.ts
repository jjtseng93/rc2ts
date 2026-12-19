import {methods} from "./projection";

// Select simple type paths, inferred types and transparent parentheses. The
// full LoweringContext is composed across modules so lower_qpath lives on
// the path extension of the lib.rs class.
export function lowerTypes(impl:string[],source:string[],out:string[]){
  const method=methods(impl,source,out);
  method("lower_res","(res: Res<NodeId>): Res<HirId>",[
    "let res:Result<Res,()>=res.apply_id(|id|{let owner=self.curr_owner.owner_id();let local_id=self.curr_owner.ident_and_label_to_local_id.get(&id).copied().ok_or(())?;Ok(HirId{owner,local_id})});",
    "res.unwrap_or(Res::Err)"],`
if (!(res instanceof Binding)) return res;
let owner = self.curr_owner.owner_id();
let local_id = self.curr_owner.ident_and_label_to_local_id.get(res.id);
return local_id ? Res.Local({ owner, local_id }) : Res.Err;`);
  method("lower_ty_alloc","(this: PathContext<hir>, t: Ty, itctx: ImplTraitContext): $hir<hir.Ty<hir>>",[
    "self.arena.alloc(self.lower_ty(t,itctx))"],"return self.arena.alloc(self.lower_ty(t, itctx));");
  method("lower_path_ty","(this: PathContext<hir>, t: Ty, qself: Option<QSelf>, path: Path, param_mode: ParamMode, itctx: ImplTraitContext): hir.Ty<hir>",[
    "let id=self.lower_node_id(t.id);let qpath=self.lower_qpath(t.id,qself,path,param_mode,AllowReturnTypeNotation::Yes,itctx,None,); self.ty_path(id,t.span,qpath)"],`
let id = self.lower_node_id(t.id);
let qpath = self.lower_qpath(t.id, qself, path, param_mode, AllowReturnTypeNotation.Yes, itctx, None);
return self.ty_path(id, t.span, qpath);`);
  method("lower_ty","(this: PathContext<hir>, t: Ty, itctx: ImplTraitContext): hir.Ty<hir>",[
    "let kind=match &t.kind{TyKind::Infer=>hir::TyKind::Infer(()),",
    "TyKind::Paren(ty)=>{return self.lower_ty(ty,itctx);} TyKind::Path(qself,path)=>{return self.lower_path_ty(t,qself,path,ParamMode::Explicit,itctx);}",
    "};hir::Ty{kind,span:self.lower_span(t.span),hir_id:self.lower_node_id(t.id)}"],`
let kind;
if (!(t instanceof Ty)) throw TypeError();
switch (t.kind.tag) {
    case "Infer": kind = hir.TyKind.Infer(); break;
    case "Paren": return self.lower_ty(t.kind.parent, itctx);
    case "Path": return self.lower_path_ty(t, t.kind.first, t.kind.second, ParamMode.Explicit, itctx);
    default: throw SyntaxError("unsupported local type");
}
return { kind, span: self.lower_span(t.span), hir_id: self.lower_node_id(t.id) };`);
  method("ty_path","(hir_id: HirId, span: Span, qpath: hir.QPath<hir>): hir.Ty<hir>",[
    "let kind=match qpath {","_=>hir::TyKind::Path(qpath),};hir::Ty{hir_id,kind,span:self.lower_span(span)}"],`
let kind = hir.TyKind.Path(qpath);
return { hir_id, kind, span: self.lower_span(span) };`);
}
