import {RustcAutodiffParser as Parser} from "../output/rustc_attr_parsing/src/attributes/autodiff";
import {MetaItemOrLitParser as Tag,SliceIter,DiffActivity as A,DiffMode as M,
  type RustcAutodiff,type ArgParser,type AcceptContext} from "../output/rustc_attr_parsing/src/attributes/autodiff.imports";
import {LitKind,LitIntType} from "../output/rustc_ast/src/ast.LitKind-LitIntType";

class Location {
  constructor(readonly lo:number,readonly end=77){}
  hi(){return this.end;}
  with_lo(lo:number){return new Location(lo,this.end);}
}
const span=new Location(42);
class Meta {
  constructor(readonly text:string|null,readonly nested=false){}
  args(){return this.nested;}
  span(){return span;}
  path(){return this;}
  word(){
    if(this.text==="panic")throw Error("read after error");
    return this.text===null?null:{span,as_str:()=>this.text};
  }
}
class Integer {
  constructor(readonly text:bigint){}
  get(){return this.text;}
}
class Item {
  constructor(readonly tag:Tag,readonly meta:Meta|null,readonly lit:{kind:{tag:LitKind;int:Integer;suffix:LitIntType}}|null){}
  meta_item(){return this.meta;}
  span(){return span;}
}
function word(s:string|null,nested=false){
  return new Item(Tag.MetaItemParser,new Meta(s,nested),null);
}
function lit(n:bigint,tag=LitKind.Int){
  const kind={tag,int:new Integer(n),suffix:LitIntType.Unsigned};
  return new Item(Tag.Lit,null,{kind});
}
class Context{
  readonly attr_span=span;
  trace="";
  adcx(){return this;}
  expect_no_args(flag:boolean){
    if(flag){this.trace+="args";return null;}
    return undefined;
  }
  expected_list_or_no_args(at:Location){this.trace+="list"+at.lo;}
  expected_identifier(at:Location){this.trace+="ident"+at.lo;}
  expected_at_least_one_argument(at:Location){this.trace+="empty"+at.lo;}
  expected_specific_argument(at:Location,choices:readonly string[]){this.trace+=choices.join("/")+at.lo;}
}
function run(expected:string,items:Item[],tag="List"){
  const cx=new Context(),iter=new SliceIter(items);
  const args={tag,v0:{span,mixed(){return iter;}}};
  const attr=Parser.convert(cx as unknown as AcceptContext,args as unknown as ArgParser);
  if(cx.trace!==expected)throw Error(cx.trace+" !== "+expected);
  if(attr===null){
    if(!expected)throw Error("missing result");
    return null;
  }
  if(expected||typeof attr==="number"||attr.tag!==100)throw Error("tag");
  return attr.v0 as RustcAutodiff|null;
}
const mode=word("Forward"),active=word("Dual"),last=word("Const");
const modes=M.all_modes().join("/"),activities=A.all_activities().join("/");
if(run("",[],"NoArgs")!==null)throw Error("no args");
run("list42",[],"NameValue");
run("empty42",[]);
run("ident42",[lit(7n)]);
run("ident42",[word(null)]);
run("args",[word("Reverse",true)]);
run(modes+"42",[word("反向🦀"),word("panic")]);
run(activities+"77",[mode]);
run(activities+"77",[mode,lit(5n)]);
run(activities+"42",[mode,lit(4294967296n),word("panic")]);
run(activities+"42",[mode,lit(5n,LitKind.Float)]);
run(activities+"42",[mode,word("bad"),word("panic")]);
run(activities+"42",[mode,word(null)]);
run("args",[mode,word("Dual",true)]);
for(const width of [0n,1n,4294967295n]){
  const result=run("",[mode,lit(width),active,last]);
  if(!result||result.width!==Number(width)||result.mode!==M.Forward||result.ret_activity!==A.Const||
    result.input_activity.as_slice().length!==1||result.input_activity.as_slice()[0]!==A.Dual)throw Error("invalid width");
}
const output=run("",[word("Reverse"),word("Active")]);
if(!output||output.mode!==M.Reverse||output.width!==1||!output.input_activity.is_empty()||output.ret_activity!==A.Active)throw Error("default");
console.log(Parser.PATH.join(),Parser.TEMPLATE.list?.join(),modes);
