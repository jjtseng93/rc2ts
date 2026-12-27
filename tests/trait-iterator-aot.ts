import {InstructionSetParser} from "../output/rustc_attr_parsing/src/attributes/instruction_set";
import type {AcceptContext,ArgParser} from "../output/rustc_attr_parsing/src/attributes/@instruction_set";

class PathSegments {
  private cursor=0;
  constructor(private readonly names:readonly string[]){}
  next(){
    if(this.cursor>1)throw Error("unexpected read past the instruction set");
    if(this.cursor===this.names.length)return null;
    const i=this.cursor++;
    return {name:this.names[i],span:"#"+i};
  }
}

class Input {
  readonly attr_span="outer";
  trace="";
  readonly sess;
  constructor(readonly pathNames:string[],supported=true){
    this.sess={target:{has_thumb_interworking:supported},opts:{target_triple:this}};
  }
  debug_tuple(){this.trace+="d";return "測試🦀-arm";}
  expect_single_element_list(_:unknown,at:string){
    this.trace+=at;return this.pathNames[0]==="empty"?null:this;
  }
  meta_item_no_args(){this.trace+="m";return this.pathNames[0]==="args"?null:this;}
  span(){return "meta";}
  path(){this.trace+="p";return this;}
  segments(){return new PathSegments(this.pathNames);}
  adcx(){this.trace+="a";return this;}
  dcx(){this.trace+="e";return this;}
  expected_specific_argument(at:string,valid:readonly string[]){this.trace+="!"+at+":"+valid.join("/");}
  emit_err({fields,primary,message}:{fields:{span:string};primary:string;message:string}){
    this.trace+="!"+primary+"="+fields.span+":"+message;
  }
}
for(const path of [["empty"],["args"],[],["arm"],["🦀","t32"],["arm","錯"],["arm","a32"],["arm","t32","unused"]]){
  const input=new Input(path);
  const result=InstructionSetParser.convert(input as unknown as AcceptContext,{} as ArgParser);
  console.log(input.trace+"="+JSON.stringify(result));
}
const bad=new Input(["arm","a32"],false);
InstructionSetParser.convert(bad as unknown as AcceptContext,{} as ArgParser);
console.log(bad.trace);
