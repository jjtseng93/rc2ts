import {implInternalCx,implTraitRefHelpers,implExistentialTraitRefHelpers,implExistentialProjectionHelpers,
  type TraitRefHelpers,type ExistentialTraitRefHelpers,type ExistentialProjectionHelpers} from "../output/rustc_public/src/unstable/internal_cx/mod";
import type {InternalCx,TyCtxt,Ty,mir,ty,rustc_span} from "../output/rustc_public/src/unstable/internal_cx/@mod";
import {TraitRef,ExistentialTraitRef,ExistentialProjection} from "../output/rustc_type_ir/src/predicate.args";

// A caller-owned context, with concrete test data behind the same nominal
// boundary as the existing helpers. No call requires a type assertion.
type L="ctx";
type IdType=rustc_span.def_id.DefId;
class Id { constructor(readonly index:number){} }
interface Id extends IdType {}
class Args { constructor(readonly words:string[]){} }
interface Args extends ty.GenericArgs<L> {}
class Term { constructor(readonly text:string){} }
interface Term extends ty.Term<L> {}
class Scalar { constructor(readonly text:string){} }
interface Scalar extends Ty<L> {}
class Erased {}
interface Erased extends ty.Region<L> {}
class Place { constructor(readonly field:number){} }
interface Place extends mir.PlaceElem<L> {}
class Kind { constructor(readonly text:string){} }
interface Kind extends ty.PatternKind<L> {}
class Pattern { constructor(readonly kind:ty.PatternKind<L>){} }
interface Pattern extends ty.Pattern<L> {}
class Adt { constructor(readonly id:IdType){} }
interface Adt extends ty.AdtDef<L> {}
class Eps { constructor(readonly text:string){} }
interface Eps extends ty.PolyExistentialPredicate<L> {}

class Collection<T,R>{
  constructor(readonly Output:R){}
}
interface Collection<T,R> extends ty.CollectAndApply<T,R> {}
class Item<T> {
  private taken=false;
  constructor(private readonly value:T){}
  next(){const done=this.taken;this.taken=true;return {done,value:this.value};}
}
class Value {
  declare readonly Lifted:string;
  constructor(private context:TyCtxt<L>,readonly value:string){}
  lift_to_interner(cx:TyCtxt<L>){
    if(cx!==this.context)throw Error("different context");
    return this.value;
  }
}

class Context implements TyCtxt<L>,InternalCx<L> {
  declare readonly $tcx:L;
  declare readonly DefId:IdType;
  declare readonly TraitId:IdType;
  declare readonly TraitAssocTermId:IdType;
  declare readonly GenericArgs:ty.GenericArgs<L>;
  declare readonly Term:ty.Term<L>;
  lifetimes={re_erased:new Erased()};
  normal=0;
  existential=0;
  tcx(){return this;}
  debug_assert_args_compatible(id:IdType,args:ty.GenericArgs<L>){
    if(!(id instanceof Id&&args instanceof Args&&args.words.length===id.index))throw Error("ordinary arity");
    this.normal++;
  }
  debug_assert_existential_args_compatible(id:IdType,args:ty.GenericArgs<L>){
    if(!(id instanceof Id&&args instanceof Args&&args.words.length+1===id.index))throw Error("existential arity");
    this.existential++;
  }
  lifetimes_re_erased(){return this.lifetimes.re_erased;}
  lift<T extends ty.Lift<TyCtxt<L>>>(value:T):T["Lifted"]{return value.lift_to_interner(this);}
  mk_pat(value:ty.PatternKind<L>){return new Pattern(value);}
  mk_type_list(xs:readonly Ty<L>[]){return xs;}
  mk_place_elems(xs:readonly mir.PlaceElem<L>[]){return xs;}
  mk_poly_existential_predicates(xs:readonly ty.PolyExistentialPredicate<L>[]){return xs;}
  adt_def(id:IdType){return new Adt(id);}
  // Each test iterator carries its one precomputed result.
  result<T extends {Output:unknown}>(it:Iterator<T>):T["Output"]{
    if(!(it instanceof Item))throw TypeError("unexpected test iterator");
    const first=it.next();
    if(first.done)throw Error("empty collection");
    return first.value.Output;
  }
  mk_args_from_iter<I extends Iterator<T>,T extends ty.CollectAndApply<ty.GenericArg<L>,ty.GenericArgs<L>>>(it:I):T["Output"]{return this.result<T>(it);}
  mk_patterns_from_iter<I extends Iterator<T>,T extends ty.CollectAndApply<ty.Pattern<L>,readonly ty.Pattern<L>[]>>(it:I):T["Output"]{return this.result<T>(it);}
  mk_bound_variable_kinds_from_iter<I extends Iterator<T>,T extends ty.CollectAndApply<ty.BoundVariableKind<L>,readonly ty.BoundVariableKind<L>[]>>(it:I):T["Output"]{return this.result<T>(it);}
}

