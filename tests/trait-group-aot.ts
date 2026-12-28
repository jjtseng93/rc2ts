import {MacroUseParser as Use, MacroExportParser as Export, MacroEscapeParser as Escape,
  AllowInternalUnsafeParser as Unsafe, RustcProcMacroDeclsParser as Decls,
  CollapseDebugInfoParser as Debug} from "../output/rustc_attr_parsing/src/attributes/macro_attrs";
import {MacroUseArgs,SliceIter,AstTarget,Target,AttributeKind as K,CollapseMacroDebuginfo as Info,
  INVALID_MACRO_EXPORT_ARGUMENTS as warning,type Ident,type Span,type FinalizeCheckContext,type FinalizeContext,
  type AcceptContext,type ArgParser,type Event} from "../output/rustc_attr_parsing/src/attributes/macro_attrs.imports";
import type {Event as MacroEvent} from "../output/rustc_attr_parsing/src/attributes/macro_attrs.check_macro_only.imports";

class Item {
  constructor(readonly name:string,private at=15,private nested=false){}
  span(){return this.at;}
  args(){return this.nested;}
  path(){return this;}
  word(){return this.name.includes("::")?null:this;}
  word_sym(){return this.word()?.name??null;}
  word_is(name:string){return this.word_sym()===name;}
  meta_item(){
    if(this.name==="panic")throw Error("unexpected read");
    return this.name==="literal"?null:this;
  }
  meta_item_no_args(){return this.nested?null:this.meta_item();}
}
class List {
  readonly span=24;
  constructor(private items:Item[]){}
  is_empty(){return !this.items.length;}
  as_single(){return this.items.length===1?this.items[0]:null;}
  mixed(){return new SliceIter(this.items);}
  args_span(){return this.span;}
}
class Args {
  constructor(readonly tag:string,readonly v0:List){}
}
function args(...entries:Item[]){return new Args("List",new List(entries)) as unknown as ArgParser;}
const none=new Args("NoArgs",new List([])) as unknown as ArgParser;
const bad=new Args("NameValue",new List([])) as unknown as ArgParser;
class Context {
  attr_span=42;
  trace="";
  adcx(){return this;}
  warn_unused_duplicate(used:number,other:number,name:string,future:boolean){
    if(name!=="macro_use"||future)throw Error("wrong warning");
    this.trace+="dup"+String(used)+"/"+String(other);
  }
  warn_empty_attribute(at:number){this.trace+="empty"+at;}
  expected_identifier(at:number){this.trace+="ident"+at;}
  expected_not_literal(at:number){this.trace+="literal"+at;}
  expected_list_or_no_args(at:number){this.trace+="list"+at;}
  expected_specific_argument(at:number,options:readonly string[]){this.trace+=options.join("/")+at;}
  warn_ill_formed_attribute_input(id:typeof warning){if(id!==warning)throw Error("unexpected lint");this.trace+="lint";}
  expect_no_args(nested:boolean){
    if(nested){this.trace+="args";return null;}
    return undefined;
  }
  expect_single_element_list(input:Args,span:number){
    const item=input.tag==="List"?input.v0.as_single():null;
    if(!item)this.trace+="single"+span;
    return item;
  }
  emit_err(diag:Event|MacroEvent){this.trace+=diag.diag+String(diag.primary_span);}
  verify(expected:string){
    if(this.trace!==expected)throw Error(this.trace+" != "+expected);
    this.trace="";
  }
}
const state=new Context(),cx=state as unknown as AcceptContext,finish=state as unknown as FinalizeContext;
const first=new Item("巨集🦀"),second=new Item("identifier"),literal=new Item("literal",27);
function add(group:Use,at:number,input:ArgParser){
  state.attr_span=at;
  group.ATTRIBUTES[0][3](group,cx,input);
}
const list=new Use();
if(list.finalize(finish)!==null)throw Error("empty");
add(list,5,args(first,literal,new Item("nested",18,true),new Item("p::q",30),second));
state.verify("ident27argsident30");
const chosen=list.finalize(finish);
if(chosen===null||typeof chosen==="number"||chosen.tag!==52||String(chosen.v0.span)!=="5")throw Error("selection");
const data=chosen.v0.arguments;
if(data.tag===MacroUseArgs.UseAll.tag||data.v0.as_slice().length!==2||data.v0.as_slice().indexOf(first as unknown as Ident)!==0)throw Error("values");
const use=new Use();
add(use,11,args());
add(use,13,bad);
add(use,15,args(first));
add(use,17,args(second));
add(use,23,none);
add(use,27,none);
add(use,30,args(new Item("panic")));
state.verify("empty24list24dup23/15dup23/17dup23/27dup23/30");
const all=use.finalize(finish);
if(all===null||typeof all==="number"||all.tag!==52||all.v0.arguments!==MacroUseArgs.UseAll||String(all.v0.span)!=="23")throw Error("all");
if(Escape.ALLOWED_TARGETS!==use.ALLOWED_TARGETS)throw Error("metadata");
const span=35 as unknown as Span;
if(Escape.CREATE(span)!==50||Decls.CREATE(span)!==167)throw Error("constructor");
const unsafe=Unsafe.CREATE(span);
if(typeof unsafe==="number"||unsafe.tag!==0||unsafe.v0!==span)throw Error("span");
function directive(input:ArgParser,flag:boolean|null){
  const out=Export.convert(cx,input);
  if(flag===null){if(out!==null)throw Error("invalid input");return;}
  if(out===null||typeof out==="number"||out.tag!==51||!("local_inner_macros" in out.v0)||out.v0.local_inner_macros!==flag)throw Error("flag");
}
directive(none,false);
directive(args(new Item("local_inner_macros")),true);
directive(args(first),null);directive(args(),null);directive(bad,null);
state.verify("lintlintlist24");
function info(input:ArgParser,kind:Info|null){
  const out=Debug.convert(cx,input);
  if(kind===null){if(out!==null)throw Error("invalid choice");return;}
  if(out===null||typeof out==="number"||out.tag!==8||out.v0!==kind)throw Error("choice");
}
info(args(new Item("external")),Info.External);
info(args(new Item("yes",10,true)),Info.Yes);
info(args(new Item("no")),Info.No);
info(args(first),null);info(args(literal),null);info(none,null);
state.verify("argsyes/no/external15literal27single30");
class Parsed{readonly tag=0; constructor(private unit:number){} get v0(){return this.unit;}}
function hook(tag:string,rules:boolean){
  const data={ast_target:{tag,v1:{macro_rules:rules}},target:Target.Fn,target_span:14,
    parsed_attrs:[new Parsed(K.ProcMacro)],emit_err(diag:Event|MacroEvent){state.emit_err(diag);}};
  Unsafe.finalize_check(data as unknown as FinalizeCheckContext,span);
  Export.finalize_check(data as unknown as FinalizeCheckContext,span);
}
hook(AstTarget.Fn,false);hook(AstTarget.MacroDef,true);state.verify("");
hook(AstTarget.MacroDef,false);state.verify("`#[macro_export]` is not allowed on declarative macro definitions35");
console.log("macro_use 巨集🦀 + macro_export");
