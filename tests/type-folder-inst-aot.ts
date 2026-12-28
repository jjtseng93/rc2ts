import {CanonicalExt,instantiate_value} from "../output/rustc_infer/src/infer/canonical/instantiate";
import {BoundVarIndexKind,TypeFlags,TyKind,RegionKind,ConstKind,type Ty,type Region,type Const,type Clauses,type TyCtxt,type TypeFolder,type TypeVisitor,type Arg} from "../output/rustc_infer/src/infer/canonical/instantiate.inputs";
import {Ok} from "../src/compat";
type I=TyCtxt<void>;
type F=TypeFolder<I>;
type V=TypeVisitor<I>;
let folds=0,visits=0,hits=0;
const mask=TypeFlags.HAS_CANONICAL_BOUND;
class BoundVar{constructor(private readonly n:number){} as_usize(){return this.n;}}
class Base {
 clone(){return this;}
 has_non_region_infer(){return false;}
 has_infer(){return false;}
 has_type_flags(flags:number){return (flags&mask)!==0;}
 try_fold_with(){return Ok(this);}
 try_super_fold_with(){return Ok(this);}
}
class TypeNode extends Base {
 constructor(readonly canonical:boolean,readonly flags=true){super();}
 has_type_flags(n:number){return this.flags&&super.has_type_flags(n);}
 kind(){return this.canonical?{tag:TyKind.Bound as const,index:BoundVarIndexKind.Canonical as const,bound:{var:new BoundVar(0)}}:{tag:TyKind.Tuple as const,bound:null,node:[]};}
 fold_with(f:F){return f.fold_ty(this);}
 super_fold_with(f:F):Ty<void>{folds++;return f.fold_ty(bound);}
 visit_with(v:V){v.visit_ty(this);}
 super_visit_with(v:V){v.visit_ty(bound);}
}
const bound=new TypeNode(true),wrapper=new TypeNode(false),replacement=new TypeNode(false,false);
class Lifetime {
 constructor(readonly canonical=true){}
 kind(){return this.canonical?{tag:RegionKind.ReBound as const,index:BoundVarIndexKind.Canonical as const,bound:{var:new BoundVar(1)},node:null}:{tag:RegionKind.ReBound as const,index:BoundVarIndexKind.Bound as const,bound:{var:new BoundVar(0)},debruijn:0,node:null};}
}
const lifetime=new Lifetime(),nested=new Lifetime(false),concrete=new Lifetime();
class Constant extends Base {
 kind(){return {tag:ConstKind.Bound as const,index:BoundVarIndexKind.Canonical as const,bound:{var:new BoundVar(2)}};}
 fold_with(f:F){return f.fold_const(this);}
 super_fold_with(){return this;}
 visit_with(v:V){v.visit_const(this);}
 super_visit_with(){}
}
const ct=new Constant(),ct2=new Constant();
class Clause extends Base {
 fold_with(f:F){return f.fold_clauses(this);}
 super_fold_with(f:F):Clauses<void>{
   for(let i=0;i<40;i++)if(f.fold_ty(wrapper)!==replacement)throw Error("type replacement");
   if(f.fold_region(nested)!==nested||f.fold_ty(replacement)!==replacement)throw Error("changed noncanonical input");
   if(f.fold_region(lifetime)!==concrete||f.fold_const(ct)!==ct2)throw Error("unexpected argument");
   return folded;
 }
 visit_with(v:V){v.visit_clauses(this);}
 super_visit_with(v:V){visits++;v.visit_ty(wrapper);v.visit_region(lifetime);v.visit_const(ct);}
}
const clause=new Clause(),folded=new Clause();
class Argument{
 constructor(readonly n:number){}
 expect_ty():Ty<void>{if(this.n!==0)throw Error("type");return replacement;}
 expect_region():Region<void>{if(this.n!==1)throw Error("lifetime");return concrete;}
 expect_const():Const<void>{if(this.n!==2)throw Error("constant");return ct2;}
}
const args=[new Argument(0),new Argument(1),new Argument(2),new Argument(3)];
class Args {
 at(i:number){if(i>=this.count)throw Error("bounds");return args[i];}
 constructor(readonly count:number){}
 len(){return this.count;}
 is_empty(){return this.len()===0;}
 as_tcx_slice(){return this;}
 prefix(n:number){if(n>this.count)throw Error("bounds");return args.slice(0,n);}
}
const all=new Args(4),none=new Args(0);
class Highest {
 private value:number|null=null;
 lock(){return this;}
 entry(c:Clauses<void>){if(c!==clause)throw Error("unexpected clause");return this;}
 or_insert_with(f:()=>number){if(this.value===null)this.value=f();return this.value;}
}
type Key=[Clauses<void>,readonly Arg<void>[]];
class Cache {
 private value:Clauses<void>|null=null;
 lock(){return this;}
 get(k:Key){if(k[0]!==clause||k[1].length!==3)throw Error("invalid prefix");if(this.value!==null)hits++;return this.value;}
 insert(k:Key,v:Clauses<void>){if(k[0]!==clause||k[1].length!==3)throw Error("invalid prefix");this.value=v;}
}
class Context {
 declare Ty:Ty<void>;declare Region:Region<void>;declare Const:Const<void>;declare Clauses:Clauses<void>;declare ErrorGuaranteed:unknown;
 readonly caches={highest_var_in_clauses_cache:new Highest(),clauses_cache:new Cache()};
}
class Input{constructor(readonly value:Clauses<void>,readonly var_kinds:Args,readonly max_universe:number){}}
class Vars{constructor(readonly var_values:Args){} len(){return this.var_values.len();}}
const tcx=new Context(),vars=new Vars(all),input=new Input(clause,all,0);
console.log(instantiate_value(tcx,new Vars(none),input.value)===clause,folds,visits,hits);
console.log(CanonicalExt.instantiate(input,tcx,vars)===folded,folds,visits,hits);
console.log(CanonicalExt.instantiate_projected(input,tcx,vars,c=>c)===folded,folds,visits,hits);
let rejected=false;
try{CanonicalExt.instantiate(new Input(clause,none,0),tcx,vars);}
catch{rejected=true;}
console.log(rejected);
