import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {zstInputs} from "./zst-inputs";

function parse(row:Row){
  const a=read(row,`
pub(super) struct @RemoveZsts;
impl<'tcx> crate::MirPass<'tcx> for @RemoveZsts {
    fn policy(&self, ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::optional(ctx.mir_opt_level() >= 1)
    }
    fn run_pass(&self, tcx: TyCtxt<'tcx>, @body: &mut Body<'tcx>) {
        if tcx.type_of(@body.source.def_id()).instantiate_identity().skip_norm_wip().is_coroutine() {
            return;
        }
        let typing_env = @body.typing_env(tcx);
        let local_decls = &@body.local_decls;
        let mut @replacer = @Replacer { tcx, typing_env, local_decls };
        for @var_debug_info in &mut @body.var_debug_info {
            @replacer.visit_var_debug_info(@var_debug_info);
        }
        for (bb, data) in @body.basic_blocks.as_mut_preserves_cfg().iter_enumerated_mut() {
            @replacer.visit_basic_block_data(bb, data);
        }
    }
}
struct @Replacer<'a, 'tcx> {
    tcx: TyCtxt<'tcx>,
    typing_env: ty::TypingEnv<'tcx>,
    local_decls: &'a LocalDecls<'tcx>,
}
fn @trivially_zst<'tcx>(ty: Ty<'tcx>, tcx: TyCtxt<'tcx>) -> Option<bool> {
    match ty.kind() {
        ty::FnDef(..) | ty::Never => Some(true),
        ty::Tuple(@fields) if @fields.is_empty() => Some(true),
        ty::Array(_ty, @len) if let Some(0) = @len.try_to_target_usize(tcx) => Some(true),
        ty::Bool
        | ty::Char
        | ty::Int(..)
        | ty::Uint(..)
        | ty::Float(..)
        | ty::RawPtr(..)
        | ty::Ref(..)
        | ty::FnPtr(..) => Some(false),
        ty::Coroutine(@def_id, _) => {
            if tcx.is_async_drop_in_place_coroutine(@def_id) { Some(false) } else { None }
        }
        _ => None,
    }
}
impl<'tcx> @Replacer<'_, 'tcx> {
    fn @known_to_be_zst(&self, ty: Ty<'tcx>) -> bool {
        if let Some(@is_zst) = @trivially_zst(ty, self.tcx) {
            @is_zst
        } else {
            self.tcx
                .layout_of(self.typing_env.as_query_input(ty))
                .is_ok_and(|layout| layout.is_zst())
        }
    }
    fn @make_zst(&self, ty: Ty<'tcx>) -> ConstOperand<'tcx> {
        debug_assert!(self.@known_to_be_zst(ty));
        ConstOperand {
            span: rustc_span::DUMMY_SP,
            user_ty: None,
            const_: Const::Val(ConstValue::ZeroSized, ty),
        }
    }
}
impl<'tcx> MutVisitor<'tcx> for @Replacer<'_, 'tcx> {
    fn tcx(&self) -> TyCtxt<'tcx> {
        self.tcx
    }
    fn visit_var_debug_info(&mut self, @var_debug_info: &mut VarDebugInfo<'tcx>) {
        match @var_debug_info.value {
            VarDebugInfoContents::Const(_) => {}
            VarDebugInfoContents::Place(place) => {
                let @place_ty = place.ty(self.local_decls, self.tcx).ty;
                if self.@known_to_be_zst(@place_ty) {
                    @var_debug_info.value = VarDebugInfoContents::Const(self.@make_zst(@place_ty))
                }
            }
        }
    }
    fn visit_operand(&mut self, @operand: &mut Operand<'tcx>, _: Location) {
        if let Operand::Constant(_) = @operand {
            return;
        }
        let @op_ty = @operand.ty(self.local_decls, self.tcx);
        if self.@known_to_be_zst(@op_ty) {
            *@operand = Operand::Constant(Box::new(self.@make_zst(@op_ty)))
        }
    }
    fn visit_statement(&mut self, @statement: &mut Statement<'tcx>, @loc: Location) {
        let @place_for_ty = match @statement.kind {
            StatementKind::Assign((place, ref rvalue)) => {
                rvalue.is_safe_to_remove().then_some(place)
            }
            StatementKind::SetDiscriminant { ref place, variant_index: _ }
            | StatementKind::PlaceMention(ref place) => Some(**place),
            StatementKind::AscribeUserType((place, _), _) | StatementKind::FakeRead((_, place)) => {
                Some(place)
            }
            StatementKind::StorageLive(local) | StatementKind::StorageDead(local) => {
                if self.@known_to_be_zst(self.local_decls[local].ty) {
                    @statement.make_nop(true);
                }
                return;
            }
            StatementKind::Coverage(_)
            | StatementKind::Intrinsic(_)
            | StatementKind::StorageAlloc(_)
            | StatementKind::Nop
            | StatementKind::BackwardIncompatibleDropHint { .. }
            | StatementKind::ConstEvalCounter => None,
        };
        if let Some(@place_for_ty) = @place_for_ty
            && let ty = @place_for_ty.ty(self.local_decls, self.tcx).ty
            && self.@known_to_be_zst(ty)
            && @place_for_ty.is_indirect()
        {
            @statement.make_nop(true);
        } else {
            self.super_statement(@statement, @loc);
        }
    }
}
`);
  const reserved=new Set("self tcx ctx v p k t ty bb data local_decls typing_env place local _ty _tcx rvalue".split(" "));
  for(const [v] of Object.values(a)){
    need(typeName(v)===v&&!reserved.has(v),"ZST binding "+v);
    reserved.add(v);
  }
  return {a};
}

