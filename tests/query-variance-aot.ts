import {variances} from "../output/rustc_hir_analysis/src/variance/dump";
import type {TyCtxt,LocalDefId} from "../output/rustc_hir_analysis/src/variance/@dump";
import type {DefId,GenericArg} from "../output/rustc_middle/src/ty/@generic_args";

class Local implements LocalDefId {
  constructor(readonly local_def_index:number){}
  into(){return {index:this.local_def_index as DefId["index"],krate:0 as DefId["krate"]};}
}
class Owner {
  constructor(readonly def_id:Local){}
  get_attrs(){return [{tag:0 as const,v0:this.def_id.local_def_index===3?0:133}];}
}
class Value{
  constructor(readonly label:string){}
  display(){return this.label;}
  debug(){return this.label;}
}
class Arg{
  constructor(readonly value:Value){}
  debug(){return this.value.label;}
}
class Args{
  constructor(readonly items:readonly GenericArg<{display():string}>[]){}
  has_escaping_bound_vars(){return false;}
  debug(){return "args";}
}
class Definition {
  constructor(readonly tag:"AssocFn"|"Fn"|"Enum"|"Struct"|"Union"|"Mod"){}
  debug(){return this.tag;}
}
const errors:string[]=[];
const owners:Owner[]=[];
const opaques=[new Local(0)];
const spans=new Map<object,{lo:number,hi:number}>();
for(let lo=1;lo<=7;lo++){
  const owner=new Owner(new Local(lo));
  owners.push(owner);
  spans.set(owner,{lo,hi:lo+1});
}
spans.set(opaques[0],{lo:0,hi:1});
const kinds=["Mod","AssocFn","Fn","Mod","Enum","Struct","Union","Mod"] as const;
const diag={
  span_err(span:{lo:number},message:string){errors.push(span.lo+":"+message);},
  span_delayed_bug(span:{lo:number},message:string){errors.push(span.lo+"!"+message);}
};
class Defs{
  constructor(readonly parent:DefId|null,readonly own_params:readonly {index:number}[]){}
  count(){return this.own_params.length+(this.parent?1:0);}
  debug(){return "generics";}
}
let crate=true;
const context:TyCtxt={
  hir_crate_items(){return {owners(){return owners;},opaques(){return opaques;}};},
  hir_krate_attrs(){return [{tag:0,v0:crate?134:133}];},
  def_span(id){return spans.get(id)!;},
  def_kind(id){return new Definition(kinds.at(id.def_id.local_def_index)!);},
  variances_of(id){return id.local_def_index===1?[]:[new Value("+"),new Value("-")];},
  dcx(){return diag;},
  mk_param_from_def(p){return new Arg(new Value(p.index===0?"甲🦀":"β"));},
  generics_of(id){
    if(id.index===1)return new Defs(null,[]);
    if(id.index===8)return new Defs(null,[{index:0}]);
    return new Defs(new Local(8).into(),[{index:1}]);
  },
  mk_args(items){return new Args(items);}
};
variances(context);
const pair="[甲🦀: +, β: -]";
const expected=["0:"+pair,"1:[]","2:"+pair,"4:"+pair,"5:"+pair,"6:"+pair,
  "7!attr parsing didn't report an error for `#[rustc_dump_variances]` on Mod"];
if(!Bun.deepEquals(errors,expected))throw Error(errors.join("\n"));
crate=false;
errors.length=0;
variances(context);
if(!Bun.deepEquals(errors,expected.slice(1)))throw Error(errors.join("\n"));
