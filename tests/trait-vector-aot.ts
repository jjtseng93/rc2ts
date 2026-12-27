import {RustcDumpLayoutParser as Layout,RustcShowSpans as Spans,
 RustcDumpDefPathParser as Path,RustcDumpUserArgsParser as UserArgs}
 from "../output/rustc_attr_parsing/src/attributes/rustc_dump";
import type {AcceptContext,ArgParser,Span} from "../output/rustc_attr_parsing/src/attributes/@rustc_dump";
import {ThinVec} from "../src/collections";
import {RustcDumpLayoutKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";

class Ident{constructor(readonly name:string,readonly span:string){}}
class Meta{
  readonly found:Ident|null;
  constructor(readonly name:string){this.found=name==="invalid"?null:new Ident(name,name);}
  span(){return this.name;}
  meta_item_no_args(){return this.name==="literal"?null:this;}
  ident(){return this.found;}
}
class Context{
  trace="";
  attr_span={index:7};
  constructor(readonly items:Meta[]|null){}
  expect_no_args(){return this.items===null?null:undefined;}
  expect_list(arg:unknown,span:unknown){
    if(arg!==this||span!==this.attr_span)throw Error("invalid context");
    return this.items===null?null:this;
  }
  mixed(){return this.items;}
  adcx(){return this;}
  expected_not_literal(pos:string){this.trace+="L"+pos;}
  expected_identifier(pos:string){this.trace+="I"+pos;}
  expected_specific_argument(pos:string,options:readonly string[]){this.trace+="?"+pos+options.length;}
}
for(const names of [null,[],["align","debug","🦀","literal","size"],["size","invalid","align"],
    ["expr","generic_args","path","literal","ty"],["expr","invalid"],["backend_repr","homogeneous_aggregate","largest_niche"]]){
  const state=new Context(names===null?null:names.map(name=>new Meta(name)));
  const cx=state as unknown as AcceptContext,args=state as unknown as ArgParser;
  const vec=ThinVec.new<RustcDumpLayoutKind>();
  for(const item of Layout.extend(cx,args))vec.push(item);
  const span=state.attr_span as unknown as Span;
  const a=Layout.CONVERT(vec,span);
  if(typeof a==="number"||a.tag!==129||a.v0!==vec)throw Error("conversion lost payload");
  console.log(a.tag,vec.as_slice().join(","),state.trace);
  state.trace="";
  const b=Spans.convert(cx,args);
  if(b!==null&&(typeof b==="number"||b.tag!==172))throw Error("span result");
  console.log(b?.tag??0,b?.v0.as_slice().join(",")??"-",state.trace);
  const path=Path.convert(cx,args);
  if(path!==null&&(typeof path==="number"||path.tag!==124||path.v0!==span))throw Error("def path");
  if(UserArgs.CREATE(span)!==132)throw Error("user args");
  console.log(path===null?0:path.tag);
}