// Keep the cheap type test next to its only consumer as a static helper.
// Both successful and failed layout queries are observable. In particular,
// direct zero-sized writes still allocate an addressable base local.
export function zstRewrites(tokens:Row,get:()=>RecordIndex){
  if(!["MutVisitor","is_safe_to_remove","ZeroSized","try_to_target_usize"].every(t=>tokens.includes(t)))return;
  const {d,notes,emit}=visitorSource(tokens,parse);
  const api=zstInputs(get(),d);
  return notes(0,"use")+emit`import {MutVisitor,Body,Ty,TyCtxt,ty,TypingEnv,LocalDecls,Option,None,Some,bool,ConstOperand,Const,ConstValue,VarDebugInfo,VarDebugInfoContents,Operand,Location,Statement,StatementKind,rustc_span,debug_assert} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";
export class @RemoveZsts<tcx> extends crate.MirPass<tcx,Body<tcx>>{
    readonly type_name="@RemoveZsts";
    policy(ctx:crate.PassCtx<tcx>):PassPolicy{
        return PassPolicy.optional(ctx.mir_opt_level()>=1);
    }
    run_pass(tcx:TyCtxt<tcx>,@body:Body<tcx>){
${notes(8,"if","tcx")}        if(tcx.type_of(@body.source.def_id()).instantiate_identity().skip_norm_wip().is_coroutine())return;
        let typing_env=@body.typing_env(tcx);
        let local_decls=@body.local_decls;
        let @replacer=new @Replacer(tcx,typing_env,local_decls);
        for(let @var_debug_info of @body.var_debug_info.iter()){
            @replacer.visit_var_debug_info(@var_debug_info);
        }
        for(let {bb,data} of @body.basic_blocks.as_mut_preserves_cfg().iter_enumerated_mut()){
            @replacer.visit_basic_block_data(bb,data);
        }
    }
}
class @Replacer<tcx> extends MutVisitor<tcx>{
    constructor(public _tcx:TyCtxt<tcx>,public typing_env:TypingEnv<tcx>,public local_decls:LocalDecls<tcx>){super();}
${notes(4,"fn","trivially_zst")}    static @trivially_zst<tcx>(t:Ty<tcx>,tcx:TyCtxt<tcx>):Option<bool>{
        let k=t.kind();
        switch(k.tag){
${notes(12,"ty","::","FnDef")}            case ty.FnDef:case ty.Never:return Some(true);
            case ty.Tuple:{let @fields=k.Tuple;return !@fields.length?Some(true):None;}
            case ty.Array:{let [_ty,@len]=k.Array;return @len.try_to_target_usize(tcx)===Some(0n)?Some(true):None;}
${notes(12,"ty","::","Bool")}            case ty.Bool:
            case ty.Char:
            case ty.Int:
            case ty.Uint:
            case ty.Float:
            case ty.RawPtr:
            case ty.Ref:
            case ty.FnPtr:return Some(false);
${notes(12,"if","tcx",".","is_async_drop_in_place_coroutine")}            case ty.Coroutine:{let [@def_id]=k.Coroutine; if(tcx.is_async_drop_in_place_coroutine(@def_id))return Some(false);else return None;}
${notes(12,"_","=>","None")}            default:return None;
        }
    }
    @known_to_be_zst(ty:Ty<tcx>):bool{
        let self=this;
        let @is_zst=@Replacer.@trivially_zst(ty,self._tcx);
        if(@is_zst!==None)return @is_zst;
        return self._tcx.layout_of(self.typing_env.as_query_input(ty))?.is_zst()??false;
    }
    @make_zst(ty:Ty<tcx>):ConstOperand<tcx>{
        debug_assert(this.@known_to_be_zst(ty));
        return new ConstOperand({span:rustc_span.DUMMY_SP,user_ty:None,const_:Const.Val(ConstValue.ZeroSized,ty)});
    }
    tcx(){return this._tcx;}
    visit_var_debug_info(@var_debug_info:VarDebugInfo<tcx>){
        let self=this,v=@var_debug_info.value;
        switch(v.kind){
            case "Const":break;
            case VarDebugInfoContents.Place:{
                let place=v.Place;
                let @place_ty=place.ty(self.local_decls,self._tcx).ty;
                if(self.@known_to_be_zst(@place_ty)){
                    @var_debug_info.value=VarDebugInfoContents.Const(self.@make_zst(@place_ty));
                }
            }
        }
    }
    visit_operand(@operand:Operand<tcx>,_:Location){
        let self=this;
        if(@operand.tag==="Constant")return;
        let @op_ty=@operand.ty(self.local_decls,self._tcx);
        if(self.@known_to_be_zst(@op_ty)){
            Operand.set(@operand,Operand.Constant(self.@make_zst(@op_ty)));
        }
    }
    visit_statement(@statement:Statement<tcx>,@loc:Location){
        let self=this;
        let p=null;
        let k=@statement.kind;
        switch(k.kind){
            case StatementKind.Assign:{
                let {lhs:place,rvalue}=k.Assign;
                p=rvalue.is_safe_to_remove()?Some(place):None;
                break;
            }
            case StatementKind.SetDiscriminant:p=k.place;break;
            case StatementKind.PlaceMention:p=k.PlaceMention;break;
            case StatementKind.AscribeUserType:if("AscribeUserType" in k)p=k.AscribeUserType[0][0];break;
            case StatementKind.FakeRead:if("FakeRead" in k)p=k.FakeRead[1];break;
            case StatementKind.StorageLive:case StatementKind.StorageDead:{
                let local=k.kind==="StorageLive"?k.StorageLive:k.StorageDead;
                if(self.@known_to_be_zst(self.local_decls[local>>>0].ty))@statement.make_nop(true);
                return;
            }
            case StatementKind.Coverage:
            case StatementKind.Intrinsic:
            case StatementKind.StorageAlloc:
            case StatementKind.Nop:
            case StatementKind.BackwardIncompatibleDropHint:
            case StatementKind.ConstEvalCounter:break;
        }
${notes(8,"if","let","Some","(","place_for_ty")}        if(p){let @place_for_ty=p;
            let ty=@place_for_ty.ty(self.local_decls,self._tcx).ty;
            if(self.@known_to_be_zst(ty)&&@place_for_ty.is_indirect()){
                @statement.make_nop(true);
                return;
            }
        }
        self.super_statement(@statement,@loc);
    }
}
`+notes(0);
}
