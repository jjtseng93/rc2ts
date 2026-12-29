import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";
import {markedValues} from "./type-visitation";
import type {Directives} from "./use";

// These are views into a borrowed Ty or DefKey. No payload is rebuilt
// from a tag. Only expose fields the matched arms actually inspect.
function schema(owner:RecordScope,name:string){
  const item=owner.source().items.get(name);
  need(item,"variant source "+name);
  const open=item.row.indexOf("{",item.start);
  return variants(item.row.slice(open+1,-1));
}
function kinds(sty:RecordScope,def:RecordScope){
  const enums=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const kinds=schema(enums,"TyKind"),keys=schema(def,"DefPathData");
  const root:string[]=[],named:string[]=[];
  for(const [k,v] of keys){
    need(!v.fields&&(!v.tuple||v.tuple.length===1&&v.tuple[0].join("")==="Symbol"),"definition path variant");
    (v.tuple?named:root).push(JSON.stringify(k));
  }
  need(named.includes('"TypeNs"')&&root.includes('"CrateRoot"'),"type name tags");
  const ids=["Coroutine","CoroutineWitness","CoroutineClosure","Closure","FnDef","Foreign"];
  const groups=[
    ["Bool","Char","Str","Never"],
    ["Int","Uint","Float","Error","Placeholder","Infer","Slice","Tuple","UnsafeBinder","Param","Foreign"],
    ["RawPtr","FnPtr","Dynamic","Alias","Bound","Pat","Array","Adt",...ids.slice(0,-1)],
    ["Ref","View"]
  ];
  need(groups.flat().length===kinds.size,"exhaustive type switch");
  groups.forEach((names,n)=>{
    for(const name of names){
      const v=kinds.get(name);
      need(v&&!v.fields&&(v.tuple?.length??0)===n,"type kind arity "+name);
    }
  });
  signature(enums,"Adt(I::AdtDef, I::GenericArgs),");
  for(const id of ids)signature(enums,id+"(I::"+(id==="FnDef"?"Function":id==="CoroutineWitness"?"Coroutine":id)+"Id");
  return {
    key:`{tag:${named.join("|")};symbol:Symbol}|{tag:${root.join("|")};symbol?:null}`,
    ids:ids.map(k=>JSON.stringify(k)).join("|"),
    rest:[...kinds.keys()].filter(k=>k!=="Adt"&&!ids.includes(k)).map(k=>JSON.stringify(k)).join("|"),
    tags:["CrateRoot","TypeNs",...kinds.keys()].map(k=>k+"="+JSON.stringify(k)).join(","),
  };
}

