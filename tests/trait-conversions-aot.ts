import {PathParser} from "../output/rustc_attr_parsing/src/attributes/path";
import {RustcAllocatorZeroedVariantParser as Allocator} from "../output/rustc_attr_parsing/src/attributes/rustc_allocator";
import type {AcceptContext,ArgParser} from "../output/rustc_attr_parsing/src/attributes/@path";
import type {Span} from "../output/rustc_span/src/span_encoding.types";

const span={} as Span;
const args={} as ArgParser;
type NameValue=NonNullable<ReturnType<AcceptContext["expect_name_value"]>>;
const nv={} as NameValue;

function convert(text:string|null,missing:boolean){
  let calls="";
  const cx={
    attr_span:span,
    expect_name_value(arg:ArgParser,s:Span,name:string|null){
      calls+=arg===args&&s===span&&name===null?"a":"!";
      return missing?null:nv;
    },
    expect_string_literal(value:NameValue){
      calls+=value===nv?"b":"!";
      return text;
    },
  } as AcceptContext;
  const path=PathParser.convert(cx,args);
  const variant=Allocator.convert(cx,args);
  console.log(calls,JSON.stringify(path),JSON.stringify(variant));
}
convert("路徑/🦀.rs",false);
convert("",false);
convert(null,false);
convert("unused",true);
