// The enum tags and ordered field shapes come from the same definitions as
// the target receivers. Register sizes are the translated Size class, so an
// arithmetic overflow and a failed layout classification remain distinct.
import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {parts} from "./item-syntax";
import {bind} from "./choice-head";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

export function aggregateInputs(ctx:RecordIndex,name:string,error:string,method:string){
  const s=ctx.scope;
  const abi=definition(s,"Size","struct","rustc_abi");
  const layout=definition(s,"TyAndLayout","struct","rustc_abi::layout::ty");
  definition(s,"TyAbiInterface","trait",layout.id);
  for(const [id,expected] of [
      ["BackendRepr","Scalar,ScalarPair,SimdScalableVector,SimdVector,Memory"],
      ["FieldsShape","Primitive,Union,Array,Arbitrary"],["Variants","Empty,Single,Multiple"]
  ]){
    definition(s,id,"enum",abi.id);
    const d=abi.source().items.get(id)!;
    const keys=parts(d.row.slice(d.row.indexOf("{")+1,-1),true).map(v=>v[0]);
    need(keys.join(",")===expected,"unexpected layout variants");
  }
  for(const pattern of ["pub fields:FieldsShape<FieldIdx>,","pub size:Size,","pub variants:Variants<FieldIdx,VariantIdx>,",
    "pub backend_repr:BackendRepr,","pub trivial_abi:bool,","pub fn primitive(&self)->Primitive{","pub fn is_zst(&self)->bool{",
    "pub fn count(&self)->usize{","FieldsShape::Array{count,..}=>count.try_into().unwrap(),","pub fn offset(&self,i:usize)->Size{","pub fn bytes(self)->u64{","impl Add for Size{",
    "Memory{sized:bool,}","Scalar(Scalar),","Array{stride:Size,count:u64}"])signature(abi,pattern);
  signature(layout,"pub fn for_variant<C>(self,cx:&C,variant_index:VariantIdx)->Self where Ty:TyAbiInterface<'a,C>,{Ty::ty_and_layout_for_variant(self,cx,variant_index)}");
  signature(layout,"pub fn field<C>(self,cx:&C,i:usize)->Self where Ty:TyAbiInterface<'a,C>,{Ty::ty_and_layout_field(self,cx,i)}");
  for(const k of ["Ok","Err","Option","Some","None","Result","Copy","assert","assert_eq","assert_ne","unreachable"])
    need(s.prelude(k),"aggregate prelude "+k);
  const reg=s.child("reg");
  need(reg&&s.find(["Reg"])?.owner===reg&&s.find(["RegKind"])?.owner===reg,"register provider");
  signature(reg,"#[derive(Copy,Clone,PartialEq,Eq,Hash,Debug)]pub struct Reg{pub kind:RegKind,pub size:Size,}");
  signature(reg,"#[derive(Copy,Clone,PartialEq,Eq,Hash,Debug)]pub enum RegKind{");
  const full=ctx.load(reg);
  need(full?.includes("export interface Reg {")&&full.includes("from_primitive(primitive: Primitive): RegKind")&&
    full.includes('from "@/rustc_abi/scalars"'),"register primitive lowering");
  ctx.link(reg);
  const path=ctx.relative(reg);
  const brand=ctx.typeImport(s,["crate",name],true);
  need(ctx.typeImport(s,["crate",error],true)===brand&&s.find(["crate",name])?.owner===s&&s.find(["crate",error])?.owner===s,"aggregate brand");
  const stem=basename(s.file,".rs");
  const tags=["BackendRepr","FieldsShape","Variants"].map(id=>variantTags(abi,id)).join("\n");
  ctx.provide(s,"api",`import {Reg,RegKind} from "${path}"
import {Primitive,Size} from "@/rustc_abi/scalars"
import type {${error} as E,${name} as A} from "${brand}"
import type {${name},${error}} from "./${stem}"
import type {Result} from "@rc2ts/compat"
export {Reg,RegKind,Size}
export {Some,None,Option,type Result,Err,Ok,span,assert,unreachable} from "@rc2ts/compat"
declare module "./${stem}" {
    interface ${name} extends A {}
}
${tags}
type Scalar={primitive():Primitive}
export type Backend={tag:BackendRepr.Scalar;data:Scalar}|{tag:BackendRepr.SimdVector;element:Scalar}
    |{tag:BackendRepr.Memory;sized:boolean}|{tag:BackendRepr.SimdScalableVector|BackendRepr.ScalarPair};
export type Tags={kind:Variants.Multiple;variants:{indices():Iterable<number>}}|{kind:Variants.Empty|Variants.Single}
export interface TyAbiInterface<C>{
    ty_and_layout_field(layout:TyAndLayout<this,C>,cx:C,i:number):TyAndLayout<this,C>;
    ty_and_layout_for_variant(layout:TyAndLayout<this,C>,cx:C,i:number):TyAndLayout<this,C>;
}
export interface TyAndLayout<Ty,C>{
    ty:Ty;
    fields:{tag:FieldsShape;count():number;offset(i:number):Size};
    variants:Tags;
    backend_repr:Backend;
    trivial_abi:boolean;
    size:Size;
    field(cx:C,i:number):this;
    for_variant(cx:C,i:number):this;
    is_zst():boolean;
    ${method}(cx:C):Result<${name},${error}>;
}
export function reg_eq(a:Reg,b:Reg){
    return eq(a.size,b.size)&&Bun.deepEquals(a.kind,b.kind,true);
}
export function eq(x:Size,y:Size){return x.bytes()===y.bytes()}
export function max(x:Size,y:Size){return x.bytes()>y.bytes()?x:y}
export function assert_eq(x:Size,y:Size){if(!eq(x,y))throw Error("size mismatch")}
export function assert_ne(x:Size,y:Size){if(eq(x,y))throw Error("unexpected size")}

// The sole error variant is a unit. Keep the control transfer private
// and distinct from any thrown Rust panic or client-supplied exception.
export interface Unit extends E {}
const stop=Symbol("propagate");
export class Unit{static get stop(){return stop}}
export function Try<T>(result:Result<T,Unit>){if(result.ok)return result.value;throw stop}

// A separate Ok carrier keeps the (aggregate, size) pair out of the
// aggregate result slot during Native AOT's recursive type analysis.
class PairOk<T>{constructor(readonly value:T){} get ok(){return true as const}}
export function pair<T>(value:T){return new PairOk(value)}
export function take<A>(r:Result<A,Unit>){if(!r.ok)throw stop;if(!(r instanceof PairOk))throw TypeError("expected pair");return r.value}
`);
  return stem;
}

// Preserve the existing re-export of each opaque type. The producer
// extends the same brands via the companion API declarations above.
export function aggregateBrand(code:string,scope:()=>RecordScope,name:string){
  if(!code.includes("export {Reg,RegKind}\n"))return false;
  const s=scope();
  if(!code.includes('} from "./'+basename(s.file,".rs")+'.api"\nexport {Reg,RegKind}\n'))return false;
  const d=s.source().items.get(name);
  if(!d)return false;
  const row=d.row.slice(d.start);
  if(bind(row,"struct @unit;"))return code.includes("export const "+name+"=new Unit()\nexport type "+name+"=Unit\n");
  const e=bind(row,"enum @data{@full(Reg),@empty,}");
  return !!e&&code.includes("export class "+name+"{\n    static "+e.full[0]+"(")&&
    code.includes("static get "+e.empty[0]+"(){return new "+name+"(None)}");
}
