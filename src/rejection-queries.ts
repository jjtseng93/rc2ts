import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {borrowedKinds,rejectionInputs} from "./rejection-inputs";
import {cases,comparedArms,mappedArms,selected} from "./rejection-patterns";
import {need} from "./traversal-model";
import {matching,patterns,unaryTags} from "./type-patterns";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(items:Row){
  const a=read(items,`#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[derive(Encodable_NoContext, Decodable_NoContext, StableHash)]
pub enum SimplifiedType<DefId> @@simple
#[derive(PartialEq, Eq, Debug, Clone, Copy)]
pub enum TreatParams {
    InstantiateWithInfer,
    AsRigid,
}
pub fn @simplify<I: Interner>(
    cx: I,
    ty: I::Ty,
    treat_params: TreatParams,
) -> Option<SimplifiedType<I::DefId>> {
    match ty.kind() @@arms
}
impl<DefId> SimplifiedType<DefId> {
    pub fn @def(self) -> Option<DefId> {
        match self {
            @@@ids => Some(d),
            _ => None,
        }
    }
}
pub fn @impl_ground<I: Interner>(
    cx: I,
    impl_def_id: I::ImplId,
) -> Option<I::Ty> {
    let self_ty = cx.impl_trait_ref(impl_def_id).skip_binder().self_ty();
    @ground::<I>(self_ty).then_some(self_ty)
}
pub fn @ground<I: Interner>(ty: I::Ty) -> bool {
    !ty.has_regions()
        && ty.visit_with(&mut TriviallyGroundTyVisitor { remaining: @@limit }).is_continue()
}
struct TriviallyGroundTyVisitor {
    remaining: usize,
}
impl<I: Interner> TypeVisitor<I> for TriviallyGroundTyVisitor {
    type Result = ControlFlow<()>;
    fn visit_ty(&mut self, ty: I::Ty) -> Self::Result {
        if self.remaining == 0 {
            return ControlFlow::Break(());
        }
        self.remaining -= 1;
        match ty.kind() {
            @@@scalars => ControlFlow::Continue(()),
            @@@children => {ty.super_visit_with(self)}
            @@@other => ControlFlow::Break(()),
        }
    }
    fn visit_const(&mut self, ct: Const<I>) -> Self::Result {
        if self.remaining == 0 {
            return ControlFlow::Break(());
        }
        self.remaining -= 1;
        if let ty::ConstKind::Value(val) = ct.kind()
            && let ValTreeKind::Leaf(_) = val.valtree().kind()
        {
            ControlFlow::Continue(())
        } else {
            ControlFlow::Break(())
        }
    }
}
#[derive(Debug, Clone, Copy)]
pub struct DeepRejectCtxt<
    I: Interner,
    const INSTANTIATE_LHS_WITH_INFER: bool,
    const INSTANTIATE_RHS_WITH_INFER: bool,
> {
    _interner: PhantomData<I>,
}
impl<I: Interner> DeepRejectCtxt<I, false, false> {
    pub fn @relate_rigid_rigid(_interner: I) -> DeepRejectCtxt<I, false, false> {
        DeepRejectCtxt { _interner: PhantomData }
    }
}
impl<I: Interner> DeepRejectCtxt<I, true, true> {
    pub fn @relate_infer_infer(_interner: I) -> DeepRejectCtxt<I, true, true> {
        DeepRejectCtxt { _interner: PhantomData }
    }
}
impl<I: Interner> DeepRejectCtxt<I, false, true> {
    pub fn @relate_rigid_infer(_interner: I) -> DeepRejectCtxt<I, false, true> {
        DeepRejectCtxt { _interner: PhantomData }
    }
}
impl<I: Interner, const INSTANTIATE_LHS_WITH_INFER: bool, const INSTANTIATE_RHS_WITH_INFER: bool>
    DeepRejectCtxt<I, INSTANTIATE_LHS_WITH_INFER, INSTANTIATE_RHS_WITH_INFER>
{
    const STARTING_DEPTH: usize = @@depth;
    pub fn args_may_unify(
        self,
        obligation_args: I::GenericArgs,
        impl_args: I::GenericArgs,
    ) -> bool {
        self.args_may_unify_inner(obligation_args, impl_args, Self::STARTING_DEPTH)
    }
    pub fn types_may_unify(self, lhs: I::Ty, rhs: I::Ty) -> bool {
        self.types_may_unify_inner(lhs, rhs, Self::STARTING_DEPTH)
    }
    pub fn @types_may_unify_with_depth(self, lhs: I::Ty, rhs: I::Ty, depth_limit: usize) -> bool {
        self.types_may_unify_inner(lhs, rhs, depth_limit)
    }
    fn args_may_unify_inner(
        self,
        obligation_args: I::GenericArgs,
        impl_args: I::GenericArgs,
        depth: usize,
    ) -> bool {
        let may_unify = |(obl, imp): (I::GenericArg, I::GenericArg)| {
            match obl.kind() {
                ty::GenericArgKind::Lifetime(_) => {
                    debug_assert!(matches!(imp.kind(), ty::GenericArgKind::Lifetime(_)));
                    true
                }
                ty::GenericArgKind::Type(obl) if let ty::GenericArgKind::Type(imp) = imp.kind() => {
                    self.types_may_unify_inner(obl, imp, depth)
                }
                ty::GenericArgKind::Const(obl)
                    if let ty::GenericArgKind::Const(imp) = imp.kind() =>
                {
                    self.consts_may_unify_inner(obl, imp)
                }
                _ => panic!("kind mismatch: {obl:?} {imp:?}"),
            }
        };
        if let ([obl], [imp]) = (obligation_args.as_slice(), impl_args.as_slice()) {
            return may_unify((*obl, *imp));
        }
        iter::zip(obligation_args.iter(), impl_args.iter()).all(may_unify)
    }
    fn types_may_unify_inner(self, lhs: I::Ty, rhs: I::Ty, depth: usize) -> bool {
        if lhs == rhs {
            return true;
        }
        match rhs.kind() {
            ty::Param(_) | ty::Alias(ty::IsRigid::Yes, _) => {
                if INSTANTIATE_RHS_WITH_INFER {
                    return true;
                }
            }
            ty::Error(_) | ty::Alias(ty::IsRigid::No, _) | ty::Bound(..) => return true,
            ty::Infer(var) => return self.var_and_ty_may_unify(var, lhs),
            @@@rigid => {}
            ty::View(..) => unimplemented!(),
        };
        let Some(depth) = depth.checked_sub(1) else {
            return true;
        };
        match lhs.kind() @@comparison
    }
    fn consts_may_unify_inner(self, lhs: Const<I>, rhs: Const<I>) -> bool {
        match rhs.kind() {
            ty::ConstKind::Param(_) => {
                if INSTANTIATE_RHS_WITH_INFER {
                    return true;
                }
            }
            ty::ConstKind::Expr(_)
            | ty::ConstKind::Alias(_, _)
            | ty::ConstKind::Error(_)
            | ty::ConstKind::Infer(_)
            | ty::ConstKind::Bound(..) => {
                return true;
            }
            ty::ConstKind::Value(..) | ty::ConstKind::Placeholder(_) => {}
        };
        match lhs.kind() {
            ty::ConstKind::Value(lhs_val) => match rhs.kind() {
                ty::ConstKind::Value(rhs_val) => lhs_val.valtree() == rhs_val.valtree(),
                _ => false,
            },
            ty::ConstKind::Param(lhs) => {
                INSTANTIATE_LHS_WITH_INFER
                    || match rhs.kind() {
                        ty::ConstKind::Param(rhs) => lhs == rhs,
                        _ => false,
                    }
            }
            ty::ConstKind::Placeholder(lhs) => {
                matches!(rhs.kind(), ty::ConstKind::Placeholder(rhs) if lhs == rhs)
            }
            ty::ConstKind::Expr(_) | ty::ConstKind::Alias(_, _) | ty::ConstKind::Error(_) => true,
            ty::ConstKind::Infer(_) | ty::ConstKind::Bound(..) => true,
        }
    }
    fn var_and_ty_may_unify(self, var: ty::InferTy, ty: I::Ty) -> bool {
        if !ty.is_known_rigid() {
            return true;
        }
        match var {
            ty::IntVar(_) => ty.is_integral(),
            ty::FloatVar(_) => ty.is_floating_point(),
            _ => true,
        }
    }
}`);
  return {a};
}

