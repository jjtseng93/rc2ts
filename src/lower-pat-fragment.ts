import {item} from "./fragment";
import {methods,projection,upstream,writeFragments} from "./projection";

export async function lowerPatFragment(input?:string){
  const file="rustc_ast_lowering/src/pat",t=await upstream(file,input);
  const impl=item(t,"impl","LoweringContext");
  const source=["use rustc_ast::*;use rustc_hir as hir;use rustc_hir::def::Res;use rustc_span::Ident;use crate::LoweringContext;",impl.head.join(" ")+" {"];
  const out=['import { Binding, hir, $hir, Pat, BindingMode, Ident, Option, None } from "../../../src/lowering";',
    'import { LoweringContext as Base } from "./path.partial";',"",
    "export class LoweringContext<hir> extends Base<hir> {"];
  const method=methods(impl.body,source,out);
  method("lower_pat","(pattern: Pat): $hir<hir.Pat<hir>>",[
    "self.arena.alloc(self.lower_pat_mut(pattern))"],"return self.arena.alloc(self.lower_pat_mut(pattern));");
  method("lower_pat_mut","(pattern: Pat): hir.Pat<hir>",[
    "let pat_hir_id=self.lower_node_id(pattern.id); let node=loop{match &pattern.kind {",
    "PatKind::Wild=>break hir::PatKind::Wild,",
    "PatKind::Ident(binding_mode,ident,sub)=>{let lower_sub=|this:&mut Self| sub.as_ref().map(|s|this.lower_pat(s)); break self.lower_pat_ident(pattern,*binding_mode,*ident,pat_hir_id,lower_sub,);}",
    "}}; self.pat_with_node_id_of(pattern,node,pat_hir_id)"],`
let pat_hir_id = self.lower_node_id(pattern.id);
let node;
switch (pattern.kind.tag) {
    case "Wild": node = hir.PatKind.Wild; break;
    case "Ident": {
        let {mode: binding_mode, ident, sub} = pattern.kind;
        let lower_sub = (cx: LoweringContext<hir>) => sub && cx.lower_pat(sub);
        node = self.lower_pat_ident(pattern, binding_mode, ident, pat_hir_id, lower_sub);
        break;
    }
}
return self.pat_with_node_id_of(pattern, node, pat_hir_id);`);
  method("lower_pat_ident","(p: Pat, annotation: BindingMode, ident: Ident, hir_id: hir.HirId, lower_sub: (cx: LoweringContext<hir>) => Option<hir.Pat<hir>>): hir.PatKind<hir>",[
    "match self.get_partial_res(p.id).map(|d| d.expect_full_res()) {res @ (None | Some(Res::Local(_)))=>{",
    "let binding_id=match res {Some(Res::Local(id))=>{if id==p.id { self.curr_owner.ident_and_label_to_local_id.insert(id,hir_id.local_id);hir_id }else{hir::HirId{owner:self.curr_owner.owner_id(),local_id:self.curr_owner.ident_and_label_to_local_id[&id],}}}",
    "_=>{self.curr_owner.ident_and_label_to_local_id.insert(p.id,hir_id.local_id);hir_id}};",
    "hir::PatKind::Binding(annotation,binding_id,self.lower_ident(ident),lower_sub(self),)}","}"],`
let res = self.get_partial_res(p.id)?.expect_full_res() ?? None;
let binding_id;
if (res instanceof Binding) {
    let id = res.id;
    if (id === p.id) {
        self.curr_owner.ident_and_label_to_local_id.set(id, hir_id.local_id);
        binding_id = hir_id;
    } else {
        binding_id = {
            owner: self.curr_owner.owner_id(),
            local_id: self.curr_owner.ident_and_label_to_local_id.get(id)!,
        };
        if (!binding_id.local_id) throw SyntaxError();
    }
} else if (res === None) {
    self.curr_owner.ident_and_label_to_local_id.set(p.id, hir_id.local_id);
    binding_id = hir_id;
} else throw SyntaxError();
return hir.PatKind.Binding(annotation, binding_id, self.lower_ident(ident), lower_sub(self));`);
  method("pat_wild_with_node_id_of","(p: Pat, hir_id: hir.HirId): $hir<hir.Pat<hir>>",[
    "self.arena.alloc(self.pat_with_node_id_of(p,hir::PatKind::Wild,hir_id))"],
    "return self.arena.alloc(self.pat_with_node_id_of(p, hir.PatKind.Wild, hir_id));");
  method("pat_with_node_id_of","(p: Pat, kind: hir.PatKind<hir>, hir_id: hir.HirId): hir.Pat<hir>",[
    "hir::Pat{hir_id,kind,span:self.lower_span(p.span),default_binding_modes:true}"],
    "return { hir_id, kind, span: self.lower_span(p.span), default_binding_modes: true };");
  return projection(file,[...source,"}"],[...out,"}"]);
}
if(import.meta.main)await writeFragments([await lowerPatFragment()]);
