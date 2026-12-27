import {get_clif_linkage as link,get_static_linkage as pick} from "../output/rustc_codegen_cranelift/src/linkage";
import {Linkage as R,Visibility as V} from "../output/rustc_codegen_cranelift/src/linkage.imports";
import {Linkage, type DefId} from "../output/rustc_codegen_cranelift/src/linkage.prelude";
import type {fmt} from "../src/compat";
let formatted=0;
const item={fmt(f:fmt.Formatter){
  formatted++;
  return f.write_str("Static(鍵🦀)");
}};
console.log(link(item,R.External,V.Default,true),link(item,R.External,V.Default,false),
  link(item,R.Internal,V.Default,true),link(item,R.External,V.Hidden,false),
  link(item,R.WeakAny,V.Default,false),formatted);
try{link(item,R.AvailableExternally,V.Protected,false);}catch(e){
  console.log(String(e),formatted);
}
const id={} as DefId;
let trace="";
class Context {
  constructor(public linkage:R|null,readonly reachable:boolean){}
  codegen_fn_attrs(key:DefId){
    if(key!==id)throw Error("wrong key");
    trace+="Q";
    return {linkage:this.linkage};
  }
  is_reachable_non_generic(key:DefId){
    if(key!==id)throw Error("wrong key");
    trace+="R";
    return this.reachable;
  }
}
const ctx=new Context(R.External,false);
for(const k of [R.External,R.Internal,R.ExternalWeak,R.WeakAny]){
  ctx.linkage=k;
  console.log(pick(ctx,id),trace);
}
ctx.linkage=R.AvailableExternally;
try{pick(ctx,id);}catch(e){console.log(String(e),trace);}
console.log(pick(new Context(null,true),id),pick(new Context(null,false),id),trace,Linkage.Import);