export function componentBindings(ctx:RecordIndex,d:Directives,names:string[]){
  const s=ctx.scope,imports=new Set(["rustc_data_structures::fx::FxHashSet","rustc_data_structures::unord::UnordSet",
    "rustc_hir::def_id::DefId","rustc_span::Span","smallvec::SmallVec","smallvec::smallvec","tracing::debug","tracing::instrument",
    "crate::ty","crate::ty::Ty","crate::ty::TyCtxt","crate::ty::Unnormalized"]);
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&imports.delete(u.path.join("::")),"component imports");
  need(!imports.size&&!d.modules.length&&["Some","None","Option","Default","Vec","vec","unimplemented"].every(k=>s.prelude(k)),"component names");
  const small=s.find(["SmallVec"]),fx=s.find(["FxHashSet"]);
  need((small?.owner.id==="smallvec"||small?.external==="smallvec::SmallVec")&&
    (fx?.owner.id==="rustc_hash"||fx?.external==="rustc_hash::FxHashSet"),"set and small vector");
  const ids=definition(s,"DefId","struct","rustc_span::def_id");
  signature(ids,"pub index:DefIndex,");
  signature(ids,"pub krate:CrateNum,");
  definition(s,"Span","struct","rustc_span::span_encoding");
  const unord=definition(s,"UnordSet","struct","rustc_data_structures::unord");
  signature(unord,"pub fn insert(&mut self,v:V)->bool{self.inner.insert(v)}");
  const ty=definition(s,"ty::TypingEnv","struct","rustc_middle::ty");
  const cx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  definition(s,"Ty","struct",ty.id);
  signature(ty,"pub struct Ty<'tcx>(Interned<'tcx, WithCachedTypeInfo<TyKind<'tcx>>>);");
  const sty=definition(s,"Unnormalized","type","rustc_middle::ty::sty");
  signature(sty,"pub type Unnormalized<'tcx,T>=ir::Unnormalized<TyCtxt<'tcx>,T>;");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>{");
  signature(ty.child("adt"),"pub fn did(self)->DefId{");
  signature(ty.child("generic_args"),"pub fn as_slice(&self)->&[GenericArg<'tcx>]{");
  signature(ty.child("generic_args"),"pub fn as_type(self)->Option<Ty<'tcx>>{");
  signature(ty.child("normalize_erasing_regions"),"pub fn try_normalize_erasing_regions<T>(self,typing_env:ty::TypingEnv<'tcx>,value:Unnormalized<'tcx,T>,)->Result<T,NormalizationError<'tcx>>where T:TypeFoldable<TyCtxt<'tcx>>,{");
  signature(ty,"pub struct Destructor{pub did:DefId,}");
  signature(ty,"pub fn parent(self,id:DefId)->DefId{");
  signature(cx,"pub fn def_key(self,id:impl IntoQueryKey<DefId>)->rustc_hir::definitions::DefKey{");
  const q=ty.parent?.()?.child("queries");
  for(const query of ["crate_name(_:CrateNum)->Symbol","def_span(def_id:DefId)->Span","adt_destructor(key:DefId)->Option<ty::Destructor>",
    "list_significant_drop_tys(ty:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->&'tcx ty::List<Ty<'tcx>>"])signature(q,"query "+query+"{");
  const def=definition(s,"rustc_hir::definitions::DefPathData","enum","rustc_hir_id::definitions");
  signature(def,"pub struct DefKey{pub parent:Option<DefIndex>,pub disambiguated_data:DisambiguatedDefPathData,}");
  signature(def,"pub data:DefPathData,");
  const kind=kinds(sty,def);
  const marker=definition(sty,"ir::Unnormalized","struct","rustc_type_ir::unnormalized");
  const constructor=ctx.provide(marker,"constructors",markedValues(marker,"new_wip").ts);
  const env=queryEnvironment(ctx,ty);
  // #[instrument] descriptors preserve source names independently of
  // minification. The corresponding raw values are passed by the caller.
  const cases=names.map((n,i)=>"        case "+i+":return trace2("+JSON.stringify(n)+',"ty",ty'+(i===0?',"ty_seen",ty_seen':'')+');').join("\n");
  ctx.provide(s,"api",`import {trace2} from "@rc2ts/host";
import type {CheckedResult} from "@rc2ts/compat";
export {Some,None,Option,debug} from "@rc2ts/host";
export {InternedSet as FxHashSet,InternedSet as UnordSet} from "@rc2ts/collections";
import {Unnormalized} from "${constructor}";
import {TypingEnv,type PseudoCanonicalInput} from "${env}";
export {Unnormalized,TypingEnv};
export function instrument(id:number,ty:object,ty_seen?:object){
    switch(id){
${cases}
        default:throw globalThis.Error("invalid trace descriptor");
    }
}
export type DefId={index:number;krate:number};
export type Span={lo:number;hi:number};
type Symbol={as_str():string};
type DefPathData=${kind.key};
type Key={parent:number|null;disambiguated_data:{data:DefPathData}};
type Arg<T>={as_type():Ty<T>|null};
type Kind<T>=
   | {tag:"Adt";did?:null;def:{did():DefId};args:{as_slice():readonly Arg<T>[]}}
   | {tag:${kind.ids};def?:null;args?:null;did:DefId}
   | {tag:${kind.rest};def?:null;args?:null;did?:null};
export interface Ty<T>{kind():Kind<T>}
export interface TyCtxt<T>{
    def_key(id:DefId):Key;
    crate_name(krate:number):Symbol;
    adt_destructor(id:DefId):{did:DefId}|null;
    def_span(id:DefId):Span;
    parent(id:DefId):DefId;
    try_normalize_erasing_regions(env:TypingEnv<T>,u:Unnormalized<TyCtxt<T>,Ty<T>>):CheckedResult<Ty<T>,unknown>;
    list_significant_drop_tys(q:PseudoCanonicalInput<T,Ty<T>>):readonly Ty<T>[];
}
export function unimplemented():never{throw globalThis.Error("not implemented")}
export function vec(){
  const rows:Symbol[]=[];
  return {
    push(x:Symbol){rows.push(x)},
    iter(){return {rev(){return {map<U>(f:(s:Symbol)=>U){
      return {collect(){return rows.toReversed().map(f)}};
    }}}}}
  };
}
export const rest=null;
export function matches(actual:string[]){
  return (...p:(string|string[]|null)[])=>{
    const tail=p[p.length-1]===null,count=tail?p.length-1:p.length;
    if(tail?actual.length<count:actual.length!==count)return false;
    for(let i=0;i<count;i++){
      const a=p[i]!;
      if(typeof a==="string"?a!==actual[i]:!a.includes(actual[i]!))return false;
    }
    return true;
  }
}
export class SmallVec<T,N extends number>{
    readonly rows:T[]=[];
    push(x:T){this.rows.push(x)}
    extend(v:SmallVec<T,number>){for(const x of v.rows)this.rows.push(x)}
    retain(f:(v:T)=>boolean){
        const kept:T[]=[];
        for(const v of this.rows)if(f(v))kept.push(v);
        this.rows.splice(0);
        for(const x of kept)this.rows.push(x);
    }
    into_iter(){return {collect:()=>this}}
}
export function smallvec<T,N extends number>(...rows:T[]):SmallVec<T,N>{const v=new SmallVec<T,N>();for(let i=0;i<rows.length;i++)v.push(rows[i]!);return v}
export const ${kind.tags};
`);
  return ctx.relative(s,"api");
}
