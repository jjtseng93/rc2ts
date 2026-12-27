import {NoLinkParser} from "../output/rustc_attr_parsing/src/attributes/no_link";
import {NO_LINK_ATTRIBUTES} from "../output/rustc_lint_defs/src/builtin";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import type {FinalizeCheckContext,Span} from "../output/rustc_attr_parsing/src/attributes/@no_link";

const span={text:"測試🦀"} as unknown as Span;
const context={emit_lint(lint:typeof NO_LINK_ATTRIBUTES,message:string,where:Span){
  console.log(lint===NO_LINK_ATTRIBUTES,message,where===span);
}} as FinalizeCheckContext;
console.log(NoLinkParser.PATH[0],NoLinkParser.CREATE(span)===AttributeKind.NoLink);
NoLinkParser.finalize_check(context,span);
