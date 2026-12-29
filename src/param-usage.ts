import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {paramInputs} from "./param-inputs";

function parse(row:Row){
  const a=read(row,`
struct @DeduceParamAttrs {
    usage: IndexVec<Local, UsageSummary>,
}
impl @DeduceParamAttrs {
    fn new(@body: &Body<'_>) -> Self {
        let mut this =
            Self { usage: IndexVec::from_elem_n(UsageSummary::empty(), @body.arg_count + 1) };
        this.usage[RETURN_PLACE] |= UsageSummary::MUTATE;
        this
    }
    fn @as_param(&self, local: Local) -> Option<Local> {
        if local.index() < self.usage.len() { Some(local) } else { None }
    }
}
impl<'tcx> Visitor<'tcx> for @DeduceParamAttrs {
    fn visit_place(&mut self, @place: &Place<'tcx>, @context: PlaceContext, _location: Location) {
        let Some(i) = self.@as_param(@place.local) else { return };
        match @context {
            PlaceContext::NonUse(..) => {}
            _ if @place.is_indirect_first_projection() => {}
            PlaceContext::MutatingUse(MutatingUseContext::Drop)
                if @place.projection.is_empty() => {
                    self.usage[i] |= UsageSummary::DROP;
            }
            PlaceContext::MutatingUse(
                  MutatingUseContext::Call
                | MutatingUseContext::Yield
                | MutatingUseContext::Drop
                | MutatingUseContext::Borrow
                | MutatingUseContext::RawBorrow) => {
                self.usage[i] |= UsageSummary::MUTATE;
                self.usage[i] |= UsageSummary::CAPTURE;
            }
            PlaceContext::MutatingUse(
                  MutatingUseContext::Store
                | MutatingUseContext::SetDiscriminant
                | MutatingUseContext::AsmOutput
                | MutatingUseContext::Projection) => {
                self.usage[i] |= UsageSummary::MUTATE;
            }
            | PlaceContext::NonMutatingUse(NonMutatingUseContext::RawBorrow) => {
                self.usage[i] |= UsageSummary::MUTATE;
                self.usage[i] |= UsageSummary::CAPTURE;
            }
            PlaceContext::NonMutatingUse(NonMutatingUseContext::SharedBorrow) => {
                self.usage[i] |= UsageSummary::SHARED_BORROW;
                self.usage[i] |= UsageSummary::CAPTURE;
            }
            PlaceContext::NonMutatingUse(
                  NonMutatingUseContext::Inspect
                | NonMutatingUseContext::Copy
                | NonMutatingUseContext::Move
                | NonMutatingUseContext::FakeBorrow
                | NonMutatingUseContext::PlaceMention
                | NonMutatingUseContext::Projection) => {}
        }
    }
    fn visit_terminator(&mut self, @terminator: &Terminator<'tcx>, @location: Location) {
        match @terminator.kind {
            TerminatorKind::Call { ref args, .. } => {
                for @arg in args {
                    if let Operand::Move(@place) = @arg.node
                        && !@place.is_indirect_first_projection()
                        && let Some(i) = self.@as_param(@place.local)
                    {
                        self.usage[i] |= UsageSummary::MUTATE;
                        self.usage[i] |= UsageSummary::CAPTURE;
                    }
                }
            }
            TerminatorKind::TailCall { .. } => {
                for usage in self.usage.iter_mut() {
                    *usage |= UsageSummary::MUTATE;
                    *usage |= UsageSummary::CAPTURE;
                }
            }
            _ => {}
        }
        self.super_terminator(@terminator, @location);
    }
}
fn @type_could_benefit_from_deduction(ty: Ty<'_>) -> bool {
    match ty.kind() {
        ty::Bool
        | ty::Char
        | ty::Float(..)
        | ty::Int(..)
        | ty::RawPtr(..)
        | ty::Ref(..)
        | ty::Slice(..)
        | ty::Uint(..) => false,
        ty::Tuple(tys) if tys.is_empty() => false,
        _ => true,
    }
}
#[tracing::instrument(level = "trace", skip(tcx), ret)]
pub(super) fn @deduced_param_attrs<'tcx>(
    tcx: TyCtxt<'tcx>,
    @def_id: LocalDefId,
) -> &'tcx [DeducedParamAttrs] {
    if tcx.sess.opts.optimize == OptLevel::No || tcx.sess.opts.incremental.is_some() {
        return &[];
    }
    if tcx.lang_items().freeze_trait().is_none() {
        return &[];
    }
    let @fn_ty = tcx.type_of(@def_id).instantiate_identity().skip_norm_wip();
    if matches!(@fn_ty.kind(), ty::FnDef(..))
        && !@fn_ty
            .fn_sig(tcx)
            .inputs_and_output()
            .skip_binder()
            .iter()
            .any(@type_could_benefit_from_deduction)
    {
        return &[];
    }
    if !tcx.is_mir_available(@def_id) {
        return &[];
    }
    if let hir::Constness::Const { always: true } = tcx.constness(@def_id) {
        return &[];
    }
    let @body: &Body<'tcx> = tcx.optimized_mir(@def_id);
    if @body.spread_arg.is_some() {
        return &[];
    }
    let mut @deduce = @DeduceParamAttrs::new(@body);
    @deduce.visit_body(@body);
    tracing::trace!(?@deduce.usage);
    let mut @deduced_param_attrs: &[_] = tcx
        .arena
        .alloc_from_iter(@deduce.usage.into_iter().map(|usage| DeducedParamAttrs { usage }));
    while let Some((last, rest)) = @deduced_param_attrs.split_last()
        && last.is_default()
    {
        @deduced_param_attrs = rest;
    }
    @deduced_param_attrs
}
`);
  const reserved=new Set("self tcx c ty args t kind _location i usage local n trace matches".split(" "));
  for(const [v] of Object.values(a)){
    need(typeName(v)===v&&!reserved.has(v),"visitor binding "+v);
    reserved.add(v);
  }
  return {a};
}

