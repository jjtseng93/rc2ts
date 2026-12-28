import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {collectorInputs} from "./item-collector-inputs";

// A body visitor collects spanned values after recursively walking each
// matching terminator or cast. Keep both dereference evaluations eager.
function parse(row:Row){
  const a=read(row,`
pub(super) struct @MentionedItems;
struct @MentionedItemsVisitor<'@borrow, '@life> {
    tcx: TyCtxt<'@life>,
    body: &'@borrow mir::Body<'@life>,
    @mentioned_items: Vec<Spanned<MentionedItem<'@life>>>,
}
impl<'@life> crate::MirPass<'@life> for @MentionedItems {
    fn policy(&self, _ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::Required
    }
    fn run_pass(&self, tcx: TyCtxt<'@life>, body: &mut mir::Body<'@life>) {
        let mut @visitor = @MentionedItemsVisitor { tcx, body, @mentioned_items: Vec::new() };
        @visitor.visit_body(body);
        body.set_mentioned_items(@visitor.@mentioned_items);
    }
}
impl<'@life> Visitor<'@life> for @MentionedItemsVisitor<'_, '@life> {
    fn visit_terminator(&mut self, @terminator: &mir::Terminator<'@life>, @location: Location) {
        self.super_terminator(@terminator, @location);
        let span = || self.body.source_info(@location).span;
        match &@terminator.kind {
            mir::TerminatorKind::Call { func, .. } | mir::TerminatorKind::TailCall { func, .. } => {
                let @callee_ty = func.ty(self.body, self.tcx);
                self.@mentioned_items
                    .push(Spanned { node: MentionedItem::Fn(@callee_ty), span: span() });
            }
            mir::TerminatorKind::Drop { place, .. } => {
                let ty = place.ty(self.body, self.tcx).ty;
                self.@mentioned_items.push(Spanned { node: MentionedItem::Drop(ty), span: span() });
            }
            mir::TerminatorKind::InlineAsm { operands, .. } => {
                for @op in operands {
                    match *@op {
                        mir::InlineAsmOperand::SymFn { ref value } => {
                            self.@mentioned_items.push(Spanned {
                                node: MentionedItem::Fn(value.const_.ty()),
                                span: span(),
                            });
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    fn visit_rvalue(&mut self, @rvalue: &mir::Rvalue<'@life>, @location: Location) {
        self.super_rvalue(@rvalue, @location);
        let span = || self.body.source_info(@location).span;
        match *@rvalue {
            mir::Rvalue::Cast(
                mir::CastKind::PointerCoercion(PointerCoercion::Unsize, _),
                ref @operand,
                target_ty,
            ) => {
                let source_ty = @operand.ty(self.body, self.tcx);
                let @may_involve_vtable = match (
                    source_ty.builtin_deref(true).map(|t| t.kind()),
                    target_ty.builtin_deref(true).map(|t| t.kind()),
                ) {
                    (Some(ty::Array(..)), Some(ty::Str | ty::Slice(..))) => false,
                    _ => true,
                };
                if @may_involve_vtable {
                    self.@mentioned_items.push(Spanned {
                        node: MentionedItem::UnsizeCast { source_ty, target_ty },
                        span: span(),
                    });
                }
            }
            mir::Rvalue::Cast(
                mir::CastKind::PointerCoercion(PointerCoercion::ClosureFnPointer(_), _),
                ref @operand,
                _,
            ) => {
                let source_ty = @operand.ty(self.body, self.tcx);
                self.@mentioned_items
                    .push(Spanned { node: MentionedItem::Closure(source_ty), span: span() });
            }
            mir::Rvalue::Cast(
                mir::CastKind::PointerCoercion(PointerCoercion::ReifyFnPointer(_), _),
                ref @operand,
                _,
            ) => {
                let @fn_ty = @operand.ty(self.body, self.tcx);
                self.@mentioned_items.push(Spanned { node: MentionedItem::Fn(@fn_ty), span: span() });
            }
            _ => {}
        }
    }
}
`);
  const seen=new Set("self tcx body _ctx span kind func place ty value cast source_ty target_ty s t Object MirPass Visitor Spanned PointerCoercion MentionedItem".split(" "));
  for(const [key,[v]] of Object.entries(a)){
    need(typeName(v)===v,"escaped name");
    if(key==="life"||key==="borrow")continue;
    need(!seen.has(v),"overlapping visitor name "+v);
    seen.add(v);
  }
  return {a};
}

