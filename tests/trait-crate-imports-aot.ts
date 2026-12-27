import {DoNotRecommendParser as Parser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/do_not_recommend";
import {ArgParser,template,type AcceptContext} from "../output/rustc_attr_parsing/src/attributes/diagnostic/do_not_recommend.imports";
import {MALFORMED_DIAGNOSTIC_ATTRIBUTES} from "../output/rustc_lint_defs/src/builtin";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";

const span={text:"測試🦀"} as unknown as AcceptContext["attr_span"];
const context={attr_span:span,emit_lint(lint:typeof MALFORMED_DIAGNOSTIC_ATTRIBUTES,message:string,where:typeof span){
  console.log(lint===MALFORMED_DIAGNOSTIC_ATTRIBUTES,message,where===span);
}} as AcceptContext;
console.log(Parser.PATH.join("::"),Parser.TEMPLATE.word,Parser.TEMPLATE.one_of!==template.Word().one_of);
console.log(Parser.convert(context,{tag:ArgParser.NoArgs} as ArgParser)===AttributeKind.DoNotRecommend);
console.log(Parser.convert(context,{tag:"List",v0:{}} as unknown as ArgParser)===AttributeKind.DoNotRecommend);
console.log(Parser.convert(context,{tag:"NameValue",v0:{}} as unknown as ArgParser)===AttributeKind.DoNotRecommend);

// The same macro is used by a second parser without a diagnostic.
import {RustcDummyParser as Dummy} from "../output/rustc_attr_parsing/src/attributes/dummy";
import type {AcceptContext as DummyContext,ArgParser as DummyArgs} from "../output/rustc_attr_parsing/src/attributes/dummy.imports";
const order:string[]=[];
const got=Dummy.convert(
  {ignore_target_checks(){order.push("target");}} as DummyContext,
  {ignore_args(){order.push("args");}} as DummyArgs,
);
console.log(Dummy.PATH[0],Dummy.TEMPLATE.word,Dummy.TEMPLATE.one_of!==Parser.TEMPLATE.one_of,
  got===AttributeKind.RustcDummy,order.join(","));
