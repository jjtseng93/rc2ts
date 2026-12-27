import {LintCBufferLengthParser as Parser,RustcPubTransparentParser as Check} from "../output/rustc_attr_parsing/src/attributes/lint_helpers";
import type {AcceptContext,ArgParser,FinalizeCheckContext,Span} from "../output/rustc_attr_parsing/src/attributes/@lint_helpers";
import {ThinVec} from "../src/collections";

const attr="💡" as unknown as Span,target="目標" as unknown as Span;
let visited=0,ignored=0,diagnostics=0,normalizations=0;
class Identifier{
  constructor(readonly name:string,readonly ctxt:number,readonly offset:number){}
  normalize_to_macro_rules(){
    normalizations++;
    return new Identifier(this.name,this.ctxt%2,this.offset);
  }
  eq(other:Identifier){return this.name===other.name&&this.ctxt===other.ctxt;}
}
class Item{
  constructor(readonly value:Identifier|null,readonly valid=true){}
  meta_item_no_args(){visited++;return this.valid?this:null;}
  ident(){return this.value;}
}
class Arguments{
  constructor(readonly items:Item[]|null){}
  as_list(){return this.items===null?null:this;}
  sub_parsers(){return this.items;}
  ignore_args(){ignored++;}
}
class Accept{
  attr_span=attr;
  emit_err(d:Parameters<AcceptContext["emit_err"]>[0]){
    if(d.fields.span!==attr||d.primary!=="span"||!d.message.includes("distinct"))throw Error("expected name diagnostic");
    diagnostics++;
  }
}
const a=new Item(new Identifier("指標🦀",1,3)),b=new Item(new Identifier("長度",1,27));
const cx=new Accept();
function parse(items:Item[]|null){
  const arg=new Arguments(items);
  const result=Parser.convert(cx as unknown as AcceptContext,arg as unknown as ArgParser);
  if(result!==null){
    if(typeof result==="number"||result.tag!==41||
       (result.v0.pointer as unknown)!==a.value||(result.v0.length as unknown)!==items?.[1].value)
      throw Error("lost original bindings");
  }
  if(diagnostics!==ignored)throw Error("error order");
  console.log(result!==null,visited,normalizations,ignored);
}
parse(null);
parse([a]);
parse([a,a,b]);
parse([new Item(null,false),b]);
parse([new Item(null),b]);
parse([a,new Item(null)]);
parse([a,new Item(new Identifier("指標🦀",3,50))]);
parse([a,new Item(new Identifier("指標🦀",2,50))]);
parse([a,b]);

let checks=0;
class Finalize{
  target_span=target;
  constructor(readonly parsed_attrs:readonly object[]){}
  emit_err(d:Parameters<FinalizeCheckContext["emit_err"]>[0]){
    if(!("attr_span" in d.fields)||!("span" in d.labels)||d.fields.attr_span!==attr||d.fields.span!==target||d.primary!=="attr_span"||
      !d.labels.span.includes("transparent"))throw Error("expected repr diagnostic");
    checks++;
  }
}
const reprs=ThinVec.new<[string,Span]>();
const parsed={tag:"Parsed",Parsed:{tag:90,Repr:{reprs}}};
function check(){
  const input=new Finalize([{tag:"Tool"},{tag:"DeriveHelper"},{tag:"Parsed",Parsed:{tag:2}},parsed]);
  Check.finalize_check(input as unknown as FinalizeCheckContext,attr);
  console.log(checks);
}
check();
reprs.push(["ReprC",attr]);
check();
reprs.push(["ReprTransparent",attr]);
check();
