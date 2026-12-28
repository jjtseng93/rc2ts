import {fmt_debug as print, determine_parameters_to_be_inferred,type VarianceTerm} from "../output/rustc_hir_analysis/src/variance/terms";
import type {TyCtxt,DroplessArena} from "../output/rustc_hir_analysis/src/variance/@terms";
import {Variance} from "../output/rustc_type_ir/src/lib.Variance";
import type {fmt} from "../src/compat";
class Local {
  constructor(readonly local_def_index:number){}
  to_def_id(){return {index:this.local_def_index,krate:0};}
}
class Def {
  constructor(private local:Local|null){}
  as_local(){return this.local;}
  expect_local(){if(!this.local)throw Error("not local");return this.local;}
}
class Variant{
  constructor(private ctor:Def|null){}
  ctor_def_id(){return this.ctor;}
}
const ids=[0,1,2,3,4].map(n=>new Local(n));
const lang={
  phantom_data(){return new Def(ids[1]);},
  unsafe_cell_type(){return new Def(null);},
  covariant_unsafe_cell_type(){return null;}
};
class Generics {
  constructor(private n:number){}
  count(){return this.n;}
}
const context:TyCtxt={
  lang_items(){return lang;},
  hir_crate_items(){return {definitions(){return ids;}};},
  def_kind(id){return (["Mod","Struct","Enum","Fn","AssocFn"] as const).at(id.local_def_index)!;},
  generics_of(id){return new Generics(id.local_def_index===3?0:id.local_def_index===4?2:1);},
  adt_def(id){return {variants(){return [new Variant(null),new Variant(new Def(new Local(id.local_def_index+10)))];}};}
};
const saved:VarianceTerm[]=[];
const arena:DroplessArena={alloc(value){saved.push(value);return value;}};
const terms=determine_parameters_to_be_inferred(context,arena);
if(saved.length!==6||terms.inferred_starts.get(new Local(4))!==4)throw Error("indices");
const term:VarianceTerm={TransformTerm:[{ConstantTerm:Variance.Covariant},saved[4]]};
let pieces:string[]=[];
let failAt=0;
const writer:fmt.Formatter={
  write_str(s){
    pieces.push(s);
    return pieces.length===failAt?{ok:false,error:Error("stop")}:{ok:true,value:undefined};
  }
};
if(!print(term,writer).ok||pieces.join("")!=="(+ × [4])")throw Error(pieces.join(""));
failAt=2;
pieces=[];
if(print(term,writer).ok||pieces.join("")!=="(+")throw Error("error propagation");
if(terms.lang_items.length!==1||terms.lang_items[0].variances[0]!==Variance.Covariant)throw Error("language filters");
if(terms.inferred_terms.iter()[4]!==saved[4])throw Error("arena identity");
