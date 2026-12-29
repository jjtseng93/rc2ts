import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {Directives,ResolveUse} from "./use";

// Trait methods on I and its associated types belong to the caller. Check
// their actual definitions before rendering the borrowed view. For AOT,
// specialize the three unrelated enum accessors, each named kind in Rust.
export function rejectionInputs(s:RecordScope,d:Directives,resolve:ResolveUse){
  const derive=["Decodable_NoContext","Encodable_NoContext","StableHash"];
  const paths=["std::fmt::Debug","std::hash::Hash","std::iter","std::marker::PhantomData","std::ops::ControlFlow",
    "rustc_ast_ir::Mutability",...derive.map(k=>"rustc_macros::"+k),"crate::inherent",
    "crate::visit::TypeSuperVisitable","crate::visit::TypeVisitable","crate::visit::TypeVisitableExt","crate",
    "crate::Const","crate::Interner","crate::TypeVisitor","crate::ValTreeKind"];
  const specs=new Set<string>();
  need(!d.modules.length&&d.uses.length===paths.length,"interner imports");
  d.uses.forEach((u,i)=>{
    need(!u.vis&&!u.extern&&u.path.join("::")===paths[i]&&!!u.glob===(i===9)&&
      (i===9||u.local===(i===12?"_":i===13?"ty":u.path.at(-1))),"interner import "+i);
    if(u.path[0]==="rustc_macros"){
      const dep=resolve.deriveType?.(u);
      need(dep?.name===u.local&&!dep.attribute&&s.find(u.path)?.owner.id==="rustc_macros"&&resolve.isDerive?.(u.local,[]),"derive "+u.local);
      specs.add(dep.spec);
    }
  });
  need(s.find(["ty"])?.owner.id==="rustc_type_ir"&&specs.size===1&&s.primitive("usize")&&s.primitive("bool")&&
    ["Option","Some","None","Eq","Clone","Copy","panic","unimplemented","debug_assert","matches"].every(x=>s.prelude(x)),"interner prelude");
  const ast=definition(s,"Mutability","enum","rustc_ast_ir");
  signature(ast,"pub enum Mutability{Not,Mut,}");
  for(const k of ["IntTy","UintTy","FloatTy"])definition(s,"ty::"+k,"enum",ast.id);
  const interner=definition(s,"Interner","trait","rustc_type_ir::interner");
  signature(interner,"fn next_trait_solver_globally(self)->bool");
  signature(interner,"fn trait_is_auto(self,trait_def_id:Self::TraitId)->bool;");
  signature(interner,"fn impl_trait_ref(self,impl_def_id:Self::ImplId)->ty::EarlyBinder<Self,ty::TraitRef<Self>>;");
  const visit=definition(s,"TypeVisitor","trait","rustc_type_ir::visit");
  for(const k of ["TypeVisitable","TypeSuperVisitable","ty::TypeVisitableExt"])definition(s,k,"trait",visit.id);
  for(const k of ["visit_with","super_visit_with"])signature(visit,"fn "+k+"<V:TypeVisitor<I>>(&self,visitor:&mut V)->V::Result;");
  for(const k of ["has_non_region_infer","has_regions"])signature(visit,"fn "+k+"(&self)->bool");
  const inherent=definition(s,"ty::inherent::Ty","trait","rustc_type_ir::inherent");
  for(const method of ["is_integral","is_floating_point","is_known_rigid"])signature(inherent,"fn "+method+"(self)->bool");
  signature(inherent,"fn kind(self)->Self::Kind;");
  signature(inherent,"fn def_id(self)->I::AdtId;");
  signature(inherent,"fn principal_def_id(self)->Option<I::TraitId>;");
  signature(inherent,"fn valtree(self)->I::ValTree;");
  signature(definition(s,"Const","struct","rustc_type_ir::sty::consts"),"pub fn kind(self)->ConstKind<I>");
  const constants=definition(s,"ValTreeKind","enum","rustc_type_ir::const_kind");
  definition(s,"ty::ConstKind","enum",constants.id);
  signature(constants,"enum ValTreeKind<I:Interner>{Leaf(I::ScalarInt),Branch(I::Consts),}");
  signature(constants,`enum ConstKind<I:Interner>{
    Param(I::ParamConst),Infer(InferConst),Bound(BoundVarIndexKind,ty::BoundConst<I>),
    Placeholder(ty::PlaceholderConst<I>),Alias(ty::IsRigid,ty::AliasConst<I>),Value(I::ValueConst),
    Error(I::ErrorGuaranteed),Expr(I::ExprConst),
  }`);
  signature(definition(s,"ty::GenericArgKind","enum","rustc_type_ir::generic_arg"),
    "enum GenericArgKind<I:Interner>{Lifetime(Region<I>),Type(I::Ty),Const(Const<I>),}");
  const ty=definition(s,"ty::InferTy","enum","rustc_type_ir::ty_kind");
  definition(s,"ty::IsRigid","enum",ty.id);
  signature(ty,"enum IsRigid{Yes,No,}");
  signature(ty,"enum InferTy{TyVar(TyVid),IntVar(IntVid),FloatVar(FloatVid),FreshTy(u32),FreshIntTy(u32),FreshFloatTy(u32),}");
  return JSON.stringify([...specs][0]);
}

