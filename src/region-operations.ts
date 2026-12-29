import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {regionBindings} from "./region-bindings";
import {visitorSource} from "./visitor-source";
import type {ResolveUse} from "./use";

function grammar(t:Row){
  return {a:read(t,`pub type Region<'tcx> = IrRegion<TyCtxt<'tcx>>;
pub type RegionKind<'tcx> = IrRegionKind<TyCtxt<'tcx>>;
pub type LateParamRegion<'tcx> = IrLateParamRegion<TyCtxt<'tcx>>;

#[derive(Copy, Clone, PartialEq, Eq, Hash, TyEncodable, TyDecodable)]
#[derive(StableHash)]
pub struct EarlyParamRegion {
    pub index: u32,
    pub name: Symbol,
}

impl EarlyParamRegion {
    #[inline]
    pub fn get_name(&self) -> Option<Symbol> {
        if self.is_named() { Some(self.name) } else { None }
    }

    #[inline]
    pub fn is_named(&self) -> bool {
        self.name != kw::UnderscoreLifetime
    }
}

impl rustc_type_ir::inherent::ParamLike for EarlyParamRegion {
    fn index(self) -> u32 {
        self.index
    }
}

impl<'tcx> rustc_type_ir::inherent::RegionName<TyCtxt<'tcx>> for EarlyParamRegion {
    #[inline]
    fn get_name(&self, @_tcx: TyCtxt<'tcx>) -> Option<Symbol> {
        self.get_name()
    }

    #[inline]
    fn is_named(&self, @_tcx: TyCtxt<'tcx>) -> bool {
        self.is_named()
    }
}

impl std::fmt::Debug for EarlyParamRegion {
    fn fmt(&self, @f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(@f, "{}/#{}", self.name, self.index)
    }
}

#[derive(Clone, PartialEq, Eq, Hash, TyEncodable, TyDecodable, Copy)]
#[derive(StableHash)]
pub enum LateParamRegionKind {
    Anon(u32),

    NamedAnon(u32, Symbol),

    Named(DefId),

    ClosureEnv,
}

impl LateParamRegionKind {
    pub fn @from_bound(@var_: BoundVar, @br: ty::BoundRegionKind<'_>) -> LateParamRegionKind {
        match @br {
            ty::BoundRegionKind::Anon => LateParamRegionKind::Anon(@var_.as_u32()),
            ty::BoundRegionKind::Named(@def_id) => LateParamRegionKind::Named(@def_id),
            ty::BoundRegionKind::ClosureEnv => LateParamRegionKind::ClosureEnv,
            ty::BoundRegionKind::NamedForPrinting(name) => {
                LateParamRegionKind::NamedAnon(@var_.as_u32(), name)
            }
        }
    }

    pub fn is_named(&self, tcx: TyCtxt<'_>) -> bool {
        self.get_name(tcx).is_some()
    }

    pub fn get_name(&self, tcx: TyCtxt<'_>) -> Option<Symbol> {
        match *self {
            LateParamRegionKind::Named(@def_id) => {
                let name = tcx.item_name(@def_id);
                if name != kw::UnderscoreLifetime { Some(name) } else { None }
            }
            LateParamRegionKind::NamedAnon(_, name) => Some(name),
            _ => None,
        }
    }

    pub fn @get_id(&self) -> Option<DefId> {
        match *self {
            LateParamRegionKind::Named(@id) => Some(@id),
            _ => None,
        }
    }
}

impl<'tcx> rustc_type_ir::inherent::RegionName<TyCtxt<'tcx>> for LateParamRegionKind {
    #[inline]
    fn get_name(&self, tcx: TyCtxt<'tcx>) -> Option<Symbol> {
        self.get_name(tcx)
    }

    #[inline]
    fn is_named(&self, tcx: TyCtxt<'tcx>) -> bool {
        self.is_named(tcx)
    }
}

impl<'tcx> rustc_type_ir::inherent::DefIdGetter<TyCtxt<'tcx>> for LateParamRegionKind {
    fn get_def_id(self) -> Option<DefId> {
        self.@get_id()
    }
}

mod size_asserts {
    use rustc_data_structures::static_assert_size;

    use super::*;
    static_assert_size!(RegionKind<'_>, 20);
}`)};
}