function count(value:Row){
  need(value.length===1&&/^(0|[1-9][0-9]*)$/.test(value[0])&&Number.isSafeInteger(+value[0]),"safe recursion limit");
  return value[0];
}
export function rejectionQueries(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["TriviallyGroundTyVisitor","SimplifiedType","DeepRejectCtxt","TypeVisitor"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar);
  const ctx=resolve.recordIndex(),s=ctx.scope;
  const macros=rejectionInputs(s,d,resolve);
  const kinds=patterns(s),{tags,api}=unaryTags(a.simple);
  const scalar=selected(a.scalars,kinds),nested=selected(a.children,kinds),other=selected(a.other,kinds),rigid=selected(a.rigid,kinds);
  const exhaustive=(names:Row)=>need(names.length===kinds.size&&new Set(names).size===kinds.size&&names.every(x=>kinds.has(x)),"exhaustive type cases");
  exhaustive([...scalar,...nested,...other]);
  exhaustive([...rigid,"Param","Alias","Bound","Error","Infer","View"]);
  const ids=parts(a.ids,"|").map(pattern=>{
    const name=read(pattern,"SimplifiedType::@variant(d)").variant[0];
    need(tags.get(name)==="DefId","definition-bearing variant");
    return name;
  });
  distinct(ids);
  distinct([a.relate_rigid_rigid[0],a.relate_infer_infer[0],a.relate_rigid_infer[0],"constructor","prototype","length","name","caller"]);
  distinct([a.types_may_unify_with_depth[0],"constructor","_interner","args_may_unify","types_may_unify","types_may_unify_inner","args_may_unify_inner",
    "consts_may_unify_inner","var_and_ty_may_unify","STARTING_DEPTH","INSTANTIATE_LHS_WITH_INFER","INSTANTIATE_RHS_WITH_INFER"]);
  distinct([a.simplify[0],a.ground[0],a.impl_ground[0],a.def[0],"ty","DeepRejectCtxt","TreatParams","SimplifiedType",
    "Interner","Const","ControlFlow","Option","TypeVisitor","TypeVisitable","TypeSuperVisitable","TypeVisitableExt","Decodable_NoContext","Encodable_NoContext","StableHash",
    "Debug","Hash","iter","PhantomData","Mutability","Some","None","ValTreeKind","usize","bool","panic","debug_assert",
    "unimplemented","t","cx","self","impl_def_id","self_ty","treat_params","k","TriviallyGroundTyVisitor"]);
  const debug=resolve.cfg?.has("debug_assertions")??true;
  const path=JSON.stringify(ctx.relative(s,"api"));
  ctx.provide(s,"api",borrowedKinds+matching(kinds)+api);
  return emit`import {Debug,Hash,iter,PhantomData,ControlFlow,Mutability,TypeSuperVisitable,TypeVisitable,TypeVisitableExt,Const,Interner,TypeVisitor,ValTreeKind,Option,Some,None,usize,bool,panic,unimplemented,debug_assert} from ${path};
import type {Decodable_NoContext,Encodable_NoContext,StableHash} from ${macros};
import * as ty from ${path};
${notes(0,"enum","SimplifiedType")}export type SimplifiedType<DefId>=ty.Variant<{
${[...tags].map(([k,t])=>notes(4,k)+"    "+k+":["+t+"],").join("\n")}
}>
export const SimplifiedType=ty.SimplifiedType;
${notes(0,"enum","TreatParams")}export enum TreatParams {InstantiateWithInfer,AsRigid}
${notes(0,"fn","simplify")}export function @simplify<I extends Interner<I>>(cx:I,t:I["Ty"],treat_params:TreatParams):Option<SimplifiedType<I["DefId"]>>{
   const k=t.kind();
   return ty.match<I,Option<SimplifiedType<I["DefId"]>>>(k,{
${mappedArms(a.arms,kinds,tags,a.simplify[0],notes)}
   })
}
${notes(0,"fn","def")}export function @def<DefId extends {}>(self:SimplifiedType<DefId>):Option<DefId>{
    switch(self.tag){
       ${ids.map(k=>"case ty.SimplifiedTypeTag."+k+":").join("")}return Some(self.a);
       default:return None;
    }
}
${notes(0,"fn","impl_ground")}export function @impl_ground<I extends Interner<I>>(cx:I,impl_def_id:I["ImplId"]):Option<I["Ty"]>{
    let self_ty=cx.impl_trait_ref(impl_def_id).skip_binder().self_ty();
    return @ground<I>(self_ty)?self_ty:None
}
${notes(0,"fn","ground")}export function @ground<I extends Interner<I>>(t:I["Ty"]):bool{
    return !t.has_regions()&&t.visit_with(new TriviallyGroundTyVisitor<I>(${count(a.limit)})).is_continue()
}
${notes(0,"struct","TriviallyGroundTyVisitor")}class TriviallyGroundTyVisitor<I extends Interner<I>> implements TypeVisitor<I>{
    constructor(public remaining:usize){}
${notes(4,"fn","visit_ty")}    visit_ty(t:I["Ty"]):ControlFlow{
        const self=this;
        if(self.remaining===0)return ControlFlow.Break();
        self.remaining-=1;
        switch(t.kind().tag){
          ${cases(scalar)} return ControlFlow.Continue();
          ${cases(nested)} return t.super_visit_with(self);
          ${cases(other)} return ControlFlow.Break();
        }
    }
${notes(4,"fn","visit_const")}    visit_const(ct:Const<I>):ControlFlow{
        const self=this;
        if(self.remaining===0)return ControlFlow.Break();
        self.remaining-=1;
        let k=ct.const_kind();
        if(k.tag===ty.ConstKind.Value && k.Value[0].valtree().value_kind().tag===ValTreeKind.Leaf){
            return ControlFlow.Continue()
        }else{
            return ControlFlow.Break()
        }
    }
}
${notes(0,"struct","DeepRejectCtxt")}export class DeepRejectCtxt<I extends Interner<I>,const INSTANTIATE_LHS_WITH_INFER extends bool,const INSTANTIATE_RHS_WITH_INFER extends bool>{
    static @relate_rigid_rigid<I extends Interner<I>>(_interner:I):DeepRejectCtxt<I,false,false>{return new DeepRejectCtxt(PhantomData,false,false)}
    static @relate_infer_infer<I extends Interner<I>>(_interner:I):DeepRejectCtxt<I,true,true>{return new DeepRejectCtxt(PhantomData,true,true)}
    static @relate_rigid_infer<I extends Interner<I>>(_interner:I):DeepRejectCtxt<I,false,true>{return new DeepRejectCtxt(PhantomData,false,true)}
    private constructor(readonly _interner:PhantomData<I>,readonly INSTANTIATE_LHS_WITH_INFER:INSTANTIATE_LHS_WITH_INFER,readonly INSTANTIATE_RHS_WITH_INFER:INSTANTIATE_RHS_WITH_INFER){}
    readonly STARTING_DEPTH:usize=${count(a.depth)};
${notes(4,"fn","args_may_unify")}    args_may_unify(obligation_args:I["GenericArgs"],impl_args:I["GenericArgs"]):bool{
        const self=this;
        return self.args_may_unify_inner(obligation_args,impl_args,self.STARTING_DEPTH)
    }
${notes(4,"fn","types_may_unify")}    types_may_unify(lhs:I["Ty"],rhs:I["Ty"]):bool{
        const self=this;
        return self.types_may_unify_inner(lhs,rhs,self.STARTING_DEPTH)
    }
${notes(4,"fn","types_may_unify_with_depth")}    @types_may_unify_with_depth(lhs:I["Ty"],rhs:I["Ty"],depth_limit:usize):bool{
        const self=this;
        return self.types_may_unify_inner(lhs,rhs,depth_limit)
    }
${notes(4,"fn","args_may_unify_inner")}    private args_may_unify_inner(obligation_args:I["GenericArgs"],impl_args:I["GenericArgs"],depth:usize):bool{
        const self=this;
        let may_unify=(obl:I["GenericArg"],imp:I["GenericArg"])=>{
            let a=obl.arg_kind();
            switch(a.tag){
                case ty.GenericArgKind.Lifetime:
${debug?"                    debug_assert(imp.arg_kind().tag===ty.GenericArgKind.Lifetime);\n":""}                    return true;

                case ty.GenericArgKind.Type:{
                    let b=imp.arg_kind();
                    if(b.tag===ty.GenericArgKind.Type)return self.types_may_unify_inner(a.ty,b.ty,depth);
                    break;
                }
                case ty.GenericArgKind.Const:{
                    let b=imp.arg_kind();
                    if(b.tag===ty.GenericArgKind.Const)return self.consts_may_unify_inner(a.ct,b.ct);
                }
            }
            return panic("kind mismatch: {obl:?} {imp:?}",obl,imp);
        };
        let a=obligation_args.as_slice(),b=impl_args.as_slice();
        if(a.length===1&&b.length===1){
            return may_unify(a[0]!,b[0]!);
        }
        return iter.zip(obligation_args.iter(),impl_args.iter()).all(may_unify)
    }
${notes(4,"fn","types_may_unify_inner")}    private types_may_unify_inner(lhs:I["Ty"],rhs:I["Ty"],depth:usize):bool{
        const self=this;
        if(lhs===rhs)return true;
        let r=rhs.kind();
        switch(r.tag){
            case ty.Param:case ty.Alias:
                if(r.tag===ty.Alias&&r.rigid===ty.IsRigid.No)return true;
                if(self.INSTANTIATE_RHS_WITH_INFER)return true;
                break;
            case ty.Error:case ty.Bound:return true;
            case ty.Infer:return self.var_and_ty_may_unify(r.inf,lhs);
            ${cases(rigid)} break;
            case ty.View:return unimplemented();
        }
        if(depth===0)return true;
        depth-=1;
        let l=lhs.kind();
        switch(l.tag){
${comparedArms(a.comparison,kinds,notes)}
        }
    }
${notes(4,"fn","consts_may_unify_inner")}    private consts_may_unify_inner(lhs:Const<I>,rhs:Const<I>):bool{
        const self=this;
        let r=rhs.const_kind();
        switch(r.tag){
          case ty.ConstKind.Param:if(self.INSTANTIATE_RHS_WITH_INFER)return true;break;
          case ty.ConstKind.Expr:case ty.ConstKind.Alias:case ty.ConstKind.Error:case ty.ConstKind.Infer:case ty.ConstKind.Bound:return true;
          case ty.ConstKind.Value:case ty.ConstKind.Placeholder:break;
        }
        let l=lhs.const_kind();
        switch(l.tag){
          case ty.ConstKind.Value:{
            let [lhs_val]=l.Value;
            if(r.tag===ty.ConstKind.Value){
              let [rhs_val]=r.Value;
              return lhs_val.valtree()===rhs_val.valtree()
            }
            return false;
          }
          case ty.ConstKind.Param:return self.INSTANTIATE_LHS_WITH_INFER||r.tag===ty.ConstKind.Param&&l.Param===r.Param;
          case ty.ConstKind.Placeholder:return r.tag===ty.ConstKind.Placeholder&&l.Placeholder===r.Placeholder;
          case ty.ConstKind.Expr:case ty.ConstKind.Alias:case ty.ConstKind.Error:return true;
          case ty.ConstKind.Infer:case ty.ConstKind.Bound:return true;
        }
    }
${notes(4,"fn","var_and_ty_may_unify")}    private var_and_ty_may_unify(v:ty.InferTy,t:I["Ty"]):bool{

        if(!t.is_known_rigid())return true;
        switch(v.tag){
          case ty.IntVar:return t.is_integral();
          case ty.FloatVar:return t.is_floating_point();
          default:return true;
        }
    }
}`+"\n"+notes(0);
}
