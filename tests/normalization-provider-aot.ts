import {provide} from "../output/rustc_traits/src/normalize_erasing_regions";
import {ClauseKind, PredicateKind, NoSolution, ObligationCause,
  type Providers, type GenericArg, type TypeFoldable} from "../output/rustc_traits/src/normalize_erasing_regions.inputs";
import {onTrace} from "../src/flow";

class Arg implements GenericArg{
  constructor(readonly text:string,public infer=false){}
  has_infer(){return this.infer;}
  debug(){return this.text;}
}
class Predicate{
  constructor(readonly tag:number,readonly node:unknown){}
  kind(){return this;}
  skip_binder(){return this;}
}
class Result<K extends boolean,T>{
  readonly error=NoSolution;
  constructor(readonly ok:K,readonly value:T){}
}
class Context{
  fail=false;
  next=false;
  calls=0;
  erased=0;
  obligations:{predicate:Predicate}[]=[];
  get tcx(){return this;}
  infer_ctxt(){return this;}
  ignoring_regions(){return this;}
  build_with_typing_env(env:unknown):[this,unknown]{return [this,env];}
  at(cause:ObligationCause<unknown>,env:unknown){
    if(cause.span!==0n||cause.body_def_id.local_def_index!==0||cause.code.code!==null||env!==7)throw Error("cause");
    this.calls++;
    return this;
  }
  query_normalize<T extends TypeFoldable>(value:T){
    if(this.fail)return new Result(false,null);
    return new Result(true,{value,obligations:this.obligations});
  }
  deeply_resolve_ignoring_regions<T extends TypeFoldable>(x:T){return x;}
  next_trait_solver(){return this.next;}
  erase_and_anonymize_regions<T extends TypeFoldable>(x:T){this.erased++;return x;}
}
class QueryTable implements Providers{
  version=42;
  declare try_normalize_generic_arg_after_erasing_regions:Providers["try_normalize_generic_arg_after_erasing_regions"];
}
const p=new QueryTable();
provide(p);
const c=new Context(),v=new Arg("參數🐙"),goal={typing_env:7,value:v};
let traces=0;
const done=onTrace(e=>{if(e.value===goal&&e.pattern.includes("goal={:#?}"))traces++;});
function tryQuery(){
  try{
    const result=p.try_normalize_generic_arg_after_erasing_regions(c,goal);
    console.log(result.ok?result.value.debug():result.error===NoSolution?"no":"bad");
  }catch(e){
    console.log(String(e).includes("參數🐙")?"infer":String(e).includes("unreachable")?"invalid":"obligation");
  }
}
c.obligations=[
  {predicate:new Predicate(PredicateKind.Clause(ClauseKind.RegionOutlives),1)},
  {predicate:new Predicate(PredicateKind.Clause(ClauseKind.TypeOutlives),2)}
];
tryQuery();
v.infer=true;
tryQuery();
c.next=true;
tryQuery();
c.fail=true;
tryQuery();
c.fail=false;
v.infer=false;
for(const n of [PredicateKind.Ambiguous,PredicateKind.Clause(ClauseKind.Trait),PredicateKind.Clause(ClauseKind.CompressedTrait),999]){
  c.obligations=[{predicate:new Predicate(n,3)}];
  tryQuery();
}
done();
console.log(p.version,c.calls,c.erased,traces,ObligationCause.dummy_with_span(99n).span.toString());
const local={local_def_index:321};
const misc=ObligationCause.misc(0xffff_ffff_ffff_ffffn,local);
if(misc.body_def_id!==local||misc.span!==0xffff_ffff_ffff_ffffn||misc.code.code!==null)
  throw Error("lost miscellaneous obligation metadata");
