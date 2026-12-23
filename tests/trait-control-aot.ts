import {RustcSkipDuringMethodDispatchParser as Parser} from "../output/rustc_attr_parsing/src/attributes/traits";
import type {AcceptContext,ArgParser,Span} from "../output/rustc_attr_parsing/src/attributes/@traits";

const args={} as ArgParser;
const attribute={} as Span;
const list={} as Span;
const literal={} as Span;
const path={} as Span;
const item={} as Span;
class Argument {
  constructor(readonly key:string){}
  span(){return literal;}
  meta_item(){return this.key==="literal"?null:new Meta(this.key);}
}
class Meta {
  constructor(readonly key:string){}
  span(){return item;}
  path(){return new Path(this.key);}
  args(){return args;}
}
class Path {
  constructor(readonly key:string){}
  word_sym(){return this.key==="nonword"?null:this.key;}
  span(){return path;}
}
function run(values:string[],missing=false){
  const entries:Argument[]=[];
  for(const key of values)entries.push(new Argument(key));
  let calls="";
  const cx={
    attr_span:attribute,
    expect_list(a:ArgParser,s:Span){
      calls+=a===args&&s===attribute?"L":"!";
      return missing?null:{
        span:list,
        is_empty(){return entries.length===0;},
        mixed(){calls+="I";return entries;},
      };
    },
    expect_no_args(a:ArgParser){calls+=a===args?"N":"!";return null;},
    adcx(){return {
      expected_at_least_one_argument(s:Span){calls+=s===list?"E":"!";},
      expected_not_literal(s:Span){calls+=s===literal?"T":"!";},
      expected_specific_argument(s:Span,options:readonly string[]){
        calls+=s===path&&options[0]==="array"&&options[1]==="boxed_slice"?"S":"!";
      },
      duplicate_key(s:Span,key:string){calls+=s===item?"D("+key+")":"!";},
    };},
  };
  const result=Parser.convert(cx as unknown as AcceptContext,args);
  console.log(calls,JSON.stringify(result));
}
run([],true);
run([]);
run(["array"]);
run(["boxed_slice"]);
run(["🦀","literal","nonword"]);
run(["array","array","literal","boxed_slice","boxed_slice","other","array"]);
