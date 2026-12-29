import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {extension} from "./place-extension";
import {inside,read} from "./choice-head";
import {parts} from "./item-syntax";
import {itemEnd} from "./rust";
import {members} from "./receiver-types";
import {matchArms} from "./fragment";
import {typeName} from "./record-fields";
import {writeNames} from "./debug-name-writer";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";
import type {RecordIndex,RecordScope} from "./record-index";

// Keep the existing numeric ABI enums. A borrowed extension receiver
// attaches the method without modifying global Number.prototype.
function integerReceiver(ctx:RecordIndex,layout:RecordScope,tcx:RecordScope){
    extension(layout,"extension");
    const seq=layout.source().tokens.filter(t=>!t.startsWith("//"));
    const i=seq.indexOf("IntegerExt")-6;
    const raw=seq.slice(i,itemEnd(seq,seq.indexOf("impl",i)));
    const a=read(raw,"#[extension(pub trait IntegerExt)] impl abi::Integer @@methods");
    const m=Array.from(members(a.methods,0)).find(d=>d.row[d.start+1]==="to_ty");
    need(m,"integer conversion");
    const b=read(m.row.slice(m.start),`
        fn to_ty<'tcx>(&self,tcx:TyCtxt<'tcx>,signedness:Signedness)->Ty<'tcx>{
            use abi::Integer::@@keys;
            match(*self,signedness) @@arms
        }`);
    const keys=parts(inside(b.keys)).map(k=>typeName(read(k,"@v").v[0]));
    need(keys.join(",")==="I8,I16,I32,I64,I128","integer cases");
    const fields=new Set<string>(),expected=new Set(keys.flatMap(k=>["Unsigned","Signed"].map(s=>k+s)));
    const rows=matchArms(inside(b.arms)).map(({pattern,value})=>{
        const p=read(pattern,"(@k,Signedness::@sign)"),k=p.k[0],sign=p.sign[0];
        const field=typeName(read(value,"tcx.types.@field").field[0]);
        need(expected.delete(k+sign),"integer pattern");
        signature(tcx,"pub "+field+":Ty<'tcx>,");
        fields.add(field);
        return "            m("+k+",Signedness."+sign+") ? tcx.types."+field+" :";
    });
    need(!expected.size,"incomplete integer type table");
    const api="./"+basename(layout.file,".rs")+".tags";
    const code=`import {unreachable,Integer,Signedness,type TyCtxt,type Ty} from "${api}";
export function IntegerExt(self:Integer){
    return {
        to_ty<tcx>(tcx:TyCtxt<tcx>,signedness:Signedness):Ty<tcx>{
            const {${keys.join(",")}}=Integer;
            const m=(i:Integer,s:Signedness)=>self===i&&signedness===s;
            return (
${rows.map(r=>"    "+r).join("\n")}
                unreachable()
            );
        }
    };
}
`;
    checkSimilarity(layout.id+"::IntegerExt",raw.slice(0,raw.indexOf("{")+1).concat(m.row,"}").join(" "),code);
    const path=ctx.provide(layout,"integer",code);
    return {path,fields:[...fields].map(k=>"        "+k+": Ty<tcx>;").join("\n")};
}

