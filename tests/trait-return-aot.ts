import {UnrollParser} from "../output/rustc_attr_parsing/src/attributes/unroll";
import type {AcceptContext,ArgParser} from "../output/rustc_attr_parsing/src/attributes/@unroll";
import {LitKind,LitIntType} from "../output/rustc_ast/src/ast.LitKind-LitIntType";

class Input {
  trace="";
  readonly inner_span="inside";
  constructor(readonly word:string|null,readonly n:bigint|null=null,readonly suffix=LitIntType.Unsuffixed){}
  expect_single(list:unknown){
    if(list!==this)throw Error("list");
    this.trace+="e";return this.word==="empty"?null:this;
  }
  as_lit(){
    this.trace+="l";
    if(this.n===null)return null;
    return {kind:{tag:this.word==="float"?LitKind.Float:LitKind.Int,int:this,suffix:this.suffix}};
  }
  get(){this.trace+="g";return this.n;}
  meta_item_no_args(){this.trace+="m";return this.word===null?null:this;}
  path(){this.trace+="p";return this;}
  word_sym(){this.trace+="s";return this.word;}
  span(){return "item";}
  adcx(){return this;}
  expected_list_or_no_args(at:string){this.trace+="!"+at;}
  expected_integer_literal_in_range(at:string,a:number,b:number){this.trace+="!"+at+a+".."+b;}
  expected_specific_argument(at:string,valid:string[]){this.trace+="!"+at+valid.join("/");}
}
function invoke(input:Input,tag:string){
  const result=UnrollParser.convert(input as unknown as AcceptContext,{tag,v0:input} as unknown as ArgParser);
  console.log(input.trace+"="+JSON.stringify(result));
}
invoke(new Input(null),"NoArgs");
invoke(new Input(null),"NameValue");
for(const word of ["empty","full","never","未定🦀",null])invoke(new Input(word),"List");
for(const n of [0n,1n,4294967295n,4294967296n,(1n<<128n)-1n])invoke(new Input(null,n),"List");
invoke(new Input("float",13n),"List");
invoke(new Input(null,13n,LitIntType.Unsigned),"List");
