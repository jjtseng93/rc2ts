import {bind,inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {functionHeader,parameter,type Row} from "./item-syntax";
import {closurePlan} from "./lowering-closure-plan";
import {closureInputs} from "./lowering-closure-inputs";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

// Closure and coroutine closure declaration lowering must happen *after*
// with_new_scopes, so loop-condition state is back in the caller's scope.
function allocate(s:string,coroutine:boolean,ts:boolean){
  const args=coroutine?"&decl":"decl";
  const kind=coroutine?"hir::ClosureKind::CoroutineClosure(coroutine_desugaring)":"closure_kind";
  const body=coroutine?"body":"body:body_id";
  const declaration=ts?`let bound_generic_params = this.lower_lifetime_binder(@closure_id, generic_params);
let fn_decl = this.lower_fn_decl(
    decl, @closure_id, @closure_hir_id, FnDeclKind.Closure, None, DiscardParams.No,
);`:`let bound_generic_params=self.lower_lifetime_binder(@closure_id,generic_params);
let fn_decl=self.lower_fn_decl(${args},@closure_id,@closure_hir_id,FnDeclKind::Closure,None,DiscardParams::No,);`;
  const allocation=ts?`let c = this.arena.alloc<hir.Closure>({
    def_id: closure_def_id,
    binder: binder_clause,
    capture_clause: this.lower_capture_clause(capture_clause),
    bound_generic_params,
    fn_decl,
    body: ${coroutine?"lowered_body":"body_id"},
    fn_decl_span: this.lower_span(fn_decl_span),
    fn_arg_span: Some(this.lower_span(fn_arg_span)),
    kind: ${kind.replaceAll("::",".")},
    constness: this.lower_constness(attrs, constness),
    explicit_captures,
});`:`let c=self.arena.alloc(hir::Closure{
    def_id:closure_def_id,binder:binder_clause,capture_clause:self.lower_capture_clause(capture_clause),
    bound_generic_params,fn_decl,${body},fn_decl_span:self.lower_span(fn_decl_span),
    fn_arg_span:Some(self.lower_span(fn_arg_span)),kind:${kind},
    constness:self.lower_constness(attrs,constness),explicit_captures,
});`;
  return s.replace("#declaration",declaration).replace("#allocation",allocation);
}

function argument(row:Row){
  const p=parameter(row);
  need(p&&!p.mutable,"closure argument");
  const ty=p.type.join("");
  const t=ty==="&[rustc_attr_ir::Attribute]"?"readonly Attribute[]":ty==="Option<hir::CoroutineKind>"?"Option<hir.CoroutineKind>":ty.replace(/^&(?:'c)?/,"");
  return typeName(p.name)+": "+t;
}

export function closureLowering(t:Row,get:()=>RecordIndex){
  if(!["LoweringContext","MoveExprState","ClosureBinder","CoroutineMarker","FnDeclKind","find_attr"].every(v=>t.includes(v)))return;
  const m=sections(t);
  read(m.imports,`use rustc_ast::*;use rustc_attr_ir::find_attr;use rustc_attr_ir::target::AstTarget;
    use rustc_hir as hir;use rustc_hir::HirId;use rustc_span::{Span,span_bug};
    use super::{LoweringContext,MoveExprState};
    use crate::diagnostics::{ClosureCannotBeStatic,CoroutineTooManyParameters};
    use crate::{DiscardParams,FnDeclKind};`);
  need(m.items.length===1,"closure impl");
  const [item]=m.items,body=inside(read(item.body,"impl<'hir> LoweringContext<'_,'hir> @@body").body);
  const roles:Captures={},plans=[];
  for(let i=0;i<body.length;){
    const start=i;
    if(body[i]==="pub"){read(body.slice(i,i+4),"pub(super)");i+=4;}
    const h=functionHeader(body,i);
    need(h&&!h.predicates.length&&h.params[0].join("")==="&mutself","closure method");
    const header=body.slice(start,h.body),rule=closurePlan.find(r=>bind(header,r.head));
    need(rule&&!roles[rule.role],"unambiguous closure signature");
    const names=read(header,rule.head);
    roles[rule.role]=[typeName(h.name)];
    const params=h.params.slice(1);
    distinct([...params.map(p=>p[0]),"ctx","self","kind","expr","state","closure_kind","move_expr_state",
      "generic_params","body_id","lowered_body","closure_def_id","binder_clause","explicit_captures","closure_expr","c","value"]);
    i=groupEnd(body,h.body);
    plans.push({h,rule,names,params,tokens:body.slice(h.body+1,i-1)});
  }
  need(plans.length===closurePlan.length,"complete lowering family");
  distinct([...plans.map(p=>p.h.name),"constructor","lower_expr_mut","lower_attrs","lower_node_id","lower_span","dcx",
    "lower_capture_clause","lower_constness","lower_fn_decl","lower_lifetime_binder","local_def_id","move_expr_bindings",
    "with_new_scopes","lower_body","lower_fn_body","with_move_expr_bindings","lower_expr_with_move_exprs","arena",
    "lower_coroutine_body_with_moved_arguments","maybe_forward_track_caller","coroutine_kind"]);
  const notes=new Map<string,Row>();
  let at=0;
  for(const note of item.comments){
    at=t.indexOf(note,at);
    const f=note.startsWith("///")?t.indexOf("fn",at):t.slice(0,at).lastIndexOf("fn");
    const anchor=f>=0?t[f+1]:"";
    notes.set(anchor,[...notes.get(anchor)??[],note]);
    at++;
  }
  let api="",attr="";
  const methods=plans.map(({h,rule,names,params,tokens})=>{
    const coroutine=rule.role==="coroutine";
    const a=read(tokens,allocate(rule.match,coroutine,false),{...names,...roles});
    if(a.args){
      const args=inside(a.args,"(");
      a.attribute=read(args,"attrs,@marker=>hir::CoroutineKind::Coroutine(Movability::Movable)").marker;
      attr=typeName(a.attribute[0]);
      api=closureInputs(get(),args,attr);
    }
    const code=print(a,allocate(rule.emit,coroutine,true)).replace(/#(message\d+)/g,(_,k)=>{
      const msg=stringToken(a[k][0]);
      need(msg!==undefined&&!/[{}]/.test(msg),"literal closure diagnostic");
      return JSON.stringify(msg);
    });
    const head=h.name+"(\n"+indent(params.map(argument).join(",\n"))+"\n): "+rule.result+" {";
    return [...notes.get(h.name)??[],head,indent(code),"}"].join("\n");
  });
  need(api&&attr,"resolved closure inputs");
  return [...m.header,`import {Base, Attribute, Closure, Expr, AstTarget, NodeId, Const, CoroutineKind, CoroutineMarker,
    ClosureBinder, CaptureBy, FnRetTy, FnDecl, GenericParam, Movability, Span, HirId, DiscardParams,
    FnDeclKind, hir, Some, None, Option, span_bug, find_attr, ${attr}, MoveExprState,
    CoroutineTooManyParameters, ClosureCannotBeStatic} from "${api}"`,"",...item.docs,...notes.get("")??[],
    "export abstract class LoweringContext extends Base {",indent(methods.join("\n\n")),"}",...m.footer,""].join("\n");
}