export function regionOperations(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["BoundRegionKind","NamedForPrinting","RegionName","DefIdGetter","static_assert_size"].every(n=>tokens.includes(n)))return;
  const {a,d,emit,notes}=visitorSource(tokens,grammar,true);
  if(a.var_[0]==="var")a.var_[0]="var_";
  distinct([...Object.values(a).map(x=>x[0]),"DefId","Symbol","kw","match","tcx","name","self","Some","None","ty","write",
    "LateParamRegionKind","EarlyParamRegion","TyCtxt","get_name","is_named","get_def_id"]);
  const {spec,api}=regionBindings(resolve.recordIndex(),d,resolve);
  return emit`import {DefId} from "${api}"
import {StableHash,TyDecodable,TyEncodable} from "${spec}"
import {Symbol,kw} from "${api}"
export {RegionVid} from "${api}"
import {LateParamRegion as IrLateParamRegion,Region as IrRegion,RegionKind as IrRegionKind,
 ty,BoundVar,TyCtxt,u32,Option,Some,None,bool,std,write,Variant,match,rustc_type_ir} from "${api}"
export type Region<$tcx> = IrRegion<TyCtxt<$tcx>>
export type RegionKind<$tcx> = IrRegionKind<TyCtxt<$tcx>>
export type LateParamRegion<$tcx> = IrLateParamRegion<TyCtxt<$tcx>>
export class EarlyParamRegion{
 constructor(public index:u32,public name:Symbol){}
 public get_name():Option<Symbol>{
   return this.is_named()?Some(this.name):None
 }
${notes(1,"fn","is_named")} public is_named():bool{
   return this.name!==kw.UnderscoreLifetime
 }
}
export const index:rustc_type_ir.inherent.ParamLike<EarlyParamRegion>={
 index(self):u32{
  return self.index
 }
}
export const early=new class implements rustc_type_ir.inherent.RegionName<TyCtxt,EarlyParamRegion>{
 get_name(self:EarlyParamRegion,@_tcx:TyCtxt):Option<Symbol>{
  return self.get_name()
 }
${notes(1,"fn","is_named")} is_named(self:EarlyParamRegion,@_tcx:TyCtxt):bool{
  return self.is_named()
 }
}
export const debug:std.fmt.Debug<EarlyParamRegion>={
 fmt(self,@f:std.fmt.Formatter):std.fmt.Result{
  return write(@f,"{}/#{}",self.name,self.index)
 }
}
${notes(0,"pub","enum")}export class LateParamRegionKind extends Variant<{
${notes(1,"Anon")} Anon:[u32],
${notes(1,"NamedAnon")} NamedAnon:[u32,Symbol],
${notes(1,"Named")} Named:[DefId],
${notes(1,"ClosureEnv")} ClosureEnv:[],
}>{
 public static @from_bound(@var_:BoundVar,@br:ty.BoundRegionKind):LateParamRegionKind{
  return match.bound(@br,
   ty.BoundRegionKind.Anon,()=>LateParamRegionKind.Anon(@var_.as_u32()),
   ty.BoundRegionKind.Named,@def_id=>LateParamRegionKind.Named(@def_id),
   ty.BoundRegionKind.ClosureEnv,()=>LateParamRegionKind.ClosureEnv(),
   ty.BoundRegionKind.NamedForPrinting,name=>LateParamRegionKind.NamedAnon(@var_.as_u32(),name)
  )
 }
 public is_named(tcx:TyCtxt):bool{
  return this.get_name(tcx)!==None
 }
 public get_name(tcx:TyCtxt):Option<Symbol>{
  return match.name(this,
   LateParamRegionKind.tag.Named,@def_id=>{
    let name=tcx.item_name(@def_id)
    return name!==kw.UnderscoreLifetime?Some(name):None
   },
   LateParamRegionKind.tag.NamedAnon,(_,name)=>Some(name),
   ()=>None
  )
 }
 public @get_id():Option<DefId>{
  return match.id(this,LateParamRegionKind.tag.Named,@id=>Some(@id),()=>None)
 }
}
export const late:rustc_type_ir.inherent.RegionName<TyCtxt,LateParamRegionKind>={
 get_name(self,tcx:TyCtxt):Option<Symbol>{
  return self.get_name(tcx)
 },
 is_named(self,tcx:TyCtxt):bool{
  return self.is_named(tcx)
 }
}
export const getter:rustc_type_ir.inherent.DefIdGetter<TyCtxt,LateParamRegionKind>={
 get_def_id(self):Option<DefId>{
  return self.@get_id()
 }
}
${notes(0)}`;
}
