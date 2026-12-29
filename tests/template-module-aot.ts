import {template as t,AttributeTemplate as A} from "../output/rustc_attr_parsing/src/template";
import {ParsedDescription as P} from "../output/rustc_attr_parsing/src/template.inputs";
import {DoNotRecommendParser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/do_not_recommend";
import {Safety} from "../output/rustc_ast/src/ast.partial";
import {DUMMY_SP} from "../src/token-compat";

const list=["😀","\uE000"],word="語",link="🦀";
const cases=[
  A.default(), A.clone(t.Word()), t.Word_link(link), t.List(list), t.List_link(list,link),
  t.OneOf(list), t.NameValueStr_list(list), t.NameValueStr_list_link(list,link),
  t.NameValueStr(word), t.NameValueStr_link(word,link),
  t.Word_List(list), t.Word_List_link(list,link),
  t.Word_NameValueStr(word), t.Word_NameValueStr_link(word,link),
  t.List_NameValueStr(list,word), t.List_NameValueStr_link(list,word,link),
  t.Word_List_NameValueStr(list,word), t.Word_List_NameValueStr_link(list,word,link),
  DoNotRecommendParser.TEMPLATE,
];
for(const c of cases){
  const values=A.suggestions(c,P.Attribute,Safety.Default,"屬性");
  console.log(c.docs??"",values.join("|"));
}
console.log(A.suggestions(t.List(list),P.Macro,Safety.Unsafe(DUMMY_SP),"巨集").join("|"));
