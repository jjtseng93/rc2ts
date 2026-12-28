import {InlineParser as Parser} from "../output/rustc_attr_parsing/src/attributes/inline";
import {AttributeKind as K,InlineAttr as Mode,Target,MethodKind,impl,
  ILL_FORMED_ATTRIBUTE_INPUT,UNUSED_ATTRIBUTES,InlineIgnoredForExported,
  type AcceptContext,type ArgParser,type Event,type FinalizeCheckContext,type FinalizeContext,type Span} from "../output/rustc_attr_parsing/src/attributes/inline.imports";

class Item {
  constructor(readonly value:string|null){}
  span(){return 27;}
  meta_item_no_args(){return this.value===null?null:this;}
  path(){return this;}
  word_sym(){return this.value;}
}
class Args {
  constructor(readonly tag:string,readonly v0:Item){}
}
function value(text:string|null,tag="List"){return new Args(tag,new Item(text)) as unknown as ArgParser;}
const none=value(null,"NoArgs");
class Context {
  attr_span=0;
  trace="";
  checks=0;
  adcx(){return this;}
  check_target(args:string,list:{AllowList:unknown[]}){
    if(args||![2,15].includes(list.AllowList.length))throw Error("targets");
    this.checks++;
  }
  warn_unused_duplicate(first:number,at:number,key:string,future:boolean){
    if(!future||key!=="inline")throw Error("duplicate");
    this.trace+="dup"+String(first)+":"+String(at);
  }
  expect_single(item:Item){
    if(item.value!=="empty")return item;
    this.trace+="empty";return null;
  }
  expect_string_literal(item:Item){
    if(item.value===null)this.trace+="literal";
    return item.value;
  }
  emit_err(e:Event){
    if(e.kind==="DuplicateAttribute"){
      if(e.diag!=="duplicate `rustc_force_inline` attributes"||e.warning!==null||
        e.suggestion?.code!==""||e.suggestion.span!==e.primary_span||e.suggestion.message!=="remove this attribute"||
        !e.span_note||e.span_note.message!=="attribute also specified here")throw Error("suggestion");
      this.trace+="dup"+String(e.primary_span)+":"+String(e.span_note.span);
    }else if(e.kind==="InlineForceInlineConflict"){
      if(!e.labels||!e.diag.includes("cannot be used together"))throw Error("conflict");
      for(const label of e.labels)this.trace+="conflict"+String(e.primary_span)+":"+String(label.span);
    }else throw Error("diagnostic");
  }
  warn_ill_formed_attribute_input(lint:typeof ILL_FORMED_ATTRIBUTE_INPUT){
    if(lint!==ILL_FORMED_ATTRIBUTE_INPUT)throw Error("lint identity");
    this.trace+="lint";
  }
  expected_specific_argument(at:number,args:string[]){this.trace+=args.join("/")+"/"+at;}
  verify(expected:string){if(this.trace!==expected)throw Error(this.trace+" != "+expected);this.trace="";}
}
const state=new Context(),accept=state as unknown as AcceptContext,finish=state as unknown as FinalizeContext;
function add(p:Parser,at:number,arg:ArgParser,force=false){
  state.attr_span=at;
  const [a,b]=p.ATTRIBUTES;
  const [,,,first]=a,[,,,second]=b;
  if(force)second(p,accept,arg);
  else first(p,accept,arg);
}
function result(p:Parser){
  const r=p.finalize(finish);
  if(r===null||typeof r==="number"||r.tag!==31||impl(r).is_extern_indicator())throw Error("kind");
  return r;
}
const first=new Parser();
add(first,3,value("empty"));add(first,4,value("unsupported"));add(first,5,value(null,"NameValue"));
add(first,6,value(null),true);
state.verify("emptyalways/never/27lintliteral");
if(first.finalize(finish)!==null||first.deferred_finalize_check()!==null)throw Error("invalid retained");
add(first,7,value("always"));add(first,8,value("never"));add(first,9,none,true);
state.verify("dup7:8conflict9:7");
const always=result(first);
if(always.v0!==Mode.Always||String(always.v1)!=="7")throw Error("duplicate replaced");
const forced=new Parser();
add(forced,11,value("需要內聯🦀"),true);add(forced,14,none);add(forced,16,value("x","NameValue"),true);
state.verify("conflict11:14dup16:11");
const special=result(forced).v0;
if(typeof special==="number"||special.v0.reason!=="需要內聯🦀"||String(special.v0.attr_span)!=="11")throw Error("reason");
const invalid=new Parser();
add(invalid,20,value(null,"NameValue"),true);
state.verify("literal");
const invalidArg=result(invalid).v0;
if(typeof invalidArg==="number"||invalidArg.v0.reason!==null)throw Error("invalid name-value");
const never=new Parser();add(never,24,value("never"));
const hint=new Parser();add(hint,25,none);
if(result(hint).v0!==Mode.Hint)throw Error("hint");
const pub=K.NoMangle(9 as unknown as Span);
type Input=Parameters<typeof impl>[0];
class Parsed{
  constructor(readonly v0:Input,readonly tag=0){}
}
class Hook {
  fired=false;
  constructor(readonly target:Target,readonly parsed_attrs:Parsed[]){}
  emit_lint(id:typeof UNUSED_ATTRIBUTES,event:typeof InlineIgnoredForExported,span:Span){
    if(id!==UNUSED_ATTRIBUTES||event!==InlineIgnoredForExported||!event.help?.includes("no_mangle")||String(span)!=="7")throw Error("event");
    this.fired=true;
  }
}
function run(target:Target,attrs:Parsed[],expected:boolean){
  const cx=new Hook(target,attrs),hook=first.deferred_finalize_check();
  if(!hook)throw Error("hook");
  hook.v0(cx as unknown as FinalizeCheckContext,hook.v1);
  if(cx.fired!==expected)throw Error("wrong target");
}
const visible=[new Parsed(always),new Parsed(pub)];
run(Target.Fn,visible,true);
run(Target.Closure,visible,true);
run(Target.Method(MethodKind.Inherent),visible,true);
run(Target.Method(MethodKind.TraitImpl),visible,true);
run(Target.Method({Trait:{body:true}}),visible,true);
run(Target.Method({Trait:{body:false}}),visible,false);
run(Target.Struct,visible,false);
run(Target.Fn,[new Parsed(pub,1)],false);
run(Target.Fn,[new Parsed(pub),new Parsed(result(never))],false);
if(state.checks!==13)throw Error("missing check");
console.log("deferred",special.v0.reason);
