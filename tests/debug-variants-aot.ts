import {fmtPredicateKind,fmtClauseKind,PredicateKind,ClauseKind} from "../output/rustc_type_ir/src/predicate_kind";
import type {fmt} from "../src/compat";

class Data<K extends string> {
  constructor(readonly rust_type:K,readonly text:string){}
  fmt(f:fmt.Formatter):fmt.Result{return f.write_str(this.text);}
}
class Writer {
  text="";
  calls=0;
  readonly error={ok:false as const,error:Error("format")};
  constructor(readonly failure:number){}
  write_str(s:string):fmt.Result{
    if(++this.calls===this.failure)return this.error;
    this.text+=s;
    return {ok:true,value:undefined};
  }
}
const p=new PredicateKind(),c=new ClauseKind();
const d=new Data("Const","🍎"),e=new Data("Const","測試"),pair=new Data("OutlivesClause","長");
const clauses=[
  c.Trait(new Data("TraitClause","A")),c.RegionOutlives(pair),c.TypeOutlives(pair),
  c.Projection(new Data("ProjectionClause","B")),c.ConstArgHasType(d,new Data("Ty","T")),
  c.WellFormed(new Data("Term","C")),c.ConstEvaluatable(e),c.HostEffect(new Data("HostEffectClause","D")),
  c.UnstableFeature(new Data("Symbol","E")),c.CompressedTrait(new Data("CompressedTraitClause","F"))
];
const predicates=[
  p.Clause(clauses[4]),p.DynCompatible(new Data("TraitId","G")),p.Subtype(new Data("SubtypePredicate","H")),
  p.Coerce(new Data("CoercePredicate","I")),p.ConstEquate(d,e),p.Ambiguous(),p.SelectAssocCandidate(new Data("SelectAssocCandidate","J"))
];
export function verify(){
  const f=new Writer(0);
  const plain={
    write_str(text:string):fmt.Result{
      if(!text.length)throw Error("empty");
      return {ok:true,value:undefined};
    }
  };
  for(const x of predicates)if(!fmtPredicateKind(x,plain).ok)throw Error("plain");
  for(const x of predicates)if(!fmtPredicateKind(x,f).ok)throw Error("predicate");
  for(const x of clauses)if(!fmtClauseKind(x,f).ok)throw Error("clause");
  if(f.text!=="ConstArgHasType(🍎, T)DynCompatible(G)HIConstEquate(🍎, 測試)AmbiguousJA長長BConstArgHasType(🍎, T)WellFormed(C)ConstEvaluatable(測試)DUnstableFeature(E)CompressedTrait(F)")
    throw Error(f.text);
  for(let n=1;n<=5;n++){
    const failure=new Writer(n);
    const r=fmtPredicateKind(predicates[0],failure);
    if(r!==failure.error||failure.calls!==n)throw Error("did not stop at writer failure");
  }
}
if(import.meta.main)verify();
