import {provide} from "../output/rustc_passes/src/canonical_symbols";
import type {DefId,TyCtxt,Providers,Attribute,ForeignItemId,DuplicateCanonicalSymbolInCrate as Duplicate} from "../output/rustc_passes/src/@canonical_symbols";
import {HirId} from "../output/rustc_hir_id/src/lib.partial";
import {CanonicalSymbols} from "../output/rustc_attr_ir/src/canonical_symbols";
import {CopySlice} from "../src/collections";
import {SessionGlobals,SESSION_GLOBALS} from "../src/compat";
class Table implements Providers<number>{
  canonical_symbols!:Providers<number>["canonical_symbols"];
  all_canonical_symbols!:Providers<number>["all_canonical_symbols"];
  constructor(){provide(this);}
}
class Id implements DefId{
  constructor(readonly index:DefId["index"],readonly krate:DefId["krate"]){}
  debug(){return "DefId("+this.krate+":"+this.index+")";}
}
function id(index:number,krate=0){
  if(!Number.isSafeInteger(index)||!Number.isSafeInteger(krate))throw Error("definition ID");
  return new Id(index as DefId["index"],krate as DefId["krate"]);
}
class Local{
  constructor(readonly local_def_index:number){}
  into(){return this.to_def_id();}
  to_def_id(){return id(this.local_def_index);}
}
class Owner{
  constructor(readonly def_id:Local){}
  into(){return HirId.make_owner(this.def_id);}
  to_def_id(){return this.def_id.to_def_id();}
}
const owners:ForeignItemId[]=[1,2,3,4].map(n=>({owner_id:new Owner(new Local(n))}));
class Attr<const T extends number,V>{constructor(readonly tag:T,readonly v0:V){}}
const marker=103;
const rows:Attribute[][]=[
  [],[new Attr(0,marker)],[new Attr(1,null),new Attr(2,null),new Attr(0,marker)],
  [new Attr(0,marker)],[new Attr(0,marker-1)],
];
class Arg{
  constructor(readonly value:number){}
  debug(_pretty:boolean){return String(this.value);}
}
class Args{
  readonly items:readonly Arg[];
  constructor(input:readonly Arg[]){this.items=input.slice();}
  has_escaping_bound_vars(){
    for(let i=0;i<this.items.length;i++)if(this.items.at(i)!.value<0)return true;
    return false;
  }
  debug(){return "[-1, -1, -1]";}
}
class Param{constructor(readonly index:number){}}
class Defs{
  constructor(readonly parent:DefId|null,readonly own_params:readonly Param[],readonly parent_count:number){}
  count(){return this.parent_count+this.own_params.length;}
  debug(pretty:boolean){if(!pretty)throw Error("pretty");return "defs";}
}
const errors:string[]=[],trace:string[]=[];
function emit_err(d:Duplicate){
  const t=d.template;
  let text=t.diag.replace("{$crate_name}",d.crate_name).replace("{$name}",d.name);
  if(d.duplicate_span)text+="@"+d.duplicate_span.lo;
  if(d.orig_span)text+=" "+t.orig_span+"@"+d.orig_span.lo;
  if(d.different_crates)text+=" "+t.different_crates.replace("{$orig_crate_name}",d.orig_crate_name);
  errors.push(text);
}
const table=new Table(),key={tag:"LocalCrate"} as const;
let enabled=false,escape=false,bad=false;
const tcx:TyCtxt<number>={
  features(){return {enabled_features(){return {contains(name:string){return enabled&&name==="rustc_attrs";}};}};},
  hir_crate_items(){return {foreign_items(){return owners;}};},
  hir_attrs(hir){return rows.at(HirId.expect_owner(hir).def_id.local_def_index)!;},
  generics_of(item){
    trace.push("generics"+item.index);
    return item.index===0?new Defs(null,[new Param(0)],0):new Defs(id(0),[new Param(bad?8:1),new Param(2)],1);
  },
  mk_param_from_def(p){trace.push("param"+p.index);return new Arg(escape?-1:p.index);},
  mk_args(args){return new Args(args);},
  symbol_name(instance){
    const item=instance.def.Item,n=instance.args.items;
    if(n.length!==3)throw Error("arity");
    for(let i=0;i<n.length;i++)if(n[i].value!==i)throw Error("ordered parent args");
    return {name:item.index===3?"另":"🍀"};
  },
  hir_span_if_local(d){return d.krate===0?{lo:d.index,hi:d.index+1}:null;},
  crates(){return new CopySlice([2,3]);},
  crate_name(n){return "c"+n;},
  diagnostics:{DuplicateCanonicalSymbolInCrate:{
    diag:"duplicate canonical symbol in crate `{$crate_name}`: `{$name}`",
    orig_span:"the canonical symbol is first defined here",
    different_crates:"the canonical symbol is first defined in crate `{$orig_crate_name}`",
  }},
  dcx(){return {emit_err};},
  canonical_symbols(krate){
    if(typeof krate!=="number")throw TypeError("crate number");
    trace.push("read"+krate);
    if(!krate)return table.canonical_symbols(tcx,key);
    const result=CanonicalSymbols.new();
    result.set("🍀",id(1,krate));
    result.set("共",id(2,2));
    return result;
  }
};
function equal(actual:string,expected:string){
  if(actual!==expected)throw Error(actual+" != "+expected);
}
if(table.canonical_symbols(tcx,key).iter().next()!==null||trace.length)throw Error("disabled");
enabled=true;
function failure(){
  try{table.canonical_symbols(tcx,key);}catch(e){return String(e);}
  throw Error("expected a failed assertion");
}
bad=true;
const detail=failure();
if(!detail.includes("[\n    0,\n], defs")||!detail.includes("left: 8\n right: 1"))throw Error(detail);
equal(trace.join(),"generics1,generics0,param0,param8");
bad=false;escape=true;
equal(failure(),"RangeError: args of instance DefId(0:1) has escaping bound vars: [-1, -1, -1]");
escape=false;trace.length=0;
const globals=SessionGlobals.new(2024,[],null);
const all=SESSION_GLOBALS.set(globals,()=>table.all_canonical_symbols(tcx));
if(!globals.symbols.has("🍀")||!globals.symbols.has("另")||globals.symbols.size!==2)throw Error("interning");
equal(trace.join(),"read2,read3,read0,generics1,generics0,param0,param1,param2,generics2,generics0,param0,param1,param2,generics3,generics0,param0,param1,param2");
equal(errors.join("\n"),[
  "duplicate canonical symbol in crate `c3`: `🍀` the canonical symbol is first defined in crate `c2`",
  "duplicate canonical symbol in crate `c0`: `🍀`@2 the canonical symbol is first defined here@1",
  "duplicate canonical symbol in crate `c0`: `🍀`@2 the canonical symbol is first defined in crate `c3`",
].join("\n"));
const cursor=all.iter(),first=cursor.next();
const order:string[]=[];
for(const pair of cursor)order.push(pair.symbol);
equal(order.join(),"共,另");
if(first?.symbol!=="🍀"||first.def_id.index!==2||first.def_id.krate!==0||cursor.next()!==null)throw Error("borrowed iteration");
