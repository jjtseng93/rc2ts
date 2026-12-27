import {ConfusablesParser as Parser} from "../output/rustc_attr_parsing/src/attributes/confusables";
import type {AcceptContext,ArgParser,Span,FinalizeContext} from "../output/rustc_attr_parsing/src/attributes/@confusables";

const argument={} as ArgParser,finish={} as FinalizeContext;
class Param{
  constructor(readonly text:string|null){}
}
class List {
  constructor(readonly items:Param[]){}
  is_empty(){return this.items.length===0;}
  mixed(){return this.items;}
}
class Context{
  events="";
  constructor(readonly attr_span:Span,readonly list:List|null){}
  expect_list(value:ArgParser,s:Span){
    if(value!==argument||s!==this.attr_span)throw Error("wrong input");
    this.events+="L";
    return this.list;
  }
  expect_string_literal(value:Param){
    this.events+=value.text===null?"?":"!";
    return value.text;
  }
  emit_err(diag:Parameters<AcceptContext["emit_err"]>[0]){
    if(diag.fields.span!==this.attr_span||diag.primary!=="span"||diag.message!=="expected at least one confusable name")
      throw Error("invalid diagnostic");
    this.events+="E";
  }
}
const parser=new Parser();
const accept=parser.ATTRIBUTES[0][3];
function apply(place:string,list:List|null){
  const ctx=new Context(place as unknown as Span,list);
  accept(parser,ctx as unknown as AcceptContext,argument);
  console.log(ctx.events,parser.first_span,parser.confusables.iter().join("|"));
}
apply("未列",null);
apply("空",new List([]));
apply("內容",new List([new Param("🐋"),new Param(null),new Param(""),new Param("棱")]));
apply("重複",new List([new Param("🐋")]));
const fresh=new Parser();
console.log(fresh.finalize(finish),parser.deferred_finalize_check());
const value=parser.finalize(finish);
if(value===null||typeof value==="number"||value.tag!==110||value.v0.confusables!==parser.confusables)throw Error("result");
console.log(value.tag,value.v0.confusables.iter().length);
