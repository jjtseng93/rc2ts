import {insert,type Set1,type ResolvedArg,type ObjectLifetimeDefault} from "../output/rustc_middle/src/middle/resolve_bound_vars";
import {Cell,Set1 as Cases} from "../output/rustc_middle/src/middle/resolve_bound_vars.api";
class Arg {
  calls=0;
  constructor(readonly text:string){}
  eq(other:this){this.calls++; return this.text===other.text;}
}
const a=new Arg("覆🌱"),b=new Arg("對");
const c:Set1<Arg>=new Cell<{Empty:[],One:Arg,Many:[]}>(Cases.Empty);
insert(c,a);
insert(c,new Arg(a.text));
console.log(c.x.kind,c.old===a,c.old.text,a.calls);
insert(c,b);
insert(c,b);
console.log(c.x.kind,a.calls,b.calls);
const d:Set1<Arg>=new Cell<{Empty:[],One:Arg,Many:[]}>({kind:"Empty",value:null});
insert(d,b);
const resolved:ResolvedArg={kind:"StaticLifetime",value:null};
const lifetime:ObjectLifetimeDefault={kind:"Static",value:null};
console.log(d.x.kind,d.old.text,resolved.kind,lifetime.kind);
