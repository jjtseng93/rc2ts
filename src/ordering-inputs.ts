import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {find,inputMethod,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

// Retain complete projection payloads. Downcasts need intern indices,
// since derived Ord on Symbol differs from alphabetical string order.
export function orderingInputs(ctx:RecordIndex){
  for(const path of ["mem::swap","cmp::Ord","cmp::Ordering"]){
    need(ctx.scope.find(["std",...path.split("::")])?.external==="core::"+path,"standard ordering");
  }
  const s=ctx.scope,syntax=definition(s,"ProjectionElem","enum","rustc_middle::mir::syntax");
  const mir=definition(s,"LocalDecls","type","rustc_middle::mir"),statement=mir.child("statement");
  const ty=definition(s,"Ty","struct","rustc_middle::ty"),sty=ty.child("sty");
  const sym=definition(syntax,"Symbol","struct","rustc_span::symbol");
  const field=find(syntax,"FieldIdx"),variant=find(syntax,"VariantIdx"),abi=field.owner.parent?.();
  need(field.indexMax&&variant.indexMax&&field.owner===variant.owner&&abi?.id==="rustc_abi","checked field indices");
  definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  need(statement&&sty,"operand methods");
  for(const key of ["BinOp","Operand","Local","Ty","TyCtxt"])same(s,key,find(mir,key));
  for(const key of ["Place","Operand","ProjectionElem","BinOp","Local","Ty"])same(mir,key,find(syntax,key));
  signature(mir,"pub type LocalDecls<'tcx>=IndexSlice<Local,LocalDecl<'tcx>>;");
  signature(syntax,"pub struct Place<'tcx>{pub local:Local,pub projection:&'tcx List<PlaceElem<'tcx>>,}");
  signature(syntax,"pub type PlaceElem<'tcx>=ProjectionElem<Local,Ty<'tcx>>;");
  signature(syntax,"pub enum Operand<'tcx>{Copy(Place<'tcx>),Move(Place<'tcx>),Constant(Box<ConstOperand<'tcx>>),RuntimeChecks(RuntimeChecks),}");
  signature(syntax,`pub enum ProjectionElem<V,T>{
    Deref,Field(FieldIdx,T),Index(V),ConstantIndex{offset:u64,min_length:u64,from_end:bool,},
    Subslice{from:u64,to:u64,from_end:bool,},Downcast(Option<Symbol>,VariantIdx),OpaqueCast(T),
    UnwrapUnsafeBinder(T),PhantomDeref,Wrap(PlaceWrapperTy),
  }`);
  signature(syntax,`pub enum BinOp {
    Add,AddUnchecked,AddWithOverflow,Sub,SubUnchecked,SubWithOverflow,Mul,MulUnchecked,MulWithOverflow,
    Div,Rem,BitXor,BitAnd,BitOr,Shl,ShlUnchecked,Shr,ShrUnchecked,Eq,Lt,Le,Ne,Ge,Gt,Cmp,Offset,
  }`);
  signature(sym,"#[derive(Clone,Copy,PartialEq,Eq,PartialOrd,Ord,Hash)]pub struct Symbol(SymbolIndex);");
  signature(sym,"pub fn as_u32(self)->u32{self.0.as_u32()}");
  inputMethod(ctx,statement,"impl<'tcx> Operand<'tcx>",
    "fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->Ty<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  inputMethod(ctx,sty,"impl<'tcx> Ty<'tcx>","fn is_integral(self)->bool");
  const types=(owner:typeof s,...keys:string[])=>{
    const [first,...others]=keys.map(k=>ctx.typeImport(owner,[k],true));
    need(others.every(p=>p===first),"inconsistent input types");
    return first;
  };
  ctx.provide(s,"api",`import {BinOp} from "${ctx.typeImport(s,["BinOp"])}";
import type {Ty,TyCtxt} from "${types(ty,"Ty","TyCtxt")}";
import type {Local,PlaceWrapperTy,LocalDecls} from "${types(mir,"Local","PlaceWrapperTy","LocalDecls")}";
import type {ConstOperand,RuntimeChecks} from "${types(syntax,"ConstOperand","RuntimeChecks")}";
import type {FieldIdx,VariantIdx} from "${types(abi,"FieldIdx","VariantIdx")}";
import type {NamedCases} from "@rc2ts/collections";
import type {u64,bool} from "@rc2ts/compat";
export {BinOp,type Ty,type TyCtxt,type Local,type LocalDecls};
export type {bool,usize} from "@rc2ts/compat";
export type Option<T>=T|null;
export const None=null;
export function Some<T>(v:T){return v;}
export {valueOrder as std,ScalarSlot as Mut,ValueSlot as Ref,ordTriple as tuple,ordPair as pair,chooseValue as choose,matchGroupsOfValues as match} from "@rc2ts/collections";
type Symbol={as_u32():number};
export type Input<V,T>=NamedCases<{
    Deref:[],
    Field:[FieldIdx,T],
    Index:[V],
    ConstantIndex:{offset:u64,min_length:u64,from_end:bool},
    Subslice:{from:u64,to:u64,from_end:bool},
    Downcast:[Option<Symbol>,VariantIdx],
    OpaqueCast:[T],
    UnwrapUnsafeBinder:[T],
    PhantomDeref:[],
    Wrap:[PlaceWrapperTy],
}>;
export const ProjectionElem={Deref:"Deref",Field:"Field",Index:"Index",ConstantIndex:"ConstantIndex",Subslice:"Subslice",Downcast:"Downcast",OpaqueCast:"OpaqueCast",UnwrapUnsafeBinder:"UnwrapUnsafeBinder",PhantomDeref:"PhantomDeref",Wrap:"Wrap"} as const;
export class Slot<V,T>{
    private constructor(readonly raw:Input<V,T>,readonly kind:Input<V,T>["kind"],
        private field:[FieldIdx,T]|null=null,private index:V|null=null,
        private downcast:[Option<Symbol>,VariantIdx]|null=null,
        readonly offset:u64=0n,readonly min_length:u64=0n,readonly from_end=false,
        readonly from:u64=0n,readonly to:u64=0n){}
    // Keep unrelated payloads out of the same Native AOT property slot.
    static typed<V,T>(){
        return {
            Deref(){return new Slot<V,T>({kind:"Deref"},"Deref");},
            Field(i:FieldIdx,ty:T){
                const pair:[FieldIdx,T]=[i,ty];
                return new Slot<V,T>({kind:"Field",Field:pair},"Field",pair);
            },
            Index(i:V){return new Slot<V,T>({kind:"Index",Index:i},"Index",null,i);},
            ConstantIndex(offset:u64,min_length:u64,from_end:boolean){
                return new Slot<V,T>({kind:"ConstantIndex",offset,min_length,from_end},"ConstantIndex",
                    null,null,null,offset,min_length,from_end);
            },
            Subslice(from:u64,to:u64,from_end:boolean){
                return new Slot<V,T>({kind:"Subslice",from,to,from_end},"Subslice",null,null,null,0n,0n,from_end,from,to);
            },
            Downcast(sym:Option<Symbol>,idx:VariantIdx){
                const pair:[Option<Symbol>,VariantIdx]=[sym,idx];
                return new Slot<V,T>({kind:"Downcast",Downcast:pair},"Downcast",null,null,pair);
            },
            OpaqueCast(ty:T){return new Slot<V,T>({kind:"OpaqueCast",OpaqueCast:ty},"OpaqueCast");},
            UnwrapUnsafeBinder(ty:T){return new Slot<V,T>({kind:"UnwrapUnsafeBinder",UnwrapUnsafeBinder:ty},"UnwrapUnsafeBinder");},
            PhantomDeref(){return new Slot<V,T>({kind:"PhantomDeref"},"PhantomDeref");},
            Wrap(ty:PlaceWrapperTy){return new Slot<V,T>({kind:"Wrap",Wrap:ty},"Wrap");},
        };
    }
    get Field(){if(this.field===null)throw Error("not a field");return this.field;}
    get Index(){if(this.index===null)throw Error("not an index");return this.index;}
    get Downcast(){if(this.downcast===null)throw Error("not a downcast");return this.downcast;}
}
export type ProjectionElem<V,T>=Slot<V,T>;
export function is(p:{kind:string},k:string){return p.kind===k;}
type Place<T>={local:Local,projection:readonly ProjectionElem<Local,Ty<T>>[]};
export type RawOperand<T>=({tag:"Copy";place:Place<T>}|{tag:"Move";place:Place<T>}|{tag:"Constant";constant:ConstOperand<T>}|{tag:"RuntimeChecks";checks:RuntimeChecks});
export interface Operand<T>{readonly raw:RawOperand<T>; readonly tag:RawOperand<T>["tag"];readonly place:Place<T>;ty(decls:LocalDecls<T>,tcx:TyCtxt<T>):Ty<T>&{is_integral():bool}};
export const Operand={
    Constant<T>(v:Operand<T>):boolean{return v.tag==="Constant";},
    Copy<T>(v:Operand<T>):boolean{return v.tag==="Copy";},
    Move<T>(v:Operand<T>):boolean{return v.tag==="Move";},
};
`);
  return ctx.relative(s,"api");
}