type Check<T extends true>=T;
type Reject<T extends false>=T;
type Projection=ty.ExistentialProjection<L>;
export type Checks=[
  Check<Projection extends ReturnType<ExistentialProjectionHelpers<L>["new_from_args"]>?true:false>,
  Check<ty.TraitRef<L> extends ReturnType<TraitRefHelpers<L>["new_from_args"]>?true:false>,
  Check<ty.ExistentialTraitRef<L> extends ReturnType<ExistentialTraitRefHelpers<L>["new_from_args"]>?true:false>,
  Reject<ty.ExistentialTraitRef<L> extends ReturnType<TraitRefHelpers<L>["new_from_args"]>?true:false>,
  Reject<Projection extends ReturnType<ExistentialProjectionHelpers<"other">["new_from_args"]>?true:false>,
  Reject<{def_id:Id;args:Args;term:Term} extends Projection?true:false>,
  Reject<Term extends Parameters<implTraitRefHelpers<L,Context>["new_from_args"]>[2]?true:false>
];

export function mismatch(existential:boolean){
  const tcx=new Context(),id=new Id(2),args=new Args([]);
  if(existential)new implExistentialTraitRefHelpers<L,Context>().new_from_args(tcx,id,args);
  else new implTraitRefHelpers<L,Context>().new_from_args(tcx,id,args);
}

export function verify(){
  const tcx=new Context(),cx=new implInternalCx<L,Context>();
  const id=new Id(2),args=new Args(["🦀"]),withSelf=new Args(["Self","🦀"]),term=new Term("測試");
  const ordinary=new implTraitRefHelpers<L,Context>(),a=ordinary.new_from_args(tcx,id,withSelf);
  const existential=new implExistentialTraitRefHelpers<L,Context>(),b=existential.new_from_args(tcx,id,args);
  const projection=new implExistentialProjectionHelpers<L,Context>(),c=projection.new_from_args(tcx,id,args,term);
  if(!(a instanceof TraitRef)||!(b instanceof ExistentialTraitRef)||!(c instanceof ExistentialProjection))throw Error("predicate kind");
  if(a.def_id!==id||a.args!==withSelf||b.def_id!==id||b.args!==args||c.term!==term||c.args!==args||c.def_id!==id)throw Error("constructor fields");
  if(tcx.normal!==1||tcx.existential!==2)throw Error("argument validation");
  if(cx.lift(tcx,new Value(tcx,"🌍"))!=="🌍")throw Error("lift");
  const argsIn=new Item(new Collection<ty.GenericArg<L>,Args>(args));
  const patterns:ty.Pattern<L>[]=[new Pattern(new Kind("K"))];
  const patternsIn=new Item(new Collection<ty.Pattern<L>,typeof patterns>(patterns));
  const variables:ty.BoundVariableKind<L>[]=[];
  const variablesIn=new Item(new Collection<ty.BoundVariableKind<L>,typeof variables>(variables));
  if(cx.mk_args_from_iter(tcx,argsIn)!==args||cx.mk_patterns_from_iter(tcx,patternsIn)!==patterns||
     cx.mk_bound_variable_kinds_from_iter(tcx,variablesIn)!==variables)throw Error("iterator forwarding");
  const kind=new Kind("🦀"),pattern=cx.mk_pat(tcx,kind),adt=cx.adt_def(tcx,id);
  if(!(pattern instanceof Pattern)||pattern.kind!==kind||!(adt instanceof Adt)||adt.id!==id)throw Error("context calls");
  if(cx.tcx(tcx)!==tcx||cx.lifetimes_re_erased(tcx)!==tcx.lifetimes.re_erased)throw Error("identity");
  const tys=[new Scalar("u8")],places=[new Place(2)],eps=[new Eps("P")];
  if(cx.mk_type_list(tcx,tys)!==tys||cx.mk_place_elems(tcx,places)!==places||cx.mk_poly_existential_predicates(tcx,eps)!==eps)
    throw Error("shared slices");
}
if(import.meta.main)verify();
