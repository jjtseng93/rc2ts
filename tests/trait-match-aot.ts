import {MustUseParser} from "../output/rustc_attr_parsing/src/attributes/must_use";
import type {AcceptContext,ArgParser} from "../output/rustc_attr_parsing/src/attributes/@must_use";
import type {Span} from "../output/rustc_span/src/span_encoding.types";

function convert(kind:string,reason:string|null){
  let calls="";
  const span={id:1} as unknown as Span;
  const reported={id:2} as unknown as Span;
  const arg={span:reported};
  const cx={
    attr_span:span,
    expect_string_literal(value:unknown){
      calls+=value===arg?"read":"bad";
      this.attr_span=reported;
      return reason;
    },
    adcx(){
      calls+="diag";
      return {
        expected_nv_or_no_args(s:Span){
          calls+=s===reported?"-span":"-bad";
          return {};
        },
      };
    },
  };
  const input={tag:kind,v0:arg};
  const result=MustUseParser.convert(cx as unknown as AcceptContext,input as unknown as ArgParser);
  console.log(kind,calls||"-",JSON.stringify(result));
}
convert("NoArgs","ignore");
convert("NameValue","別忘了🦀");
convert("NameValue","");
convert("NameValue",null);
convert("List","ignored");
