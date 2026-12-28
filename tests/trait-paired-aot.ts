import {AllowInternalUnstableParser as Macro,UnstableFeatureBoundParser as Bound,
  RustcAllowConstFnUnstableParser as FunctionParser} from "../output/rustc_attr_parsing/src/attributes/allow_unstable";
import {SliceIter,Const,AstTarget,SymbolName,Target,AttributeKind as K,
  type Event,type AcceptContext,type ArgParser,type FinalizeCheckContext,type Span} from "../output/rustc_attr_parsing/src/attributes/allow_unstable.imports";
import type {Event as MacroEvent} from "../output/rustc_attr_parsing/src/attributes/macro_attrs.check_macro_only.imports";
import {ThinVec} from "../src/collections";

class Item {
  constructor(readonly name:string,private at:number){}
  span(){return this.at;}
  meta_item_no_args(){return this.name==="literal"?null:this;}
  path(){return this;}
  word(){return this.name==="path::segments"?null:this;}
}
class Context {
  attr_span=12;
  target_span=17;
  trace="";
  emit_err(diag:Event|MacroEvent){
    this.trace+=diag.diag+String(diag.primary_span);
    if(diag.labels)for(const label of diag.labels)this.trace+="/"+label.label+String(label.span);
  }
}
function args(items:Item[]|null){
  const data={as_list(){
    if(!items)return null;
    const iter=new SliceIter(items);
    return {mixed(){return iter;}};
  }};
  return data as unknown as ArgParser;
}
const state=new Context(),cx=state as unknown as AcceptContext;
function trace(s:string){
  if(state.trace!==s)throw Error(state.trace+" != "+s);
  state.trace="";
}
const name=new Item("測試🦀",20),second=new Item("next",24);
const invalid=new Item("literal",28),path=new Item("path::segments",32);
const zipped=Macro.extend(cx,args([name,invalid,path,second]));
trace("`allow_internal_unstable` expects feature names28`allow_internal_unstable` expects feature names32");
state.attr_span=48;
const one=zipped.next();
if(one===null||one[0]!==name.name||String(one[1])!=="12")throw Error("first span");
const next=zipped.next();
if(!next||next[0]!==second.name||String(next[1])!=="12"||zipped.next()!==null)throw Error("zip");
const span=41 as unknown as Span;
const attr=Macro.CONVERT(ThinVec.collect([one,next]),span);
if(typeof attr==="number"||attr.tag!==1||attr.v1!==span||attr.v0.as_slice().length!==2)throw Error("macro");
const pairs=[...Bound.extend(cx,args([second,name]))];
let joined="";
for(const pair of pairs)joined+=String(pair[0])+String(pair[1]);
if(joined!=="next48測試🦀48")throw Error("span repeat");
const bound=Bound.CONVERT(ThinVec.collect(pairs),span);
if(typeof bound==="number"||bound.tag!==193||bound.v0.as_slice().length!==2)throw Error("bound");
const names=[...FunctionParser.extend(cx,args([name,second]))];
const fn=FunctionParser.CONVERT(ThinVec.collect(names),span);
if(typeof fn==="number"||fn.tag!==96||fn.v1!==span||fn.v0.as_slice().join("/")!=="測試🦀/next")throw Error("const fn");
trace("");
if(Bound.extend(cx,args(null)).next()!==null)throw Error("missing");
trace("`unstable_feature_bound` expects a list of feature names48");
if(new SymbolName("type").to_ident_string()!=="r#type"||new SymbolName("self").to_ident_string()!=="self")throw Error("symbol");
class Parsed {
  readonly tag=0;
  constructor(private unit:number,private data:{tag:number}|null=null){}
  get v0(){return this.data??this.unit;}
}
class Other {
  constructor(readonly tag:1|2){}
}
function macro(target:number,attrs:(Parsed|Other)[]){
  const data={target,target_span:state.target_span,parsed_attrs:attrs,emit_err(diag:MacroEvent){state.emit_err(diag);}};
  Macro.finalize_check(data as unknown as FinalizeCheckContext,span);
}
macro(Target.MacroDef,[]);
macro(Target.Fn,[new Parsed(K.ProcMacro)]);
macro(Target.Fn,[new Parsed(K.ProcMacroAttribute)]);
macro(Target.Fn,[new Parsed(0,K.ProcMacroDerive({trait_name:"派生",helper_attrs:ThinVec.new()}))]);
trace("");
macro(Target.Fn,[new Other(1),new Other(2),new Parsed(0,attr)]);
trace("attribute should be applied to a macro41/not a macro17");
function check(tag:string,constness:Const){
  const data={target_span:state.target_span,emit_err(diag:Event){state.emit_err(diag);},
    ast_target:{tag,get_fn_sig(){if(tag===AstTarget.ForeignFn)throw Error("wrong target");return {header:{constness}};}}};
  FunctionParser.finalize_check(data as unknown as FinalizeCheckContext,span);
}
check(AstTarget.ForeignFn,Const.No);
check(AstTarget.Method,Const.Yes({lo:1,hi:2}));
trace("");
check(AstTarget.Fn,Const.No);
trace("attribute should be applied to `const fn`41/not a `const fn`17");
console.log("zip span 12 測試🦀/next");
