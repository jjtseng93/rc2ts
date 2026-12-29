import {definition} from "./expansion-bridge";
import {flagConstants} from "./folder-erasure";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {binderDepth} from "./region-folder";
import {itemEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Project only the methods reached from for_const_kind, in their Rust order.
// A borrowed constant supplies its original kind, flags, value and print operations.
const source=`#[derive(Debug)]
pub struct FlagComputation<I> {
    pub flags: TypeFlags,

    pub outer_exclusive_binder: ty::DebruijnIndex,

    interner: std::marker::PhantomData<I>,
}

impl<I: Interner> FlagComputation<I> {
    fn new() -> FlagComputation<I> {
        FlagComputation {
            flags: TypeFlags::empty(),
            outer_exclusive_binder: ty::INNERMOST,
            interner: std::marker::PhantomData,
        }
    }
    pub fn for_const_kind(kind: &ty::ConstKind<I>) -> FlagComputation<I> {
        let mut result = FlagComputation::new();
        result.add_const_kind(kind);
        result
    }
    fn add_flags(&mut self, flags: TypeFlags) {
        self.flags |= flags;
    }

    fn add_bound_var(&mut self, binder: ty::DebruijnIndex) {
        let exclusive_binder = binder.shifted_in(1);
        self.add_exclusive_binder(exclusive_binder);
    }

    fn add_exclusive_binder(&mut self, exclusive_binder: ty::DebruijnIndex) {
        self.outer_exclusive_binder = self.outer_exclusive_binder.max(exclusive_binder);
    }
    fn add_ty(&mut self, ty: I::Ty) {
        self.add_flags(ty.flags());
        self.add_exclusive_binder(ty.outer_exclusive_binder());
    }
    fn add_region(&mut self, r: Region<I>) {
        self.add_flags(r.flags());
        if let ty::ReBound(ty::BoundVarIndexKind::Bound(debruijn), _) = r.kind() {
            self.add_bound_var(debruijn);
        }
    }

    fn add_const(&mut self, c: Const<I>) {
        self.add_flags(c.flags());
        self.add_exclusive_binder(c.outer_exclusive_binder());
    }

    fn add_const_kind(&mut self, c: &ty::ConstKind<I>) {
        match *c {
            ty::ConstKind::Alias(is_rigid, alias_const) => {
                self.add_is_rigid(is_rigid);
                self.add_args(alias_const.args.as_slice());
                self.add_flags(TypeFlags::HAS_CONST_ALIAS);
            }
            ty::ConstKind::Infer(infer) => match infer {
                ty::InferConst::Fresh(_) => self.add_flags(TypeFlags::HAS_CT_FRESH),
                ty::InferConst::Var(_) => self.add_flags(TypeFlags::HAS_CT_INFER),
            },
            ty::ConstKind::Bound(ty::BoundVarIndexKind::Bound(debruijn), _) => {
                self.add_bound_var(debruijn);
                self.add_flags(TypeFlags::HAS_CT_BOUND);
            }
            ty::ConstKind::Bound(ty::BoundVarIndexKind::Canonical, _) => {
                self.add_flags(TypeFlags::HAS_CT_BOUND);
                self.add_flags(TypeFlags::HAS_CANONICAL_BOUND);
            }
            ty::ConstKind::Param(_) => {
                self.add_flags(TypeFlags::HAS_CT_PARAM);
            }
            ty::ConstKind::Placeholder(_) => {
                self.add_flags(TypeFlags::HAS_CT_PLACEHOLDER);
            }
            ty::ConstKind::Value(cv) => {
                self.add_ty(cv.ty());
                match cv.valtree().kind() {
                    ty::ValTreeKind::Leaf(_) => (),
                    ty::ValTreeKind::Branch(cts) => {
                        for ct in cts.iter() {
                            self.add_const(ct);
                        }
                    }
                }
            }
            ty::ConstKind::Expr(e) => self.add_args(e.args().as_slice()),
            ty::ConstKind::Error(_) => self.add_flags(TypeFlags::HAS_NON_REGION_ERROR),
        }
    }

    fn add_args(&mut self, args: &[I::GenericArg]) {
        for arg in args {
            match arg.kind() {
                ty::GenericArgKind::Type(ty) => self.add_ty(ty),
                ty::GenericArgKind::Lifetime(lt) => self.add_region(lt),
                ty::GenericArgKind::Const(ct) => self.add_const(ct),
            }
        }
    }
    fn add_is_rigid(&mut self, is_rigid: ty::IsRigid) {
        match is_rigid {
            ty::IsRigid::Yes => self.add_flags(TypeFlags::HAS_RIGID_ALIAS),
            ty::IsRigid::No => self.add_flags(TypeFlags::HAS_NON_RIGID_ALIAS),
        }
    }`;
const computation=`import {TypeFlags,ty,Interner,Region,Const,std} from "./flags.values"
export class FlagComputation<I extends Interner>{
    flags:TypeFlags
    outer_exclusive_binder:ty.DebruijnIndex
    private readonly interner:std.marker.PhantomData<I>
    private constructor(){
        this.flags=TypeFlags.empty()
        this.outer_exclusive_binder=ty.INNERMOST
        this.interner=std.marker.PhantomData
    }
    static for_const_kind<I extends Interner>(kind:ty.ConstKind<I>):FlagComputation<I>{
        let result=new FlagComputation<I>()
        result.#add_const_kind(kind)
        return result
    }
    #add_flags(flags:TypeFlags){
        let self=this
        self.flags|=flags
    }
    #add_bound_var(binder:ty.DebruijnIndex){
        let self=this
        let exclusive_binder=binder.shifted_in(1)
        self.#add_exclusive_binder(exclusive_binder)
    }
    #add_exclusive_binder(exclusive_binder:ty.DebruijnIndex){
        let self=this
        self.outer_exclusive_binder=self.outer_exclusive_binder.max(exclusive_binder)
    }
    #add_ty(ty:I["Ty"]){
        let self=this
        self.#add_flags(ty.flags())
        self.#add_exclusive_binder(ty.outer_exclusive_binder())
    }
    #add_region(r:Region){
        let self=this
        self.#add_flags(r.flags())
        let debruijn=ty.ReBound(r.kind(),ty.BoundVarIndexKind.Bound)
        if(debruijn)self.#add_bound_var(debruijn)
    }
    #add_const(c:Const){
        let self=this
        self.#add_flags(c.flags())
        self.#add_exclusive_binder(c.outer_exclusive_binder())
    }
    #add_const_kind(c:ty.ConstKind<I>){
        let self=this
        ty.match(c,{
            Alias:([is_rigid,alias_const])=>{
                self.#add_is_rigid(is_rigid)
                self.#add_args(alias_const.args.as_slice())
                self.#add_flags(TypeFlags.HAS_CONST_ALIAS)
            },
            Infer:infer=>{
                switch(infer.tag){
                    case ty.InferConst.Fresh:return self.#add_flags(TypeFlags.HAS_CT_FRESH)
                    case ty.InferConst.Var:return self.#add_flags(TypeFlags.HAS_CT_INFER)
                }
            },
            Bound:index=>ty.BoundVarIndexKind.match(index,{
                Bound:debruijn=>{
                    self.#add_bound_var(ty.index(debruijn.i))
                    self.#add_flags(TypeFlags.HAS_CT_BOUND)
                },
                Canonical:()=>{
                    self.#add_flags(TypeFlags.HAS_CT_BOUND)
                    self.#add_flags(TypeFlags.HAS_CANONICAL_BOUND)
                }
            }),
            Param:()=>self.#add_flags(TypeFlags.HAS_CT_PARAM),
            Placeholder:()=>self.#add_flags(TypeFlags.HAS_CT_PLACEHOLDER),
            Value:cv=>{
                self.#add_ty(cv.ty)
                ty.ValTreeKind.match<I>(cv.valtree.kind(),{
                    Leaf:()=>{},
                    Branch:cts=>{
                        for(let ct of cts.iter()){
                            self.#add_const(ct)
                        }
                    }
                })
            },
            Expr:e=>self.#add_args(e.args().as_slice()),
            Error:()=>self.#add_flags(TypeFlags.HAS_NON_REGION_ERROR)
        })
    }
    #add_args(args:readonly I["GenericArg"][]){
        let self=this
        for(const arg of args){
            let k=arg.kind()
            switch(k.tag){
                case ty.GenericArgKind.Type:self.#add_ty(k.ty);break
                case ty.GenericArgKind.Lifetime:self.#add_region(k.lt);break
                case ty.GenericArgKind.Const:self.#add_const(k.ct)
            }
        }
    }
    #add_is_rigid(is_rigid:ty.IsRigid){
        let self=this
        switch(Number(is_rigid)){
            case ty.IsRigid.Yes:return self.#add_flags(TypeFlags.HAS_RIGID_ALIAS)
            case ty.IsRigid.No:return self.#add_flags(TypeFlags.HAS_NON_RIGID_ALIAS)
        }
    }
}
`;

export function patternFlagInputs(ctx:RecordIndex,checked:boolean){
  const s=ctx.scope;
  const root=definition(s,"ir::DebruijnIndex","struct","rustc_type_ir");
  const flags=definition(s,"FlagComputation","struct",root.id+"::flags");
  const c=definition(s,"ir::ConstKind","enum",root.id+"::const_kind");
  const f=definition(s,"Flags","trait",root.id+"::visit");
  signature(f,"pub trait Flags{fn flags(&self)->TypeFlags;fn outer_exclusive_binder(&self)->ty::DebruijnIndex;}");
  definition(s,"ir::TypeFlags","struct",flags.id);
  definition(flags,"ty::ConstKind","enum",c.id);
  definition(flags,"ty::DebruijnIndex","struct",root.id);
  definition(s,"ir::Interner","trait",root.id+"::interner");
  const bound=definition(s,"ir::BoundVarIndexKind","enum",root.id+"::binder");
  signature(bound,"pub enum BoundVarIndexKind{Bound(DebruijnIndex),Canonical,}");
  const generic=definition(s,"ir::GenericArgKind","enum",root.id+"::generic_arg");
  signature(generic,"pub enum GenericArgKind<I:Interner>{Lifetime(Region<I>),Type(I::Ty),Const(Const<I>),}");
  const rigid=definition(s,"ir::IsRigid","enum",root.id+"::ty_kind");
  signature(rigid,"pub enum IsRigid{Yes,No,}");
  signature(rigid,"Char,Int(IntTy),Uint(UintTy),");
  const region=definition(s,"ir::RegionKind","enum",root.id+"::region_kind");
  signature(region,"pub enum RegionKind<I:Interner>{ReEarlyParam(I::EarlyParamRegion),ReBound(BoundVarIndexKind,BoundRegion<I>),ReLateParam(LateParamRegion<I>),ReStatic,ReVar(RegionVid),RePlaceholder(PlaceholderRegion<I>),ReErased,ReError(I::ErrorGuaranteed),}");
  signature(c,"pub enum ConstKind<I:Interner>{Param(I::ParamConst),Infer(InferConst),Bound(BoundVarIndexKind,ty::BoundConst<I>),Placeholder(ty::PlaceholderConst<I>),Alias(ty::IsRigid,ty::AliasConst<I>),Value(I::ValueConst),Error(I::ErrorGuaranteed),Expr(I::ExprConst),}");
  signature(c,"pub enum InferConst{Var(ConstVid),Fresh(u32),}");
  signature(c,"pub enum ValTreeKind<I:Interner>{Leaf(I::ScalarInt),Branch(I::Consts),}");
  const raw=ctx.load(c);
  need(raw?.includes("export type ConstKind<")&&raw.includes("export type ValTreeKind<"),"constant kind provider");
  const inherent=definition(s,"ir::inherent::IntoKind","trait",root.id+"::inherent");
  for(const syntax of ["pub trait IntoKind{type Kind;fn kind(self)->Self::Kind;}","fn args(self)->I::GenericArgs;",
      "fn as_slice(&self)->&[Self::Item];","fn iter(self)->Self::IntoIter;"])signature(inherent,syntax);
  const constants=definition(s,"ir::Const","struct",root.id+"::sty::consts");
  signature(constants,"pub fn kind(self)->ConstKind<I>{*self.0.get()}");
  signature(constants,"pub fn try_to_value(self)->Option<I::ValueConst>{match self.kind(){ConstKind::Value(cv)=>Some(cv),_=>None,}}");
  signature(constants,"impl<I:Interner>Flags for Const<I>{fn flags(&self)->TypeFlags{self.0.get().flags}fn outer_exclusive_binder(&self)->DebruijnIndex{self.0.get().outer_exclusive_binder}}");
  const value=definition(s,"ty::Value","struct","rustc_middle::ty::consts::valtree");
  signature(value,"pub struct Value<'tcx>{pub ty:Ty<'tcx>,pub valtree:ValTree<'tcx>,}");
  signature(value,"fn ty(self)->Ty<'tcx>{self.ty}fn valtree(self)->ValTree<'tcx>{self.valtree}");
  signature(value,'pub fn to_leaf(self)->ScalarInt{match &**self.valtree{ValTreeKind::Leaf(s)=>*s,ValTreeKind::Branch(..)=>bug!("expected leaf, got {:?}",self),}}');
  const scalar=definition(s,"ty::ScalarInt","struct","rustc_middle::ty::consts::int");
  signature(scalar,"pub fn size(self)->Size{Size::from_bytes(self.size.get())}");
  signature(scalar,"pub fn truncate_from_uint(i:impl Into<u128>,size:Size)->(Self,bool){let data=i.into();let r=Self::raw(size.truncate(data),size);(r,r.data!=data)}");
  signature(scalar,"pub fn truncate_from_int(i:impl Into<i128>,size:Size)->(Self,bool){let data=i.into();let r=Self::raw(size.truncate(data as u128),size);(r,size.sign_extend(r.data)!=data)}");
  const size=definition(s,"rustc_abi::Size","struct","rustc_abi");
  signature(size,"pub fn signed_int_max(&self)->i128{i128::MAX>>(128-self.bits())}");
  signature(size,"pub fn unsigned_int_max(&self)->u128{u128::MAX>>(128-self.bits())}");
  binderDepth(ctx,root,checked);
  const names=[...new Set(Array.from(computation.matchAll(/TypeFlags\.(\w+)/g),m=>m[1]).filter(n=>n!=="empty"))].sort();
  flagConstants({...ctx,scope:root},"TypeFlags",names);
  const out=checkedFlagComputation(flags.source().tokens);
  checkSimilarity(flags.id+"::for_const_kind",out.rs,out.ts);
  ctx.provide(flags,"values",`import type {Arms} from "@rc2ts/host"
import {TypeFlags as Bits} from "./flags.bits.TypeFlags"
import {DebruijnIndex as Index} from "./lib.binder"
import type {BoundVarIndexKind} from "./lib.dbg"
import type {Interner as Source} from "./const_kind.api"
import type * as source from "./const_kind"
import type {fmt} from "@rc2ts/compat"
export const TypeFlags={empty(){return 0},
    HAS_CANONICAL_BOUND:Bits.HAS_CANONICAL_BOUND,
    HAS_CONST_ALIAS:Bits.HAS_CONST_ALIAS,
    HAS_CT_BOUND:Bits.HAS_CT_BOUND,
    HAS_CT_FRESH:Bits.HAS_CT_FRESH,
    HAS_CT_INFER:Bits.HAS_CT_INFER,
    HAS_CT_PARAM:Bits.HAS_CT_PARAM,
    HAS_CT_PLACEHOLDER:Bits.HAS_CT_PLACEHOLDER,
    HAS_NON_REGION_ERROR:Bits.HAS_NON_REGION_ERROR,
    HAS_NON_RIGID_ALIAS:Bits.HAS_NON_RIGID_ALIAS,
    HAS_RIGID_ALIAS:Bits.HAS_RIGID_ALIAS,
}
export type TypeFlags=number
export class Binder{
    constructor(readonly i:number){new Index(i)}
    index(){return this.i}
    max(other:Binder){return new Binder(Math.max(this.i,other.i))}
    shifted_in(n:number):Binder{return new Binder(new Index(this.i).shifted_in(n).i)}
}
export type TyKind="Int"|"Uint"|"Char"|{tag:string,value:object}
export interface Flags {flags():TypeFlags;outer_exclusive_binder():Binder}
export interface Ty extends Flags{kind():TyKind}
export interface Size{bits():number;signed_int_max():bigint;unsigned_int_max():bigint}
export interface Leaf{size():Size;data:bigint}
export interface Const extends Flags{
    kind():source.ConstKind<Interner>
    try_to_value():Value|null
    fmt(f:fmt.Formatter):fmt.Result
}
export interface Value{
    ty:Ty
    to_leaf():Leaf
    valtree:{kind():source.ValTreeKind<Interner>}
}
type Arg={tag:"Type",ty:Ty}|{tag:"Lifetime",lt:Region}|{tag:"Const",ct:Const}
interface GenericArg{kind():Arg}
type RegionKind={tag:"ReBound",binder:BoundVarIndexKind,value:object}|{tag:"ReEarlyParam"|"ReLateParam"|"ReStatic"|"ReVar"|"RePlaceholder"|"ReErased"|"ReError",value:object|null}
export interface Region{flags():TypeFlags;kind():RegionKind}
export interface Interner extends Source{
    readonly Ty:Ty
    GenericArg:GenericArg
    readonly GenericArgs:Source["GenericArgs"] & {as_slice():readonly GenericArg[]}
    ValueConst:Source["ValueConst"] & Value
    ExprConst:Source["ExprConst"] & {args():Interner["GenericArgs"]}
    Consts:Source["Consts"] & {iter():readonly Const[]}
}
export namespace ty{
    // Pass the alias payload as one typed pair. The bound arm still
    // takes the original two fields (its second parameter is ignored).
    type Cases<I extends Interner,T>=Arms<source.ConstKind<I>,T>
    type Patterns<I extends Interner,T>=Omit<Cases<I,T>,"Alias">&{
        Alias:(v:Parameters<Cases<I,T>["Alias"]>)=>T
    }
    export function match<I extends Interner,T>(self:source.ConstKind<I>,arms:Patterns<I,T>):T{
        if(self.tag==="Param")return arms.Param(self.Param[0])
        if(self.tag==="Infer")return arms.Infer(self.Infer[0])
        if(self.tag==="Bound")return arms.Bound(self.Bound[0], self.Bound[1])
        if(self.tag==="Placeholder")return arms.Placeholder(self.Placeholder[0])
        if(self.tag==="Alias")return arms.Alias(self.Alias)
        if(self.tag==="Value")return arms.Value(self.Value[0])
        if(self.tag==="Error")return arms.Error(self.Error[0])
        if(self.tag==="Expr")return arms.Expr(self.Expr[0])
        throw TypeError("invalid constant variant")
        }
    export const IsRigid={Yes:0,No:1} as const
    export const InferConst={Var:"Var",Fresh:"Fresh"} as const
    export const GenericArgKind={Type:"Type",Lifetime:"Lifetime",Const:"Const"} as const
    export const ValTreeKind={
        Leaf:"Leaf",Branch:"Branch",
        match<I extends Interner>(value:source.ValTreeKind<I>,arms:{Leaf:()=>void;Branch:(cts:I["Consts"])=>void}){
            if(value.tag==="Leaf")return arms.Leaf()
            return arms.Branch(value.tree)
        }
    } as const
    export type ConstKind<I extends Interner>=source.ConstKind<I>
    export type IsRigid=0|1
    export type DebruijnIndex=Binder
    export const INNERMOST=new Binder(0)
    export function ReBound(r:RegionKind,tag:0){
        return r.tag==="ReBound"&&r.binder.tag===tag?new Binder(r.binder.debruijn.i):null
    }
    export const BoundVarIndexKind={
        Bound:0,Canonical:1,
        match(value:BoundVarIndexKind,arms:{Bound:(b:{readonly i:number})=>void;Canonical:()=>void}){
            if("debruijn" in value)return arms.Bound(value.debruijn)
            return arms.Canonical()
        }
    } as const
    export function index(n:number){return new Binder(n)}
}
export namespace std {
    export namespace marker {
        export type PhantomData<I>=null
        export const PhantomData=null
    }
}
`);
  ctx.provide(flags,"constant",computation);
  return {constant:ctx.relative(flags,"constant"),values:ctx.relative(flags,"values")};
}

export function checkedFlagComputation(tokens:string[]){
  const [header,...methods]=source.split(/\n(?=    (?:pub )?fn )/);
  const head=rustTokens(header);
  const record=tokens.findIndex((t,i)=>t===head[0]&&head.every((v,j)=>v===tokens[i+j]));
  need(record>=0,"flag record and impl");
  const body=record+head.length-1, end=itemEnd(tokens,body)-1;
  let at=body+1;
  for(const method of methods){
    const row=rustTokens(method);
    // Only whole, direct impl items qualify. A local function inside another
    // method or an extra qualifier must not satisfy the projection.
    let found=false;
    while(at<end){
      const next=itemEnd(tokens,at);
      need(next>at&&next<=end,"flag impl item");
      found=next-at===row.length&&row.every((v,j)=>v===tokens[at+j]);
      at=next;
      if(found)break;
    }
    need(found,"flag method "+method.split("\n")[0]);
  }
  return {rs:source+"}",ts:computation};
}
