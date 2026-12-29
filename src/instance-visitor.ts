import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {instanceBodies} from "./instance-bodies";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(items:Row){
  return {a:read(items,`pub(crate) struct @BodyBuilder<'tcx> {
    tcx: TyCtxt<'tcx>,
    @instance: ty::Instance<'tcx>,
}
impl<'tcx> @BodyBuilder<'tcx> {
    pub(crate) fn @new(tcx: TyCtxt<'tcx>, @instance: ty::Instance<'tcx>) -> Self {
        let @instance = match @instance.def {
            ty::InstanceKind::Intrinsic(@def_id) => ty::Instance::new_raw(@def_id, @instance.args),
            _ => @instance,
        };
        @BodyBuilder { tcx, @instance }
    }
    pub(crate) fn @build(mut self) -> mir::Body<'tcx> {
        let @body = self.tcx.instance_mir(self.instance.def).clone();
        let @mono_body = if !self.instance.args.is_empty()
            || self.tcx.def_kind(self.instance.def_id()) != DefKind::AnonConst
        {
            let mut @mono_body = self.instance.instantiate_mir_and_normalize_erasing_regions(
                self.tcx,
                ty::TypingEnv::fully_monomorphized(),
                ty::EarlyBinder::bind(self.tcx, @body),
            );
            self.visit_body(&mut @mono_body);
            @mono_body
        } else {
            @body
        };
        @mono_body
    }
}
impl<'tcx> MutVisitor<'tcx> for @BodyBuilder<'tcx> {
    fn visit_const_operand(
        &mut self,
        @constant: &mut mir::ConstOperand<'tcx>,
        @location: mir::Location,
    ) {
        let @const_ = @constant.const_;
        let @val = match @const_.eval(self.tcx, ty::TypingEnv::fully_monomorphized(), @constant.span) {
            Ok(@v) => @v,
            Err(mir::interpret::ErrorHandled::Reported(..)) => return,
            Err(mir::interpret::ErrorHandled::TooGeneric(..)) => {
                unreachable!(@@msg, @const_)
            }
        };
        let ty = @constant.ty();
        @constant.const_ = mir::Const::Val(@val, ty);
        self.super_const_operand(@constant, @location);
    }
    fn tcx(&self) -> TyCtxt<'tcx> {
        self.tcx
    }
}`)};
}

// Borrow the body from a context and own the clone before folding it.
// A match binding shadows its source only after its initializer runs.
export function instanceVisitor(tokens:Row,get:()=>RecordIndex){
  if(!["MutVisitor","instance_mir","instantiate_mir_and_normalize_erasing_regions","visit_const_operand"].every(t=>tokens.includes(t)))return;
  const {d,a,notes,emit}=visitorSource(tokens,parse);
  const names=new Set(["rustc_hir::def::DefKind","rustc_middle::mir","rustc_middle::mir::visit::MutVisitor",
    "rustc_middle::ty","rustc_middle::ty::TyCtxt"]);
  for(const u of d.uses){
    need(!u.vis&&!u.extern&&!u.glob&&u.local===u.path.at(-1)&&names.delete(u.path.join("::")),"body visitor import");
  }
  const message=stringToken(a.msg[0]),ctx=get();
  need(!names.size&&!d.modules.length&&message&&/^[^{}]*\{:\?\}[^{}]*$/.test(message)&&
    ["Ok","Err","unreachable"].every(n=>ctx.scope.prelude(n)),"body evaluation result");
  distinct([...Object.entries(a).filter(([key])=>key!=="msg"&&!(key==="new"&&a.new[0]==="new")).map(([,row])=>row[0]),
    "tcx","tcx_","self","ty","mir","DefKind","TyCtxt","MutVisitor","unreachable","visit_const_operand","visit_body","super_const_operand"]);
  instanceBodies(ctx);
  const api=ctx.relative(ctx.scope,"api");
  return notes(0,"use")+`import {DefKind,MutVisitor,TyCtxt,unreachable} from "${api}";
import * as mir from "${api}";
import * as ty from "${api}";
`+notes(0,"struct")+emit`export class @BodyBuilder<tcx> extends MutVisitor<tcx>{
    constructor(readonly tcx_:TyCtxt<tcx>,readonly @instance:ty.Instance<tcx>){super();}
    static @new<tcx>(tcx:TyCtxt<tcx>,@instance:ty.Instance<tcx>){
        switch(@instance.def.tag){
${notes(12,"Intrinsic")}            case ty.InstanceKind.Intrinsic:{
            let @def_id=@instance.def.id;
            @instance=ty.Instance.new_raw(@def_id,@instance.args);break;}
        }
        return new @BodyBuilder(tcx,@instance);
    }
${notes(4,"fn","build")}    @build(): mir.Body<tcx>{
        let self=this;
        let @body=self.tcx_.instance_mir(self.@instance.def).clone();
${notes(8,"||")}        let @mono_body=(()=>{if(!self.@instance.args.is_empty()||self.tcx_.def_kind(self.@instance.def_id())!==DefKind.AnonConst){
            let @mono_body=self.@instance.instantiate_mir_and_normalize_erasing_regions(
                self.tcx_,ty.TypingEnv.fully_monomorphized(),ty.EarlyBinder.bind(self.tcx_,@body),
            );
            self.visit_body(@mono_body);
            return @mono_body;
        }else{
${notes(12,"else","{","body")}            return @body;
        }})();return @mono_body;
    }
    visit_const_operand(@constant:mir.ConstOperand<tcx>,@location:mir.Location){
        let self=this;
        let @const_=@constant.const_;
        let @v=@const_.eval(self.tcx_,ty.TypingEnv.fully_monomorphized(),@constant.span);
        if(!@v.ok){
            switch(@v.error.tag){case mir.interpret.ErrorHandled.Reported: return;
            case mir.interpret.ErrorHandled.TooGeneric:unreachable(${JSON.stringify(message)},@const_);}
        }
        let @val=@v.value;
        let ty$=@constant.ty();
        @constant.const_=mir.Const.Val(@val,ty$);
        self.super_const_operand(@constant,@location);
    }
    tcx():TyCtxt<tcx>{return this.tcx_;}
}
`+notes(0);
}