// Keep one byte per Local while writing the verified u8 flags. Construct
// the translated record type on the arena boundary so is_default and
// downstream consumers call the same Rust-derived methods.
export function paramUsage(tokens:Row,get:()=>RecordIndex){
  if(!["UsageSummary","DeducedParamAttrs","is_indirect_first_projection","optimized_mir"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse);
  const {api,attrs}=paramInputs(get(),d,a.deduce[0]);
  return notes(0,"use")+`import {LocalDefId,Body,MutatingUseContext,NonMutatingUseContext,PlaceContext,Visitor,Local,Place,Location,Terminator,RETURN_PLACE,ty,Ty,TyCtxt,OptLevel,trace,matches} from "${api}";
import {DeducedParamAttrs, UsageSummary} from "${attrs}";
`+emit`${notes(0,"struct")}class @DeduceParamAttrs<tcx> extends Visitor<tcx>{
${notes(4,"usage",":")}    constructor(readonly usage:Uint8Array){super();}
${notes(4,"fn","new")}    static new<tcx>(@body:Body<tcx>){
        let self=new @DeduceParamAttrs<tcx>(new Uint8Array(@body.arg_count+1));
${notes(8,"this",".","usage")}        self.usage[RETURN_PLACE]|=UsageSummary.MUTATE;
        return self;
    }
${notes(4,"fn","as_param")}    @as_param(local:Local){
        return local<this.usage.length?local:null;
    }
    visit_place(@place:Place<tcx>,@context:PlaceContext,_location:Location){
        let self=this;
${notes(8,"let","Some")}        let i=self.@as_param(@place.local);
        if(i===null)return;
${notes(8,"_","if")}        if(@context.tag==="NonUse"||@place.is_indirect_first_projection())return;
${notes(8,"if","place",".","projection")}        if(matches(@context,"MutatingUse",MutatingUseContext.Drop)&&!@place.projection.length){
            self.usage[i]|=UsageSummary.DROP;
        }else if(matches(@context,"MutatingUse",MutatingUseContext.Call,MutatingUseContext.Yield,
            MutatingUseContext.Drop,MutatingUseContext.Borrow,MutatingUseContext.RawBorrow)){
            self.usage[i]|=UsageSummary.MUTATE;
            self.usage[i]|=UsageSummary.CAPTURE;
        }else if(matches(@context,"MutatingUse",MutatingUseContext.Store,MutatingUseContext.SetDiscriminant,
            MutatingUseContext.AsmOutput,MutatingUseContext.Projection)){
            self.usage[i]|=UsageSummary.MUTATE;
${notes(8,"NonMutatingUseContext","::","RawBorrow")}        }else if(matches(@context,"NonMutatingUse",NonMutatingUseContext.RawBorrow)){
            self.usage[i]|=UsageSummary.MUTATE;
            self.usage[i]|=UsageSummary.CAPTURE;
${notes(8,"NonMutatingUseContext","::","SharedBorrow")}        }else if(matches(@context,"NonMutatingUse",NonMutatingUseContext.SharedBorrow)){
            self.usage[i]|=UsageSummary.SHARED_BORROW;
            self.usage[i]|=UsageSummary.CAPTURE;
${notes(8,"NonMutatingUseContext","::","Inspect")}        }else if(matches(@context,"NonMutatingUse",NonMutatingUseContext.Inspect,
            NonMutatingUseContext.Copy,NonMutatingUseContext.Move,NonMutatingUseContext.FakeBorrow,
            NonMutatingUseContext.PlaceMention,NonMutatingUseContext.Projection)){}
    }
    visit_terminator(@terminator:Terminator<tcx>,@location:Location){
        let self=this;
${notes(8,"match","terminator")}        switch(@terminator.kind.tag){
            case "Call":{
                let {args}=@terminator.kind;
                for(let @arg of args){
                    if(@arg&&typeof @arg==="object"&&@arg.node.tag==="Move"){
                        let @place=@arg.node.payload;
                        if(@place.is_indirect_first_projection())continue;
                        let i=self.@as_param(@place.local);
                        if(i!==null){
                            self.usage[i]|=UsageSummary.MUTATE;
                            self.usage[i]|=UsageSummary.CAPTURE;
                        }
                    }
                }
                break;
            }
${notes(12,"TerminatorKind","::","TailCall")}            case "TailCall":
                for(let i=0;i<self.usage.length;i++){
                    self.usage[i]|=UsageSummary.MUTATE;
                    self.usage[i]|=UsageSummary.CAPTURE;
                }
                break;
        }
        self.super_terminator(@terminator,@location);
    }
}
${notes(0,"fn","type_could_benefit_from_deduction")}function @type_could_benefit_from_deduction(t:Ty<unknown>):boolean{
    let kind=t.kind();
    switch(kind.tag){
${notes(8,"ty","::","Bool")}        case ty.Bool:
        case ty.Char:
        case ty.Float:
        case ty.Int:
        case ty.RawPtr:
        case ty.Ref:
        case ty.Slice:
        case ty.Uint:return false;
${notes(8,"ty","::","Tuple")}        case ty.Tuple:if(!kind.Tuple.length)return false;
        default:return true;
    }
}
${notes(0,"pub","(")}export function @deduced_param_attrs<tcx>(tcx:TyCtxt<tcx>,@def_id:LocalDefId):readonly DeducedParamAttrs[]{
${notes(4,"if","tcx",".","sess")}    if(tcx.sess.opts.optimize===OptLevel.No||tcx.sess.opts.incremental!==null)return [];
${notes(4,"if","tcx",".","lang_items")}    if(tcx.lang_items().freeze_trait()===null)return [];
${notes(4,"let","fn_ty")}    let @fn_ty=tcx.type_of(@def_id).instantiate_identity().skip_norm_wip();
    if(@fn_ty.kind().tag===ty.FnDef&&!@fn_ty.fn_sig(tcx).inputs_and_output().skip_binder().some(@type_could_benefit_from_deduction))return [];
${notes(4,"if","!","tcx")}    if(!tcx.is_mir_available(@def_id))return [];
${notes(4,"if","let","hir")}    let c=tcx.constness(@def_id);
${notes(4,"return","&","[")}    if(c.tag==="Const"&&c.always)return [];
${notes(4,"let","body")}    let @body:Body<tcx>=tcx.optimized_mir(@def_id);
${notes(4,"if","body")}    if(@body.spread_arg!==null)return [];
    let @deduce=@DeduceParamAttrs.new(@body);
    @deduce.visit_body(@body);
    trace("?@deduce.usage")?.(@deduce.usage);
    let @deduced_param_attrs=tcx.arena.alloc_from_iter([...@deduce.usage].map(usage=>new DeducedParamAttrs(new UsageSummary(usage))));
${notes(4,"while","let","Some")}    let n=@deduced_param_attrs.length;
    while(n&&@deduced_param_attrs[n-1].is_default())n--;
    return @deduced_param_attrs.slice(0,n);
}
`+notes(0);
}
