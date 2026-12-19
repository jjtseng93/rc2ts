import {numericEnum} from "./unit-enum";
import {groups,item} from "./fragment";
import {methods,projection,select,upstream,writeFragments} from "./projection";
import {macroUses} from "./mbe-fragment";

export async function lateFragment(input?:string){
  const file="rustc_resolve/src/late",t=await upstream(file,input);
  const visitor=groups(t,"impl","Visitor").find(i=>i.head.includes("LateResolutionVisitor"))!;
  const impl=item(t,"impl","LateResolutionVisitor");
  const source=macroUses(t,["Visitor","Ident","Span","sym","Finalize","Segment","PrimTy","Res","PartialRes"]);
  source.push(select(t,"use rustc_ast::*;","use rustc_hir::def::Namespace::{self,*};").join(" "));
  const enums=["PatternSource","PatBoundCtx","RecordPartialRes"].map(name=>{
    const def=item(t,"enum",name);
    source.push(def.tokens.join(" "));
    return numericEnum(name,def.body,name).ts;
  });
  source.push(select(t,"type PatternBindings=SmallVec<[(PatBoundCtx,FxIndexMap<Ident,Res>);1]>;").join(" "));
  const meta=item(t,"struct","DiagMetadata");
  source.push(meta.head.join(" ")+" { "+select(meta.body,
    "current_let_binding:Option<(Span,Option<Span>,Option<Span>)>,current_pat:Option<&'ast Pat>,",
    "in_assignment:Option<&'ast Expr>,is_assign_rhs:bool,", "current_type_path:Option<&'ast Ty>,").join(" ")+" }");
  const structure=item(t,"struct","LateResolutionVisitor");
  source.push(structure.head.join(" ")+" { "+select(structure.body,
    "ribs:PerNS<Vec<Rib<'ra>>>,","last_block_rib:Option<Rib<'ra>>,","diag_metadata:Box<DiagMetadata<'ast>>,").join(" ")+" }");
  source.push(visitor.head.join(" ")+" {");
  const out=['import { Visitor, Definition, BindingMode, Expr, Local, Pat, Ty, PrimTy, PartialRes, Ident, Span, sym, Finalize, Res, Segment, Block, Path, QSelf, NodeId, Namespace, ValueNS, TypeNS, Option, None, PathSource, Bindings, Rib, Ribs } from "../../../src/late";',"",
    ...enums,"","type PatternBindings = [PatBoundCtx, Bindings][];","",
    "export class DiagMetadata {",
    "    current_let_binding: Option<readonly [Span, Option<Span>, Option<Span>]> = None;",
    "    current_pat: Option<Pat> = None;",
    "    in_assignment: Option<Span> = None;",
    "    is_assign_rhs = false;",
    "    current_type_path: Option<Span> = None;","}","",
    "export class LateResolutionVisitor extends Visitor {",
    "    readonly ribs = [new Ribs(), new Ribs()];",
    "    last_block_rib?: Rib;",
    "    readonly diag_metadata = new DiagMetadata();",""];
  const visit=methods(visitor.body,source,out);
  visit("visit_block","(block: Block)",["self.resolve_block(block);"],`
block.id = self.r.node_id(block.id);
self.resolve_block(block);`);
  visit("visit_expr","(expr: Expr)",["self.resolve_expr(expr,None);"],`
expr.id = self.r.expr_id(expr);
self.resolve_expr(expr, None);`);
  visit("visit_pat","(p: Pat)",[
    "let prev=self.diag_metadata.current_pat;self.diag_metadata.current_pat=Some(p);",
    "visit::walk_pat(self,p);","self.diag_metadata.current_pat=prev;"],`
let prev = self.diag_metadata.current_pat;
self.diag_metadata.current_pat = p;
if (p.kind.tag === "Ident" && p.kind.sub) self.visit_pat(p.kind.sub);
self.diag_metadata.current_pat = prev;`);
  visit("visit_local","(local: Local)",[item(visitor.body,"fn","visit_local").body.join(" ")],`
let local_spans = local.pat.kind.tag === "Wild" ? None : [
    local.pat.span,
    local.ty?.span ?? None,
    local.kind.tag === "Init" ? local.kind.init.span : None,
] as const;
let original = self.diag_metadata.current_let_binding;
self.diag_metadata.current_let_binding = local_spans;
self.resolve_local(local);
self.diag_metadata.current_let_binding = original;`);
  visit("visit_ty","(ty: Ty)",[
    "let prev_ty=self.diag_metadata.current_type_path;match &ty.kind {",
    "TyKind::Path(qself,path)=>{self.diag_metadata.current_type_path=Some(ty);",
    "let source=","PathSource::Type",";self.smart_resolve_path(ty.id,qself,path,source);",
    "visit::walk_ty(self,ty)","}","}","_=>visit::walk_ty(self,ty),}","self.diag_metadata.current_type_path=prev_ty;"],`
if (!(ty instanceof Ty)) throw TypeError();
ty.id = self.r.node_id(ty.id);
let prev_ty = self.diag_metadata.current_type_path;
if (ty.kind.tag === "Path") {
    self.diag_metadata.current_type_path = ty.span;
    let source = PathSource.Type;
    self.smart_resolve_path(ty.id, ty.kind.first, ty.kind.second, source);
}
self.walk_ty(ty);
self.diag_metadata.current_type_path = prev_ty;`);
  source.push("}",impl.head.join(" ")+" {");
  const method=methods(impl.body,source,out);
  method("maybe_resolve_ident_in_lexical_scope","(ident: Ident, ns: Namespace): Option<Res>",[
    "self.r.resolve_ident_in_lexical_scope(ident,ns,", "&self.ribs[ns],",")"],`
return self.r.resolve_ident_in_lexical_scope(ident, self.ribs_for(ns));`);
  method("resolve_ident_in_lexical_scope","(ident: Ident, ns: Namespace): Option<Res>",[
    "self.r.resolve_ident_in_lexical_scope(ident,ns,", "&self.ribs[ns],",")"],`
return self.r.resolve_ident_in_lexical_scope(ident, self.ribs_for(ns));`);
  method("resolve_local","(local: Local)",[
    "visit_opt!(self,visit_ty,&local.ty);if let Some((init,els))=local.kind.init_else_opt(){self.visit_expr(init);",
    "}self.resolve_pattern_top(&local.pat,PatternSource::Let);"],`
if (local.ty) self.visit_ty(local.ty);
if (local.kind.tag === "Init") self.visit_expr(local.kind.init);
self.resolve_pattern_top(local.pat, PatternSource.Let);`);
  method("resolve_pattern_top","(pat: Pat, pat_src: PatternSource)",[
    "let mut bindings=smallvec![(PatBoundCtx::Product,Default::default())];self.resolve_pattern(pat,pat_src,&mut bindings);self.apply_pattern_bindings(bindings);"],`
let bindings: PatternBindings = [[PatBoundCtx.Product, new Bindings()]];
self.resolve_pattern(pat, pat_src, bindings);
self.apply_pattern_bindings(bindings);`);
  method("apply_pattern_bindings","(bindings: PatternBindings)",[
    "let rib_bindings=self.innermost_rib_bindings(ValueNS);let Some((_,pat_bindings))=pat_bindings.pop() else {bug!(\"tried applying nonexistent bindings from pattern\");};",
    "rib_bindings.extend(pat_bindings);"],`
let rib_bindings = self.innermost_rib_bindings(ValueNS);
let pat_bindings = bindings.pop()?.[1];
if (!pat_bindings) throw Error("tried applying nonexistent bindings from pattern");
rib_bindings.extend(pat_bindings);`);
  method("resolve_pattern","(pat: Pat, pat_src: PatternSource, bindings: PatternBindings)",[
    "self.visit_pat(pat);self.resolve_pattern_inner(pat,pat_src,bindings);"],"self.visit_pat(pat);\nself.resolve_pattern_inner(pat, pat_src, bindings);");
  method("resolve_pattern_inner","(pat: Pat, pat_src: PatternSource, bindings: PatternBindings)",[
    "match pat.kind{PatKind::Ident(bmode,ident,ref sub)=>{",
    "let has_sub=sub.is_some();let res=self.try_resolve_as_non_binding(pat_src,bmode,ident,has_sub).unwrap_or_else(||self.fresh_binding(ident,pat.id,pat_src,bindings));self.r.record_partial_res(pat.id,PartialRes::new(res));self.r.record_pat_span(pat.id,pat.span);}","}"],`
if (pat.kind.tag === "Ident") {
    let {mode: bmode, ident, sub} = pat.kind;
    let has_sub = sub !== None;
    let res = self.try_resolve_as_non_binding(pat_src, bmode, ident, has_sub)
        ?? self.fresh_binding(ident, pat.id, pat_src, bindings);
    self.r.record_partial_res(pat.id, new PartialRes(res));
    self.r.record_pat_span(pat.id, pat.span);
}`);
  method("fresh_binding","(ident: Ident, pat_id: NodeId, pat_src: PatternSource, bindings: PatternBindings): Res",[
    "let already_bound_and=bindings.iter().any(|(ctx,map)| *ctx==PatBoundCtx::Product&&map.contains_key(&ident));if already_bound_and{",
    "self.report_error(ident.span,error(ident));}",
    "let already_bound_or=bindings.iter().find_map(|(ctx,map)|if *ctx==PatBoundCtx::Or{map.get(&ident)}else{None});",
    "let res=if let Some(&res)=already_bound_or{res}else{Res::Local(pat_id)};bindings.last_mut().unwrap().1.insert(ident,res);res"],`
let already_bound_and = bindings.some(([ctx, map]) => ctx === PatBoundCtx.Product && map.contains_key(ident));
if (already_bound_and) self.r.report_error(ident.span, ident);
let [, already_bound_or] = bindings.find(([ctx, map]) => ctx === PatBoundCtx.Or && map.contains_key(ident)) ?? [];
let res = already_bound_or?.get(ident) ?? Res.Local(pat_id);
bindings[bindings.length - 1][1].insert(ident, res);
return res;`);
  method("innermost_rib_bindings","(ns: Namespace): Bindings",["&mut self.ribs[ns].last_mut().unwrap().bindings"],`
return self.ribs_for(ns).last_mut().bindings;`);
  method("try_resolve_as_non_binding","(pat_src: PatternSource, ann: BindingMode, ident: Ident, has_sub: boolean): Option<Res>",[
    "let is_syntactic_ambiguity=!has_sub&&ann==BindingMode::NONE;let ls_binding=self.maybe_resolve_ident_in_lexical_scope(ident,ValueNS)?;",
    "let (res,binding)=match ls_binding{","LateDecl::RibDef(res)=>(res,None),};match res{",
    "Res::Def(","DefKind::Const|DefKind::AssocConst|DefKind::ConstParam,_,) if is_syntactic_ambiguity=>{","Some(res)}",
    "Res::Def(DefKind::Fn|DefKind::AssocFn,_)|Res::Local(..)|Res::Err=>{None}","}"],`
let is_syntactic_ambiguity = !has_sub && ann === BindingMode.NONE;
let ls_binding = self.maybe_resolve_ident_in_lexical_scope(ident, ValueNS);
if (!ls_binding) return None;
let res = ls_binding;
if (res instanceof Definition && is_syntactic_ambiguity &&
    (res.kind === "Const" || res.kind === "AssocConst" || res.kind === "ConstParam")) {
    return res;
}
return None;`);
  method("smart_resolve_path","(id: NodeId, qself: Option<QSelf>, path: Path, source: PathSource)",[
    "self.smart_resolve_path_fragment(qself,&Segment::from_path(path),source,Finalize::new(id,path.span),RecordPartialRes::Yes,None,);"],`
if (self.r.partial_res_map.has(id)) return;
self.smart_resolve_path_fragment(
    qself, Segment.from_path(path), source, Finalize.new(id, path.span), RecordPartialRes.Yes, None,
);`);
  method("smart_resolve_path_fragment","(qself: Option<QSelf>, path: Segment[], source: PathSource, finalize: Finalize, record_partial_res: RecordPartialRes, parent_qself: Option<QSelf>): PartialRes",[
    "let ns=source.namespace();let Finalize{node_id,path_span,..}=finalize;","let partial_res=match self.resolve_qpath_anywhere(qself,path,ns,source.defer_to_typeck(),finalize,source,){",
    "Ok(Some(partial_res)) if let Some(res)=partial_res.full_res()=>{","if source.is_expected(res)||res==Res::Err {partial_res}else{report_errors(self,Some(res))}}","_=>report_errors(self,None),};",
    "if record_partial_res==RecordPartialRes::Yes{self.r.record_partial_res(node_id,partial_res);","}partial_res"],`
let ns = source.namespace();
let {node_id} = finalize;
let partial_res = self.resolve_qpath_anywhere(qself, path, ns, source.defer_to_typeck(), finalize, source);
if (!partial_res || !source.is_expected(partial_res.expect_full_res())) {
    return self.r.unresolved(path[0].ident, ns, self.diag_metadata);
}
if (record_partial_res === RecordPartialRes.Yes) {
    self.r.record_partial_res(node_id, partial_res);
}
return partial_res;`);
  const anywhere=item(impl.body,"fn","resolve_qpath_anywhere").body;
  method("resolve_qpath_anywhere","(qself: Option<QSelf>, path: Segment[], primary_ns: Namespace, defer_to_typeck: boolean, finalize: Finalize, source: PathSource): Option<PartialRes>",[
    anywhere.slice(0,anywhere.indexOf("assert")).join(" "),"Ok(fin_res)"],`
let fin_res: Option<PartialRes> = None;
for (let [i, ns] of ([primary_ns, TypeNS, ValueNS] as const).entries()) {
    if (i === 0 || ns !== primary_ns) {
        let partial_res = self.resolve_qpath(qself, path, ns, finalize, source);
        if (partial_res && (partial_res.unresolved_segments() === 0 || defer_to_typeck)) {
            return partial_res;
        }
        if (fin_res === None) fin_res = partial_res;
    }
}
return fin_res;`);
  const qpath=item(impl.body,"fn","resolve_qpath").body;
  const gate=qpath.slice(qpath.indexOf("gate_err_sym_msg")-1,qpath.indexOf("partial_res_map")-4);
  const unstable=(key:string)=>{
    const i=gate.lastIndexOf(key),msg=gate[i+2];
    if(!msg?.startsWith('"'))throw SyntaxError("float feature gate changed");
    return msg;
  };
  method("resolve_qpath","(qself: Option<QSelf>, path: Segment[], ns: Namespace, finalize: Finalize, source: PathSource): Option<PartialRes>",[
    "let result=match self.resolve_path(path,Some(ns),Some(finalize),source){PathResult::NonModule(path_res)=>path_res,",
    "PathResult::Failed{..} if (ns==TypeNS||path.len()>1)&& PrimTy::from_name(path[0].ident.name).is_some()=>{let prim=PrimTy::from_name(path[0].ident.name).unwrap();",
    gate.join(" "), "self.r.partial_res_map.insert(id,PartialRes::new(Res::PrimTy(prim)));}PartialRes::with_unresolved_segments(Res::PrimTy(prim),path.len()-1)}",
    "PathResult::Module(..)|PathResult::Failed{..}=>return Ok(None),","};Ok(Some(result))"],`
if (qself) throw SyntaxError();
let result = self.resolve_path(path, ns, finalize, source);
if (result) return result;
if ((ns === TypeNS || path.length > 1) && PrimTy.from_name(path[0].ident.name) !== None) {
    let prim = PrimTy.from_name(path[0].ident.name)!;
    let gate_err_sym_msg: Option<[string, string]> = None;
    if (prim === sym.f16 && !self.r.features.f16()) {
        gate_err_sym_msg = [sym.f16, ${unstable("f16")}];
    } else if (prim === sym.f128 && !self.r.features.f128()) {
        gate_err_sym_msg = [sym.f128, ${unstable("f128")}];
    }
    if (gate_err_sym_msg) {
        let [sym, msg] = gate_err_sym_msg;
        let span = path[0].ident.span;
        self.r.feature_err(sym, span, msg);
    }
    let id = path[0].id;
    if (id !== None) self.r.partial_res_map.set(id, new PartialRes(Res.PrimTy(prim)));
    return PartialRes.with_unresolved_segments(Res.PrimTy(prim), path.length - 1);
}
return None;`);
  method("resolve_block","(block: Block)",[
    "self.ribs[ValueNS].push(Rib::new(RibKind::Block(None)));","for stmt in &block.stmts{","self.visit_stmt(stmt);}",
    "self.last_block_rib=self.ribs[ValueNS].pop();"],`
self.ribs[ValueNS].push(Rib.new());
for (let stmt of block.stmts) {
    self.visit_stmt(stmt);
}
self.last_block_rib = self.ribs[ValueNS].pop();`);
  method("resolve_expr","(expr: Expr, parent: Option<Expr>)",[
    "match expr.kind {ExprKind::Path(ref qself,ref path)=>{self.smart_resolve_path(expr.id,qself,path,PathSource::Expr(parent));visit::walk_expr(self,expr);}",
    "ExprKind::Assign(ref lhs,ref rhs,_)=>{if !self.diag_metadata.is_assign_rhs {self.diag_metadata.in_assignment=Some(expr);}self.visit_expr(lhs);self.diag_metadata.is_assign_rhs=true;self.diag_metadata.in_assignment=None;self.visit_expr(rhs);self.diag_metadata.is_assign_rhs=false;}","_=>{visit::walk_expr(self,expr);}}"],`
if (!(expr instanceof Expr)) throw TypeError();
switch (expr.kind.tag) {
    case "Path":
        self.smart_resolve_path(expr.id, expr.kind.first, expr.kind.second, PathSource.Expr(parent));
        self.walk_expr(expr);
        break;
    case "Assign":
        if (!self.diag_metadata.is_assign_rhs) self.diag_metadata.in_assignment = expr.span;
        self.visit_expr(expr.kind.two);
        self.diag_metadata.is_assign_rhs = true;
        self.diag_metadata.in_assignment = None;
        self.visit_expr(expr.kind.three);
        self.diag_metadata.is_assign_rhs = false;
        break;
    default: self.walk_expr(expr);
}`);
  source.push("}");out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await lateFragment()]);
