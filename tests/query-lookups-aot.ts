import {TyCtxt,required} from "../output/rustc_middle/src/middle/lang_items";
import {LangItem as L,LanguageItems} from "../output/rustc_attr_ir/src/lang_items";
import {PanicStrategy as P} from "../output/rustc_target/src/spec";
import {ClosureKind as K} from "../output/rustc_type_ir/src/lib.ClosureKind.enum";
import {Asyncness as A} from "../output/rustc_middle/src/ty/mod.Asyncness.enum";

const data=LanguageItems.new(),span={lo:7,hi:19};
let accesses=0,errors=0;
const sess={strategy:P.Abort,panic_strategy(){return this.strategy;}};
const tcx=new TyCtxt({
  sess,
  lang_items(){accesses++;return data;},
  dcx(){
    errors++;
    return {emit_fatal(d:{span:typeof span;name:string;message:string}):never{
      if(d.span!==span||d.name!=="fn")throw Error("wrong payload");
      throw Error(d.message);
    }};
  }
});
let missing="";
try{tcx.require_lang_item(L.Fn,span);}catch(e){missing=String(e);}
if(missing!=="Error: requires `fn` lang_item")throw Error(missing);
if(tcx.fn_trait_kind_to_def_id(K.Fn)!==null||tcx.async_fn_trait_kind_to_def_id(K.FnOnce)!==null)
  throw Error("empty table");

const keys=[L.Fn,L.FnMut,L.FnOnce,L.AsyncFn,L.AsyncFnMut,L.AsyncFnOnce,L.Sized];
for(let i=0;i<keys.length;i++)data.set(keys[i],{krate:2,index:100+i});
for(let i=0;i<keys.length;i++){
  const key=keys[i],id={krate:2,index:100+i};
  if(tcx.require_lang_item(key,span).index!==id.index||!tcx.is_lang_item(id,key)||
    tcx.is_lang_item({krate:3,index:id.index},key)||tcx.as_lang_item(id)!==key)throw Error("identity");
  if(tcx.is_fn_trait(id)!==(i<3)||tcx.is_callable_trait(id)!==(i<6))throw Error("classification");
  const before=accesses,pair=tcx.maybe_async_fn_trait_kind_from_def_id(id);
  if(accesses-before!==(i<3?1:2))throw Error("eager fallback");
  if(i===6){if(pair!==null)throw Error("unrelated item");continue;}
  const expected=[K.Fn,K.FnMut,K.FnOnce][i%3];
  if(pair===null||pair[0]!== (i<3?A.No:A.Yes)||pair[1]!==expected)throw Error("tuple");
  if(tcx.fn_trait_kind_to_def_id(expected)?.index!==100+i%3||
     tcx.async_fn_trait_kind_to_def_id(expected)?.index!==103+i%3)throw Error("getter");
}
if(errors!==1||tcx.is_callable_trait({krate:3,index:100}))throw Error("missing item");
if(required(tcx,L.EhPersonality)||!required(tcx,L.Fn))throw Error("abort");
sess.strategy=P.Unwind;
if(!required(tcx,L.EhPersonality)||!required(tcx,L.Fn))throw Error("unwind");
sess.strategy=P.ImmediateAbort;
if(required(tcx,L.EhPersonality)||required(tcx,L.Fn))throw Error("immediate abort");
