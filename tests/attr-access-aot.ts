import {Expander} from "../output/rustc_builtin_macros/src/cfg_accessible";
import {Indeterminate,validate_attr} from "../output/rustc_builtin_macros/src/cfg_accessible.imports";
import {Applicability,type errors,type Kind,type MetaItem,type MetaItemInner} from "../output/rustc_attr_parsing/src/validate_attr.imports";
import {AttrStyle,Path,Safety} from "../output/rustc_ast/src/ast.partial";
import {Ident,Annotatable,type Span} from "../src/expansion-runtime";
import {Ok,Err,type Result} from "../src/compat";
const sp:Span={lo:1,hi:18},last:Span={lo:7,hi:10};
class Inner {
  constructor(readonly value:MetaItem|null,readonly pos:Span){}
  span(){return this.pos;}
  meta_item(){return this.value;}
  is_word(){return this.value?.is_word()??false;}
  has_name(name:string){return this.value?.path.segments[0].ident.name===name;}
}
class Variant<T extends "Word"|"List"> {constructor(readonly tag:T,readonly items:MetaItemInner[]){}}
class Meta {
  constructor(readonly kind:Kind,readonly path:Path,readonly span:Span,readonly unsafety:Safety){}
  meta_item_list(){return this.kind.tag==="List"?this.kind.items:null;}
  is_word(){return this.kind.tag==="Word";}
}
class Diagnostics {
  dcx(){return this;}
  emit_err(err:errors.InvalidAttrUnsafe){
    console.log(err.tag,err.span.lo,err.name.segments.join("::"),err.name.span===sp);
  }
  struct_span_err(s:Span,msg:string){console.log(s.lo,msg);return this;}
  with_span_suggestions(s:Span,msg:string,values:string[],app:Applicability){
    console.log(values.join("|"),app===Applicability.HasPlaceholders);
    return this;
  }
  note(msg:string){console.log(msg);return this;}
  emit(){console.log("emit");}
}
class Context {
  sess={psess:new Diagnostics()};
  current_expansion={id:23};
  force_mode=false;
  resolver=this;
  result:Result<boolean,typeof Indeterminate>=Ok(true);
  dcx(){return this;}
  emit_err(err:{span:Span;message:string}){console.log(err.span.lo,err.message);}
  cfg_accessible(id:number,path:Path){
    if(id!==23||path!==target)throw Error("lost path or expansion");
    return this.result;
  }
}
const cx=new Context(),item=Annotatable.Other(1),expander=new Expander();
const target=Path.from_ident(Ident.new("模組🦀",sp));
const root=Path.from_ident(Ident.new("cfg_accessible",sp));
const word=new Meta(new Variant("Word",[]),target,last,Safety.Default);
const good=new Inner(word,last),bad=new Inner(null,last);
function list(items:MetaItemInner[]){return new Meta(new Variant("List",items),root,sp,Safety.Default);}
function expand(meta:Meta){
  const res=expander.expand(cx,sp,meta,item,false);
  if("Retry" in res)return res.Retry===item?"retry":"wrong retry";
  if(!res.Ready.length)return "omit";
  return res.Ready.length===1&&res.Ready[0]===item?"keep":"wrong item";
}
console.log(expand(list([good])));
cx.result=Ok(false);
console.log(expand(list([good])));
cx.result=Err(Indeterminate);
console.log(expand(list([good])));
cx.force_mode=true;
console.log(expand(list([good])));
cx.result=Ok(true);
console.log(expand(list([])),expand(list([good,bad])),expand(list([bad])));
console.log(expand(list([new Inner(new Meta(new Variant("List",[]),target,last,Safety.Default),last)])));
const unsafe=new Meta(new Variant("Word",[]),target,sp,Safety.Unsafe(last));
console.log(expand(unsafe));
const template={word:false,list:null,one_of:["模組🦀","apple"],name_value_str:["字"],docs:"🦀"};
const psess=cx.sess.psess;
validate_attr.check_builtin_meta_item(psess,list([good]),AttrStyle.Outer,"example",template,false);
validate_attr.check_builtin_meta_item(psess,word,AttrStyle.Inner,"example",template,false);