export const borrowedKinds=`export {PhantomData} from "@rc2ts/host"
export {type bool,type usize,type Option,Some,None} from "@rc2ts/compat"
export interface Hash<H>{hash(hasher:H):void}
export interface Debug{debug():string}
// Comparable handles are canonical interner keys, never uninterned structural records.
export type Interned=number|bigint|string|symbol;
export type Mutability=0|1;
export type IntTy=number;
export type UintTy=number;
export type FloatTy=number;
export class ControlFlow{
    private constructor(private readonly continuing:boolean){}
    static Continue(){return new ControlFlow(true)}
    static Break(){return new ControlFlow(false)}
    is_continue(){return this.continuing}
}
export interface TypeVisitor<I extends Interner<I>>{
    visit_ty(ty:I["Ty"]):ControlFlow;
    visit_const(ct:Const<I>):ControlFlow;
}
export interface TypeVisitable<I extends Interner<I>>{
    visit_with(v:TypeVisitor<I>):ControlFlow;
}
export interface TypeSuperVisitable<I extends Interner<I>> extends TypeVisitable<I>{
    super_visit_with(v:TypeVisitor<I>):ControlFlow;
}
export interface TypeVisitableExt{has_non_region_infer():boolean;has_regions():boolean}
export interface Interner<I extends Interner<I>>{
    readonly DefId:{};
    readonly ImplId:{};
    readonly GenericArg:Arg<I>;
    readonly GenericArgs:Args<I>;
    readonly Ty:Type<I>;
    trait_is_auto(id:Identifier<I>):boolean;
    next_trait_solver_globally():boolean;
    impl_trait_ref(id:I["ImplId"]):{skip_binder():{self_ty():I["Ty"]}};
}
export interface Type<I extends Interner<I>> extends TypeSuperVisitable<I>,TypeVisitableExt{
    kind():TyKind<I>;
    is_known_rigid():boolean;
    is_integral():boolean;
    is_floating_point():boolean;
}
type BoundArgs<I extends Interner<I>>={no_bound_vars():{unwrap():I["GenericArgs"]}};
type Identifier<I extends Interner<I>>={into():I["DefId"]};
type AdtDef<I extends Interner<I>>={def_id():Identifier<I>}&(I extends {readonly AdtDef:infer D}?D:unknown);
type Tys<I extends Interner<I>>={len():number;iter():readonly I["Ty"][]};
type Signature<I extends Interner<I>>={skip_binder():{inputs():Tys<I>;inputs_and_output:Tys<I>}};
type AliasTy<I extends Interner<I>>={kind:I extends {readonly AliasKind:infer K}?K:Interned;args:I["GenericArgs"]};
export interface Args<I extends Interner<I>>{
    iter():readonly I["GenericArg"][];
    as_slice():readonly I["GenericArg"][];
}
export interface Arg<I extends Interner<I>> extends Debug{
    arg_kind():{tag:"Lifetime",a:Interned}|{tag:"Type",ty:I["Ty"]}|{tag:"Const",ct:Const<I>};
}
export const GenericArgKind={Lifetime:"Lifetime",Type:"Type",Const:"Const"} as const;
export const IsRigid={Yes:0,No:1} as const;
export const IntVar="IntVar",FloatVar="FloatVar";
export type InferTy={tag:"IntVar"|"FloatVar"|"TyVar"|"FreshTy"|"FreshIntTy"|"FreshFloatTy"};
export const ValTreeKind={Leaf:"Leaf",Branch:"Branch"} as const;
export const ConstKind={Value:"Value",Param:"Param",Placeholder:"Placeholder",Expr:"Expr",Alias:"Alias",Error:"Error",Infer:"Infer",Bound:"Bound"} as const;
type Tree={value_kind():{tag:"Leaf"|"Branch"}};
export interface Const<I extends Interner<I>>{
    const_kind():{tag:"Value",Value:readonly [{valtree():Tree}]}
      |{tag:"Param",Param:Interned}
      |{tag:"Placeholder",Placeholder:Interned}
      |{tag:"Expr"|"Alias"|"Error"|"Infer"|"Bound"};
}
export function panic(pattern:string,a:Debug,b:Debug):never{
    throw globalThis.Error(pattern.replace("{obl:?}",()=>a.debug()).replace("{imp:?}",()=>b.debug()));
}
export function debug_assert(ok:boolean){if(!ok)throw globalThis.Error("lifetime kind mismatch")}
export function unimplemented():never{throw globalThis.Error("not implemented")}
export const iter={zip<T>(a:readonly T[],b:readonly T[]){
    return {all(f:(a:T,b:T)=>boolean){
        for(let i=0;i<a.length&&i<b.length;i++)if(!f(a[i]!,b[i]!))return false;
        return true;
    }}
}};
`;
