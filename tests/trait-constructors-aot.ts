import type {
  Error as ConstructionError, Prov, Allocation, Traits, CrateItem, AdtDef, ForeignModuleDef,
  ForeignDef, FnDef, ClosureDef, CoroutineDef, CoroutineClosureDef, AliasDef, ParamDef,
  BrNamedDef, TraitDef, GenericDef, ConstDef, ImplDef, RegionDef, CoroutineWitnessDef,
  AssocDef, OpaqueDef, StaticDef,
} from "../output/rustc_public_bridge/src/bridge";
import type {Bridge,Tables,rustc_middle} from "../output/rustc_public_bridge/src/lib.Bridge.input";
import type {CompilerCtxt} from "../output/rustc_public_bridge/src/context/mod.CompilerCtxt.input";

type DefId={did:number};
type AllocId={aid:number};
type B=Bridge & { DefId:DefId; AllocId:AllocId };
type Named=[
  CrateItem<B,number>, AdtDef<B,number>, ForeignModuleDef<B,number>, ForeignDef<B,number>,
  FnDef<B,number>, ClosureDef<B,number>, CoroutineDef<B,number>, CoroutineClosureDef<B,number>,
  AliasDef<B,number>, ParamDef<B,number>, BrNamedDef<B,number>, TraitDef<B,number>,
  GenericDef<B,number>, ConstDef<B,number>, ImplDef<B,number>, RegionDef<B,number>,
  CoroutineWitnessDef<B,number>, AssocDef<B,number>, OpaqueDef<B,number>, StaticDef<B,number>
];
type Check<T extends true>=T;
type Reject<T extends false>=T;
type All=Traits<B,number>;
type Constructors=All[keyof All];
type Params=Parameters<Allocation<B,string>["new"]>;
export type Checks=[
  Check<Named[number] extends Constructors?true:false>,
  Check<Constructors extends {new:(value:DefId)=>number}?true:false>,
  Reject<AllocId extends Parameters<Constructors["new"]>[0]?true:false>,
  Reject<DefId extends Parameters<Prov<B,number>["new"]>[0]?true:false>,
  Reject<{new:(id:DefId)=>string} extends CrateItem<B,number>?true:false>,
  Reject<{DefId:DefId; AllocId:AllocId} extends Bridge?true:false>,
  Reject<string extends Parameters<ConstructionError<string>["from_internal"]>[0]?true:false>,
  Check<Params extends [(number|null)[],[number,rustc_middle.mir.interpret.AllocId][],bigint,
    rustc_middle.mir.Mutability,Tables<unknown,B>,CompilerCtxt<unknown,B>]?true:false>,
  Reject<number extends Params[2]?true:false>,
  Reject<Params[4] extends Params[5]?true:false>,
  Reject<CompilerCtxt<"a",B> extends CompilerCtxt<"b",B>?true:false>
];

export function verify(){
  const ctor:CrateItem<B,number>={new:id=>id.did};
  const traits:All={
    CrateItem:ctor,AdtDef:ctor,ForeignModuleDef:ctor,ForeignDef:ctor,FnDef:ctor,ClosureDef:ctor,
    CoroutineDef:ctor,CoroutineClosureDef:ctor,AliasDef:ctor,ParamDef:ctor,BrNamedDef:ctor,
    TraitDef:ctor,GenericDef:ctor,ConstDef:ctor,ImplDef:ctor,RegionDef:ctor,CoroutineWitnessDef:ctor,
    AssocDef:ctor,OpaqueDef:ctor,StaticDef:ctor,
  };
  const prov:Prov<B,number>={new:id=>id.aid};
  const err:ConstructionError<string>={new:s=>s,from_internal:x=>x.debug(false)};
  if(traits.CrateItem.new({did:37})!==37||traits.StaticDef.new({did:9})!==9||prov.new({aid:6})!==6||
    err.from_internal({debug:pretty=>pretty?"?":"診斷🦀"})!==err.new("診斷🦀"))throw Error("bridge constructor");
}
if(import.meta.main)verify();