function checkLayout(s:RecordScope,abi:RecordScope,layout:RecordScope){
    const a=abi.child("layout")?.child("ty");
    signature(a,"pub struct TyAndLayout<'a,Ty>{pub ty:Ty,pub layout:Layout<'a>,}");
    signature(a,"pub fn variants(self)->&'a Variants<FieldIdx,VariantIdx>");
    signature(a,"impl<'a,Ty:fmt::Display> fmt::Debug for TyAndLayout<'a,Ty>");
    for(const head of [
        "pub enum Integer{I8,I16,I32,I64,I128,}","pub enum Signedness{Unsigned,Signed,}",
        "pub enum Primitive{Bool,Int(Integer,Signedness),Float(Float),Pointer(AddressSpace),}",
        "pub fn primitive(&self)->Primitive","pub fn ptr_sized_integer(&self)->Integer",
        "pub fn bits(self)->u64","pub fn bytes(self)->u64","pub fn from_size(size:Size)->Result<Self,String>",
        "tag:Scalar,tag_encoding:TagEncoding<VariantIdx>,","pub size:Size,",
    ])signature(abi,head);
    signature(layout,"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
    signature(layout,"#[extension(pub trait PrimitiveExt)] impl Primitive{#[inline]fn to_ty<'tcx>(&self,tcx:TyCtxt<'tcx>)->Ty<'tcx>");
    const ty=definition(s,"Ty","struct","rustc_middle::ty");
    signature(ty.child("util"),"pub fn primitive_size(self,tcx:TyCtxt<'tcx>)->Size");
    signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
    const adt=ty.child("adt");
    signature(adt,"pub fn variants(self)->&'tcx IndexSlice<VariantIdx,VariantDef>");
    signature(adt,"pub fn is_enum(self)->bool");
    signature(adt,"pub fn all_fields(self)->impl Iterator<Item=&'tcx FieldDef>+Clone");
    const sty=ty.child("sty");need(sty,"kind provider");
    const types=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
    signature(types,"Adt(I::AdtDef,I::GenericArgs),");
    signature(types,"Coroutine(I::CoroutineId,I::GenericArgs),");
    return variantTags(types,"TyKind","ty");
}

export function enumDebugInputs(ctx:RecordIndex,name:string){
    const s=ctx.scope,abi=definition(s,"Integer","enum","rustc_abi");
    for(const key of ["Signedness","Primitive","Variants","TagEncoding"])definition(s,key,"enum",abi.id);
    definition(s,"Size","struct",abi.id);
    const layout=definition(s,"TyAndLayout","type","rustc_middle::ty::layout");
    for(const key of ["IntegerExt","PrimitiveExt"])definition(s,key,"trait",layout.id);
    const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
    signature(tcx,"pub types:CommonTypes<'tcx>,");
    const names=s.child(name);need(names&&names.parent?.()===s,"type names module");
    const tags=checkLayout(s,abi,layout);
    const {path,fields}=integerReceiver(ctx,layout,tcx);
    const reg=abi.child("callconv")?.child("reg");
    need(reg&&ctx.load(reg)?.includes('from "@/rustc_abi/scalars"'),"scalar provider");ctx.link(reg);
    const naming=writeNames(ctx,names);
    const types=ctx.provide(layout,"tags",`import {Integer,Signedness,Size} from "@/rustc_abi/scalars";
export {Integer,Signedness};
export {unreachable} from "@rc2ts/compat";
${tags}
interface AdtDef {
    is_enum(): boolean;
    variants(): {len():number};
    all_fields(): {count():number};
}
export interface Ty<tcx>{
    kind(): readonly [ty.Adt,AdtDef]|readonly [Exclude<ty,ty.Adt>];
    primitive_size(tcx:TyCtxt<tcx>):Size;
}
export interface TyCtxt<tcx>{
    types:{
${fields}
    };
    data_layout:{ptr_sized_integer():Integer};
}
`);
    ctx.provide(s,"api",`import {Integer as Int,Size,type Float} from "@/rustc_abi/scalars";
import {IntegerImpl} from "@rc2ts/host";
import type {fmt} from "@rc2ts/compat";
import * as ${name} from "${naming}";
import type {TyCtxt as Types,Ty} from "${types}";
export {${name},type Ty};
export {ty} from "${types}";
export {IntegerExt} from "${path}";
export {Signedness,Float_size,Size} from "@/rustc_abi/scalars";
export {assert,bug,debug_value as debug,type Option,Some,None,unwrap,type bool} from "@rc2ts/compat";
export const Integer={I8:Int.I8,from_size:IntegerImpl.from_size};
export const Primitive={Bool:"Bool",Int:"Int",Float:"Float",Pointer:"Pointer"} as const;
${variantTags(abi,"TagEncoding")}
${variantTags(abi,"Variants")}
export interface TyCtxt<tcx> extends Types<tcx>,${name}.TyCtxt{}
interface Scalar<tcx>{
    primitive():({p:"Bool"|"Pointer";t?:never}|{p:"Int";t:Int}|{p:"Float";t:Float})
        & {to_ty(tcx:TyCtxt<tcx>):Ty<tcx>};
}
export interface TyAndLayout<tcx>{
    ty:Ty<tcx>;
    size:Size;
    layout:{
        variants():{v:Variants.Empty|Variants.Single;tag?:never;tag_encoding?:never}
            |{v:Variants.Multiple;tag_encoding:TagEncoding;tag:Scalar<tcx>};
    };
    fmt(f:fmt.Formatter):fmt.Result;
}
`);
    return ctx.relative(s,"api");
}