export function collectItemsPass(tokens:Row,get:()=>RecordIndex){
  if(!["set_mentioned_items","Visitor","visit_terminator","visit_rvalue","PointerCoercion"].every(t=>tokens.includes(t)))return;
  const {d,emit,notes}=visitorSource(tokens,parse);
  const api=collectorInputs(get(),d);
  return notes(0,"use")+emit`import {Visitor,Location,MentionedItem,PointerCoercion,ty,TyCtxt,Spanned,mir} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";
interface @MentionedItemsVisitor<@life> {
    tcx:TyCtxt<@life>,
    body:mir.Body<@life>,
    @mentioned_items:Spanned<MentionedItem<@life>>[],
}
export class @MentionedItems<@life> extends crate.MirPass<@life,mir.Body<@life>> {
    readonly type_name="@MentionedItems";
    policy(_ctx:crate.PassCtx<unknown>):PassPolicy{
${notes(8,"PassPolicy","::","Required")}        return PassPolicy.Required;
    }
    run_pass(tcx:TyCtxt<@life>,body:mir.Body<@life>){
        let @visitor=Object.assign(new @MentionedItemsVisitor<@life>(),{tcx,body,@mentioned_items:[]});
        @visitor.visit_body(body);
        body.set_mentioned_items(@visitor.@mentioned_items);
    }
}
${notes(0,"impl","<","'","life",">","Visitor")}class @MentionedItemsVisitor<@life> extends Visitor<@life>{
    visit_terminator(@terminator:mir.Terminator<@life>,@location:Location){
        let self=this;
        self.super_terminator(@terminator,@location);
        let span=()=>self.body.source_info(@location).span;
        let {kind}=@terminator;
        switch(kind.tag){
            case mir.TerminatorKind.Call: case mir.TerminatorKind.TailCall:{
                let {func}=kind;
                let @callee_ty=func.ty(self.body,self.tcx);
                self.@mentioned_items.push({node:MentionedItem.Fn(@callee_ty),span:span()});
                break;
            }
            case mir.TerminatorKind.Drop:{
                let {place}=kind;
                let ty=place.ty(self.body,self.tcx).ty;
                self.@mentioned_items.push({node:MentionedItem.Drop(ty),span:span()});
                break;
            }
            case mir.TerminatorKind.InlineAsm:{
                if("operands" in kind)for(let @op of kind.operands){
                    if(@op.tag===mir.InlineAsmOperand.SymFn){
                        let {value}=@op;
                        self.@mentioned_items.push({node:MentionedItem.Fn(value.const_.ty()),span:span()});
                    }
                }
            }
        }
    }
    visit_rvalue(@rvalue:mir.Rvalue<@life>,@location:Location){
        let self=this;
        self.super_rvalue(@rvalue,@location);
        let span=()=>self.body.source_info(@location).span;
${notes(8,"mir","::","Rvalue","::","Cast")}        if(@rvalue.kind!==mir.Rvalue.Cast)return;
        let [cast,@operand,target_ty]=@rvalue.Cast;
        if(cast.tag!==mir.CastKind.PointerCoercion)return;
        switch(cast.PointerCoercion[0].tag){
            case PointerCoercion.Unsize:{
${notes(16,"let","source_ty")}                let source_ty=@operand.ty(self.body,self.tcx);
                let [s,t]=[source_ty.builtin_deref(true)?.kind(),target_ty.builtin_deref(true)?.kind()];
                let @may_involve_vtable=!(s===ty.Array&&(t===ty.Str||t===ty.Slice));
                if(@may_involve_vtable){
                    self.@mentioned_items.push({node:MentionedItem.UnsizeCast({source_ty,target_ty}),span:span()});
                }
                break;
            }
${notes(12,"PointerCoercion","::","ClosureFnPointer")}            case PointerCoercion.ClosureFnPointer:{
                let source_ty=@operand.ty(self.body,self.tcx);
                self.@mentioned_items.push({node:MentionedItem.Closure(source_ty),span:span()});
                break;
            }
${notes(12,"PointerCoercion","::","ReifyFnPointer")}            case PointerCoercion.ReifyFnPointer:{
                let @fn_ty=@operand.ty(self.body,self.tcx);
                self.@mentioned_items.push({node:MentionedItem.Fn(@fn_ty),span:span()});
            }
        }
    }
}
`+notes(0);
}
