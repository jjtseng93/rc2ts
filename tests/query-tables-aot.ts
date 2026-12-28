import {provide} from "../output/rustc_passes/src/diagnostic_items";
import type {DefId,TyCtxt,Providers,Attribute,HirId,RawOwnerId,OwnerId,DuplicateDiagnosticItemInCrate as Duplicate} from "../output/rustc_passes/src/@diagnostic_items";
import {CRATE_HIR_ID,HirId as HIR} from "../output/rustc_hir_id/src/lib.partial";
import {DiagnosticItems} from "../output/rustc_attr_ir/src/diagnostic_items";
import {CopySlice,Chainable} from "../src/collections";
class Table implements Providers{
  private local?:Providers["diagnostic_items"];
  private global?:Providers["all_diagnostic_items"];
  private readonly dispatch:Providers["diagnostic_items"]=(tcx,key)=>{
    if(this.local)return this.local(tcx,key);
    return this.defaults.diagnostic_items(tcx,key);
  };
  constructor(private readonly defaults:Providers){}
  get diagnostic_items(){return this.dispatch;}
  set diagnostic_items(fn:Providers["diagnostic_items"]){this.local=fn;}
  private readonly collect:Providers["all_diagnostic_items"]=(tcx)=>{
    if(this.global)return this.global(tcx);
    return this.defaults.all_diagnostic_items(tcx);
  };
  get all_diagnostic_items(){return this.collect;}
  set all_diagnostic_items(fn:Providers["all_diagnostic_items"]){this.global=fn;}
}
const providers=new Table({
  diagnostic_items(){throw Error("default local");},
  all_diagnostic_items(){throw Error("default global");}
});
class Owner implements OwnerId{
  constructor(readonly def_id:{local_def_index:number}){}
  into(){return HIR.make_owner(this.def_id);}
  to_def_id(){return new Id(this.def_id.local_def_index,0);}
}
class Attr<const T extends number,V>{constructor(readonly tag:T,readonly v0:V){}}
class Id{constructor(readonly index:number,readonly krate:number){}}
class Kind{
  readonly tag=118;
  constructor(readonly RustcDiagnosticItem:string){}
}
function attr(name:string):Attribute{return new Attr(0,new Kind(name));}
const rows:Attribute[][]=[
  [attr("根")],
  [new Attr(1,null),new Attr(2,null),new Attr(0,3),attr("🌿"),attr("ignored")],
  [attr("🌿")],
  [],
];
let enabled=false,stop=false;
const trace:string[]=[],errors:string[]=[];
class Source{
  private current=0;
  next():IteratorResult<OwnerId,undefined>{
    const index=++this.current;
    trace.push("next"+index);
    if(index===rows.length)return {done:true,value:undefined};
    return {done:false,value:new Owner({local_def_index:index})};
  }
}
function emit_err(d:Duplicate){
  const t=d.template;
  let text=t.diag.replace("{$crate_name}",d.crate_name).replace("{$name}",d.name);
  if(d.duplicate_span)text+="@"+d.duplicate_span.lo;
  if(d.orig_span)text+=" "+t.orig_span+"@"+d.orig_span.lo;
  if(d.different_crates)text+=" "+t.different_crates.replace("{$orig_crate_name}",d.orig_crate_name);
  errors.push(text);
}
const tcx:TyCtxt={
  owner(root:RawOwnerId){
    if(root.def_id!==CRATE_HIR_ID.owner.def_id)throw Error("crate ID");
    return new Owner(root.def_id);
  },
  features(){return {enabled_features(){return {contains(name:string){return enabled&&name==="rustc_attrs";}};}};},
  hir_crate_items(){return {owners(){return new Chainable(new Source());}};},
  hir_attrs(id:HirId){
    const i=HIR.expect_owner(id).def_id.local_def_index;
    trace.push("attrs"+i);
    if(stop)throw Error("stop");
    return rows.at(i)!;
  },
  hir_span_if_local(id:DefId){return id.krate===0?{lo:id.index,hi:id.index+1}:null;},
  crates(){return new CopySlice([3,2,5]);},
  is_user_visible_dep(n){trace.push("visible"+n);return n!==2;},
  crate_name(n){return "crate"+n;},
  diagnostics:{DuplicateDiagnosticItemInCrate:{
    diag:"duplicate diagnostic item in crate `{$crate_name}`: `{$name}`",
    orig_span:"the diagnostic item is first defined here",
    different_crates:"the diagnostic item is first defined in crate `{$orig_crate_name}`",
  }},
  dcx(){return {emit_err};},
  diagnostic_items(krate:number){
    if(typeof krate!=="number")throw TypeError("non-integer crate");
    trace.push("read"+krate);
    if(!krate)return providers.diagnostic_items(tcx,{tag:"LocalCrate"});
    const result=new DiagnosticItems();
    result.name_to_id.insert("根",new Id(0,krate));
    result.name_to_id.insert("共用",new Id(1,3));
    return result;
  },
};
function equal(actual:string,expected:string){
  if(actual!==expected)throw Error(actual+" != "+expected);
}
let fallback="";
try{providers.all_diagnostic_items(tcx);}catch(e){fallback=String(e);}
equal(fallback,"Error: default global");
try{providers.diagnostic_items(tcx,{tag:"LocalCrate"});}catch(e){fallback=String(e);}
equal(fallback,"Error: default local");
provide(providers);
const empty=providers.diagnostic_items(tcx,{tag:"LocalCrate"});
if(empty.name_to_id.iter().length||trace.length)throw Error("disabled");
enabled=true;stop=true;
try{providers.diagnostic_items(tcx,{tag:"LocalCrate"});}catch(e){fallback=String(e);}
equal(fallback,"Error: stop");
equal(trace.join(),"next1,attrs1");
trace.length=0;stop=false;
const all=providers.all_diagnostic_items(tcx);
equal(trace.join(),"visible3,read3,visible2,visible5,read5,read0,next1,attrs1,next2,attrs2,next3,attrs3,next4,attrs0");
equal(errors.join("\n"),[
  "duplicate diagnostic item in crate `crate5`: `根` the diagnostic item is first defined in crate `crate3`",
  "duplicate diagnostic item in crate `crate0`: `🌿`@2 the diagnostic item is first defined here@1",
  "duplicate diagnostic item in crate `crate0`: `根`@0 the diagnostic item is first defined in crate `crate5`",
].join("\n"));
const order:string[]=[];
for(const e of all.name_to_id.iter())order.push(e.key+e.value.index);
equal(order.join(),"根0,共用1,🌿2");
for(const krate of [0,3,5])equal(all.id_to_name.get(new Id(0,krate))??"","根");
if(all.name_to_id.get("ignored")!==null||all.name_to_id.get("根")?.krate!==0||empty.name_to_id.iter().length)throw Error("overwrite");
