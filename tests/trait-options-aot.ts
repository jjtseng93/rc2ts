// One AcceptContext must handle two concrete ExpectNameValue inputs.
// Log the event order and use different spans to detect early evaluation,
// missing short-circuits, or selecting the enclosing span by mistake.
import {IgnoreParser,ShouldPanicParser,RustcAbiParser,TestRunnerParser,
  ReexportTestHarnessMainParser,RustcTestMarkerParser}
  from "../output/rustc_attr_parsing/src/attributes/test_attrs";
import type {AcceptContext,ArgParser} from "../output/rustc_attr_parsing/src/attributes/@test_attrs";
import {ILL_FORMED_ATTRIBUTE_INPUT} from "../output/rustc_lint_defs/src/builtin";

const attr={id:1},inner={id:2},itemSpan={id:3},valueSpan={id:4},listSpan={id:5};

class State{
  events="";
  readonly text:string;
  constructor(readonly i:number){
    this.text=i===20?"\u0085　\t":i===21?"\uFEFF":i===22?"\n　測試🦀\t":"例🍊";
  }
}
class Path{
  constructor(readonly s:State){}
  get _0(){return this;}
  clone(){this.s.events+="C";return {path:"程式::執行"};}
  word_sym(){this.s.events+="W";return this.s.i===11?"assert_eq":this.s.i===12?"debug":this.s.i===13?"unknown":null;}
  to_string(){this.s.events+="T";return "路徑🚀";}
}
class Meta{
  constructor(readonly s:State){}
  args(){this.s.events+="A";return this;}
  as_no_args(){this.s.events+="R";return this.s.i===6?{ok:false,error:inner}:{ok:true,value:undefined};}
  path(){this.s.events+="P";return new Path(this.s);}
  span(){this.s.events+="s";return itemSpan;}
}
class Item{
  expect_name_value(s:unknown,key:string){
    this.s.events+=s===itemSpan&&key==="expected"?"B":"wrong";
    const field={name:this.s.i===9?"unexpected":"expected"},nv=new Data(this.s);
    return this.s.i===10?null:{_0:field,_1:nv};
  }

  constructor(readonly s:State){}
  meta_item(){this.s.events+="M";return this.s.i===5?null:new Meta(this.s);}
  meta_item_no_args(){this.s.events+="N";return this.s.i===15||this.s.i===18?null:new Meta(this.s);}
  span(){this.s.events+="i";return itemSpan;}
}
class Data{
  readonly span=listSpan;
  readonly value_span=valueSpan;
  constructor(readonly s:State){}
  as_single(){this.s.events+="S";return this.s.i===4?null:new Item(this.s);}
  value_as_str(){this.s.events+="V";return this.s.i===2?null:this.s.text;}
}
class Args{
  expect_name_value(s:unknown,key:string){
    const expected=this.s.i<23?"rustc_test_marker":"reexport_test_harness_main";
    this.s.events+=key!==expected?"wrong":s===inner?"I":s===attr?"O":"wrong";
    return this.s.i===25?null:this.v0;
  }

  readonly tag:string;
  readonly v0:Data;
  constructor(readonly s:State){
    const i=s.i;
    this.tag=i===0?"NoArgs":i===1||i===2||i>=20?"NameValue":"List";
    this.v0=new Data(s);
  }
  as_list(){this.s.events+="L";return this.s.i===16?null:this.v0;}
  span(){this.s.events+="s";return this.s.i===24?null:attr;}
}
class Context{
  readonly attr_span=attr;
  get inner_span(){this.s.events+="d";return inner;}
  constructor(readonly s:State){}
  adcx(){this.s.events+="!";return this;}
  warn_ill_formed_attribute_input(lint:unknown){
    this.s.events+=lint===ILL_FORMED_ATTRIBUTE_INPUT?"lint":"wrong";
  }
  warn_ill_formed_attribute_input_with_help(lint:unknown,help:string|null){
    this.s.events+=(lint===ILL_FORMED_ATTRIBUTE_INPUT?"help":"wrong")+"("+help+")";
  }
  expected_specific_argument_strings(s:unknown,keys:readonly string[]){
    this.s.events+=(s===listSpan?"bad":"wrong")+keys.join("/");
  }
  expected_specific_argument_and_list(s:unknown,keys:readonly string[]){
    this.s.events+=(s===attr?"list":"wrong")+keys.join("/");
  }
  expected_specific_argument(s:unknown,keys:readonly string[]){
    this.s.events+=(s===listSpan?"outer":s===itemSpan?"inner":"wrong")+keys.join("/");
  }
  expected_not_literal(s:unknown){this.s.events+=s===itemSpan?"literal":"wrong";}
  expected_non_empty_string_literal(s:unknown){this.s.events+=s===valueSpan?"empty":"wrong";}
  expect_single(l:Data){this.s.events+=l.span===listSpan?"E":"wrong";return this.s.i===8?null:new Item(this.s);}
  expect_single_element_list(a:Args,s:unknown){
    this.s.events+=a.tag==="List"&&s===attr?"E":"wrong";return this.s.i===17?null:new Item(this.s);
  }
  expect_name_value(a:Item|Args,s:unknown,key:string){return a.expect_name_value(s,key);}
  expect_string_literal(n:Data){
    this.s.events+="Q";return this.s.i===26?null:n.s.text;
  }
}
function check(i:number){
  const trace=new State(i);
  const cx=new Context(trace) as unknown as AcceptContext;
  const args=new Args(trace) as unknown as ArgParser;
  const result=i<7?IgnoreParser.convert(cx,args):
    i<11?ShouldPanicParser.convert(cx,args):
    i<17?RustcAbiParser.convert(cx,args):
    i<20?TestRunnerParser.convert(cx,args):
    i<23?RustcTestMarkerParser.convert(cx,args):ReexportTestHarnessMainParser.convert(cx,args);
  console.log(i,trace.events,JSON.stringify(result));
}

for(let i=0;i<27;i++)check(i);