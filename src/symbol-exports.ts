import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {instanceNames} from "./instance-names";
import type {Row} from "./item-syntax";
import {variants} from "./record-fields";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// Each payload type has its own slot across all variants. Mixing an ID
// with an arbitrary Ty in the same field would erase AOT's method target.
function factories(row:Row){
  const slots=new Map([
    ["DefId",["id","DefId"]],["GenericArgs<'tcx>",["args","GenericArgs<T>"]],
    ["Ty<'tcx>",["ty","Ty<T>"]],["ty::SymbolName<'tcx>",["name","SymbolName<T>"]],
  ]);
  return [...variants(row)].map(([name,variant])=>{
    const params=new Map<string,string>();
    need(variant.tuple,"tuple export");
    for(const arg of variant.tuple){
      const slot=slots.get(arg.join(""));
      need(slot&&!params.has(slot[0]),"unique export payload");
      params.set(slot[0],slot[1]);
    }
    const inputs=[...params].map(([k,v])=>k+":"+v).join(",");
    const fields=[...slots.values()].map(([k])=>k+":"+(params.has(k)?k:"null")).join(",");
    return "    "+name+(inputs.includes("<T>")?"<T>":"")+"("+inputs+"){return {tag:"+JSON.stringify(name)+" as const,"+fields+"}},";
  });
}
function grammar(items:Row){
  const a=read(items,`#[derive(Eq, PartialEq, Debug, Copy, Clone, TyEncodable, TyDecodable, StableHash)]
pub enum @SymbolExportLevel {
    C,
    Rust,
}
impl @SymbolExportLevel {
    pub fn @is_below_threshold(self, @threshold: @SymbolExportLevel) -> bool {
        @threshold == @SymbolExportLevel::Rust
          || self == @SymbolExportLevel::C
    }
}
#[derive(Eq, PartialEq, Debug, Copy, Clone, Encodable, Decodable, StableHash, Hash)]
pub enum @SymbolExportKind {
    Text,
    Data,
    Tls,
}
#[derive(Eq, PartialEq, Debug, Copy, Clone, TyEncodable, TyDecodable, StableHash)]
pub struct @SymbolExportInfo {
    pub level: @SymbolExportLevel,
    pub kind: @SymbolExportKind,
    pub @used: bool,
    pub @rustc_std_internal_symbol: bool,
}
#[derive(Eq, PartialEq, Debug, Copy, Clone, TyEncodable, TyDecodable, StableHash)]
pub enum ExportedSymbol<'tcx> {
    NonGeneric(DefId),
    Generic(DefId, GenericArgs<'tcx>),
    DropGlue(Ty<'tcx>),
    AsyncDropGlueCtorShim(Ty<'tcx>),
    AsyncDropGlue(DefId, Ty<'tcx>),
    ThreadLocalShim(DefId),
    NoDefId(ty::SymbolName<'tcx>),
}
impl<'tcx> ExportedSymbol<'tcx> {
    pub fn @symbol_name_for_local_instance(&self, tcx: TyCtxt<'tcx>) -> ty::SymbolName<'tcx> {
        match *self {
            ExportedSymbol::NonGeneric(def_id) => tcx.symbol_name(ty::Instance::mono(tcx, def_id)),
            ExportedSymbol::Generic(def_id, args) => {
                tcx.symbol_name(ty::Instance::new_raw(def_id, args))
            }
            ExportedSymbol::DropGlue(ty) => {
                tcx.symbol_name(ty::Instance::resolve_drop_glue(tcx, ty))
            }
            ExportedSymbol::AsyncDropGlueCtorShim(ty) => {
                tcx.symbol_name(ty::Instance::resolve_async_drop_in_place(tcx, ty))
            }
            ExportedSymbol::AsyncDropGlue(def_id, ty) => {
                tcx.symbol_name(ty::Instance::resolve_async_drop_in_place_poll(tcx, def_id, ty))
            }
            ExportedSymbol::ThreadLocalShim(def_id) => tcx.symbol_name(ty::Instance {
                def: ty::InstanceKind::Shim(ty::ShimKind::ThreadLocal(def_id)),
                args: ty::GenericArgs::empty(),
            }),
            ExportedSymbol::NoDefId(symbol_name) => symbol_name,
        }
    }
}
pub fn @metadata_symbol_name(tcx: TyCtxt<'_>) -> String {
    format!(
        "rust_metadata_{}_{:08x}",
        tcx.crate_name(LOCAL_CRATE),
        tcx.stable_crate_id(LOCAL_CRATE),
    )
}
`);
  const start=items.indexOf("ExportedSymbol");
  const constructors=factories(items.slice(items.indexOf("{",start)+1,items.indexOf("}",start)));
  return {a,constructors};
}
export function symbolExports(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["symbol_name","resolve_async_drop_in_place_poll","stable_crate_id","ThreadLocalShim"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit,constructors}=visitorSource(tokens,grammar);
  const ctx=resolve.recordIndex(),s=ctx.scope;
  distinct([...Object.values(a).map(v=>v[0]),"DefId","LOCAL_CRATE","Ty","TyCtxt","GenericArgs","ExportedSymbol","self","tcx","ty","format","bool"]);
  const inputs=new Set(["rustc_hir::def_id::DefId","rustc_hir::def_id::LOCAL_CRATE","crate::ty","crate::ty::Ty","crate::ty::TyCtxt","crate::ty::GenericArgs"]);
  const macros=new Set(["Decodable","Encodable","StableHash","TyDecodable","TyEncodable"]),specs=new Set<string>();
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1),"export binding");
    if(inputs.delete(u.path.join("::")))continue;
    const dep=resolve.deriveType?.(u);
    need(u.path.join("::")==="rustc_macros::"+u.local&&macros.delete(u.local)&&s.find(u.path)?.owner.id==="rustc_macros"&&
      dep?.name===u.local&&!dep.attribute&&resolve.isDerive?.(u.local,[]),"export derives");
    specs.add(dep.spec);
  }
  need(!d.modules.length&&!inputs.size&&!macros.size&&specs.size===1&&s.prelude("format")&&s.prelude("String")&&s.primitive("bool"),"export names");
  const [spec]=specs,bindings=instanceNames(ctx);
  ctx.provide(s,"api",`import type {Ty,GenericArgs,DefId,SymbolName} from "${bindings.api}";
export {type Ty,type DefId,GenericArgs,type SymbolName,type TyCtxt,InstanceKind,ShimKind} from "${bindings.api}";
export {Instance} from "${bindings.spec}";
export type Variant<F extends Record<string,unknown[]>>={
  [K in keyof F]:{tag:K}&(
    F[K] extends [DefId,infer B]?B extends GenericArgs<unknown>?{id:DefId,args:B}:{id:DefId,ty:B}:
    F[K] extends [DefId]?{id:DefId}:
    F[K] extends [infer A]?A extends SymbolName<unknown>?{name:A}:{ty:A}:never)
}[keyof F];
export type bool=boolean;
export const LOCAL_CRATE=0;
export const ExportedSymbol={
${constructors.join("\n")}
};
export function format(pattern:string,name:string,id:bigint){
    if(id<0n||id>0xffff_ffff_ffff_ffffn)throw RangeError("invalid Hash64");
    const hex=id.toString(16).padStart(8,"0");
    return pattern.replace("{:08x}",()=>hex).replace("{}",()=>name);
}
export {Shim} from "${bindings.api}";
`);
  const api=ctx.relative(s,"api");
  return notes(0,"use")+emit`import {DefId,LOCAL_CRATE} from "${api}";
import type {Decodable,Encodable,StableHash,TyDecodable,TyEncodable} from "${spec}";
import * as ty from "${api}";
import {GenericArgs,Ty,TyCtxt,format,bool} from "${api}";
${notes(0,"enum","SymbolExportLevel")}export enum @SymbolExportLevel{
    C,
    Rust,
}
export function @is_below_threshold(self:@SymbolExportLevel,@threshold:@SymbolExportLevel):bool{
${notes(4,"||")}    return @threshold===@SymbolExportLevel.Rust||self===@SymbolExportLevel.C
}
${notes(0,"enum","SymbolExportKind")}export enum @SymbolExportKind{
    Text,
    Data,
    Tls,
}
${notes(0,"struct","SymbolExportInfo")}export interface @SymbolExportInfo{
    level:@SymbolExportLevel,
    kind:@SymbolExportKind,
${notes(4,"used",":")}    @used:bool,
${notes(4,"rustc_std_internal_symbol",":")}    @rustc_std_internal_symbol:bool,
}
export type ExportedSymbol<tcx>=ty.Variant<{
    NonGeneric:[DefId],
    Generic:[DefId,GenericArgs<tcx>],
    DropGlue:[Ty<tcx>],
    AsyncDropGlueCtorShim:[Ty<tcx>],
    AsyncDropGlue:[DefId,Ty<tcx>],
    ThreadLocalShim:[DefId],
    NoDefId:[ty.SymbolName<tcx>],
}>
export const ExportedSymbol=ty.ExportedSymbol;
${notes(0,"fn","symbol_name_for_local_instance")}export function @symbol_name_for_local_instance<tcx>(self:ExportedSymbol<tcx>,tcx:TyCtxt<tcx>):ty.SymbolName<tcx>{
    switch(self.tag){
        case "NonGeneric":return tcx.symbol_name(ty.Instance.mono(tcx,self.id));
        case "Generic":{
            return tcx.symbol_name(ty.Instance.new_raw(self.id,self.args))
        }
        case "DropGlue":{
            return tcx.symbol_name(ty.Instance.resolve_drop_glue(tcx,self.ty))
        }
        case "AsyncDropGlueCtorShim":{
            return tcx.symbol_name(ty.Instance.resolve_async_drop_in_place(tcx,self.ty))
        }
        case "AsyncDropGlue":{
            return tcx.symbol_name(ty.Instance.resolve_async_drop_in_place_poll(tcx,self.id,self.ty))
        }
        case "ThreadLocalShim":return tcx.symbol_name(new ty.Shim(
            ty.InstanceKind.Shim(ty.ShimKind.ThreadLocal(self.id)),
            ty.GenericArgs.empty(),
        ));
        case "NoDefId":return self.name;
    }
}
export function @metadata_symbol_name(tcx:TyCtxt<unknown>):string{
    return format("rust_metadata_{}_{:08x}",tcx.crate_name(LOCAL_CRATE),tcx.stable_crate_id(LOCAL_CRATE))
}`+"\n"+notes(0);
}
