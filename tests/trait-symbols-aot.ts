import {CoroutineParser} from "../output/rustc_attr_parsing/src/attributes/body";
import {SplatParser} from "../output/rustc_attr_parsing/src/attributes/splat";
import {LoopMatchParser,ConstContinueParser} from "../output/rustc_attr_parsing/src/attributes/loop_match";
import {CfiEncodingParser} from "../output/rustc_attr_parsing/src/attributes/cfi_encoding";
import type {AcceptContext,ArgParser} from "../output/rustc_attr_parsing/src/attributes/@cfi_encoding";
import type {Span} from "../output/rustc_attr_parsing/src/attributes/@loop_match";

const span={id:1} as unknown as Span;
console.log(CoroutineParser.PATH[0],SplatParser.PATH[0],JSON.stringify([CoroutineParser.CREATE(span),SplatParser.CREATE(span)]));
console.log(LoopMatchParser.PATH[0],ConstContinueParser.PATH[0],CfiEncodingParser.PATH[0]);
console.log(JSON.stringify([LoopMatchParser.CREATE(span),ConstContinueParser.CREATE(span)]));
let trace="";
class Context{
  readonly attr_span={id:1};
  readonly value_span={id:2};
  constructor(readonly i:number){}
  expect_name_value(args:unknown,span:unknown,name:string){
    if(span!==this.attr_span||name!=="cfi_encoding"||args!==this)throw Error("bad argument");
    trace+="n";return this.i===0?null:this;
  }
  expect_string_literal(nv:unknown){
    if(nv!==this)throw Error("wrong name-value");
    trace+="s";return this.i===1?null:this.i===2?"\u0085　\t":"  型別🦀  ";
  }
  adcx(){return this;}
  expected_non_empty_string_literal(span:unknown){if(span!==this.value_span)throw Error("wrong diagnostic");trace+="!";}
}
for(let i=0;i<4;i++){
  trace="";const cx=new Context(i);
  const attr=CfiEncodingParser.convert(cx as unknown as AcceptContext,cx as unknown as ArgParser);
  console.log(trace,JSON.stringify(attr));
}

import {MustNotSuspendParser as Suspend} from "../output/rustc_attr_parsing/src/attributes/must_not_suspend";
import type * as Input from "../output/rustc_attr_parsing/src/attributes/@must_not_suspend";
const template=Suspend.TEMPLATE;
if(!template.word||template.list?.[0]!=="count"||template.one_of.length||template.docs!==null||
   template.name_value_str!==null)throw Error("macro defaults");
for(const tag of ["NoArgs","NameValue","List"]){
  trace="";
  const payload={span};
  const cx={
    expect_string_literal(value:unknown){if(value!==payload)throw Error("invalid input");trace+="s";return "休眠🦀";},
    adcx(){return this;},
    expected_nv_or_no_args(value:unknown){if(value!==span)throw Error("invalid span");trace+="!";}
  };
  const value=Suspend.convert(cx as unknown as Input.AcceptContext,{tag,v0:payload} as unknown as Input.ArgParser);
  console.log(tag+trace,JSON.stringify(value));
}
