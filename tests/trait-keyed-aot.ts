import {CustomMirParser} from "../output/rustc_attr_parsing/src/attributes/prototype";
import {SliceIter, MirDialect as D, MirPhase as P,
  type AcceptContext,type ArgParser,type Event} from "../output/rustc_attr_parsing/src/attributes/prototype.imports";

class Item {
  constructor(readonly name:string,readonly value:string|null,readonly value_span:number){}
  span(){return this.value_span-1;}
}
class Context {
  readonly attr_span=4;
  trace="";
  adcx(){return this;}
  expect_list(items:Item[]|null,span:number){
    if(items===null){this.trace+="list"+span;return null;}
    return {mixed(){return new SliceIter(items!);}};
  }
  expect_name_value(item:Item,span:number,key:string|null){
    if(key!==null||item.name==="panic")throw Error("unexpected read");
    if(!item.name){this.trace+="key"+span;return null;}
    return [{name:item.name},item];
  }
  expect_string_literal(value:Item){
    if(value.value===null)this.trace+="literal"+value.value_span;
    return value.value;
  }
  duplicate_key(span:number,key:string){this.trace+="duplicate:"+key+span;}
  expected_specific_argument(span:number,choices:readonly string[]){this.trace+=choices.join("/")+span;}
  emit_err(event:Event){
    if((event.primary_span as unknown as number)!==this.attr_span)throw Error("primary span");
    this.trace+=event.diag;
    for(const label of event.labels!)this.trace+="/"+label.label+String(label.span);
    if("dialect_span" in event.payload){
      if(String(event.payload.dialect_span)!=="12"||String(event.payload.phase_span)!=="21")throw Error("labels");
    }
  }
}
function run(input:Item[]|null,expected:string,dialect:D|null=null,phase:P|null=null){
  const state=new Context();
  const out=CustomMirParser.convert(state as unknown as AcceptContext,input as unknown as ArgParser);
  if(state.trace!==expected)throw Error(state.trace+" != "+expected);
  if(expected){if(out!==null)throw Error("invalid input accepted");return;}
  if(out===null||typeof out==="number"||out.tag!==15)throw Error("tag");
  if((out.v0===null)!==(dialect===null)||(out.v1===null)!==(phase===null))throw Error("unexpected None");
  if(out.v0){
    const [tag,span]=out.v0;
    if(typeof tag!=="number"||tag!==dialect||String(span)!=="12")throw Error("dialect");
  }
  if(out.v1){
    const [tag,span]=out.v1;
    if(typeof tag!=="number"||tag!==phase||String(span)!=="21")throw Error("phase");
  }
}
const built=new Item("dialect","built",12),analysis=new Item("dialect","analysis",12),runtime=new Item("dialect","runtime",12);
const optimized=new Item("phase","optimized",21),initial=new Item("phase","initial",21),post=new Item("phase","post-cleanup",21);
const missing="`dialect` key required/`phase` argument requires a `dialect` argument21";
const labels="/this dialect...12/... is not compatible with this phase21";
run(null,"list4");
run([],"");
run([runtime,optimized],"",D.Runtime,P.Optimized);
run([post,analysis],"",D.Analysis,P.PostCleanup);
run([analysis,initial],"",D.Analysis,P.Initial);
run([built],"",D.Built);
run([post],missing);
run([built,initial],"the built dialect is not compatible with the initial phase"+labels);
run([analysis,optimized],"the analysis dialect is not compatible with the optimized phase"+labels);
run([built,post],"the built dialect is not compatible with the post-cleanup phase"+labels);
run([new Item("","",16),new Item("panic",null,17)],"key15");
run([new Item("演算🦀","",16),new Item("phase",null,17)],"dialect/phase15literal17");
run([analysis,new Item("dialect",null,20)],"duplicate:dialect19");
run([analysis,new Item("phase","post_cleanup",21)],"initial/post-cleanup/optimized21");
run([new Item("dialect","未知🦀",12),post],"analysis/built/runtime12"+missing);
console.log("CustomMir #15 analysis/built/runtime initial/post-cleanup/optimized");
