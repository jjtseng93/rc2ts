// Newtypes around a machine-width unsigned integer. Resolve the derive
// imports through the same module graph as the standard item translator.
import {distinct,sections} from "./expansion-bridge";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {attributes} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {localModule,members} from "./scalar-cursor";
import {need} from "./traversal-model";
import {readDirective,type Directives,type ResolveUse} from "./use";
import {substitute} from "./visitor-walker";
import {wordTraits} from "./word-traits";

function constructors(row:Row,a:Capture){
  const methods=members(row,"impl @name",a);
  need(methods.length===3,"word constructors and comparison");
  const text=methods.map(method=>{
    const b={...a};
    if(method[0]==="#"){
      requireShape(method,"#[inline]pub fn @within(&self,@value:usize)->bool{@value<=self.0}",b);
      a.within=b.within;
      distinct([b.value,"self"]);
      return substitute(`    // #[inline]
    @within(self, @value: usize): bool {
        return @value <= self.v0
    }`,b);
    }
    if(method.includes("MAX")){
      requireShape(method,"pub fn @unlimited()->Self{@name(usize::MAX)}",b);
      a.unlimited=b.unlimited;
      return substitute(`    @unlimited(): Self {
        return new @name(usize.MAX)
    }`,b);
    }
    requireShape(method,"pub fn new(@value:usize)->Self{@name(@value)}",b);
    need(b.name!==b.value,"constructor shadowed");
    return substitute(`    new(@value: usize): Self {
        return new @name(@value)
    }`,b);
  });
  need(a.within&&a.unlimited,"missing comparison or maximum");
  distinct([a.within,a.unlimited,"from","full_string","fmt","mul","div","v0"]);
  return ["export const "+a.name+" = impl."+a.name+"({",text.join(",\n"),"})"].join("\n");
}

function operation(row:Row,a:Capture,seen:Set<string>){
  const b={...a},kind=row[1];
  need(!seen.has(kind),"duplicate word implementation");
  seen.add(kind);
  if(kind==="From"){
    requireShape(row,`impl From<usize> for @name{
      fn from(@value:usize)->Self{Self::new(@value)}
    }`,b);
    need(a.name!==b.value,"type shadowed");
    return substitute(`impl.From_usize_for_@name = {
    from(@value: usize): Self {
        return @name.new(@value)
    }
}`,b);
  }
  if(kind==="fmt"){
    requireShape(row,`impl fmt::Display for @name{
      fn fmt(&self,@out:&mut fmt::Formatter<'_>)->fmt::Result{self.0.fmt(@out)}
    }`,b);
    distinct([b.out,"self","usize"]);
    return substitute(`impl.fmt_Display_for_@name = function fmt(self, @out: fmt.Formatter): fmt.Result {
    return usize.fmt(self.v0, @out)
}`,b);
  }
  if(kind==="rustc_error_messages"){
    requireShape(row,`impl rustc_error_messages::IntoDiagArg for @name{
      fn full_string(self)->rustc_error_messages::DiagArgValue{self.0.full_string()}
    }`,b);
    return substitute(`impl.rustc_error_messages_IntoDiagArg_for_@name = {
    full_string(self): rustc_error_messages.DiagArgValue {
        return usize.full_string(self.v0)
    }
}`,b);
  }
  need(kind==="Div"||kind==="Mul","word operation");
  const f=kind.toLowerCase(),op=kind==="Div"?"/":"*";
  requireShape(row,`impl ${kind}<usize> for @name{
    type Output=@name;
    fn ${f}(self,@rhs:usize)->Self::Output{@name::new(self.0 ${op} @rhs)}
  }`,b);
  distinct([b.rhs,b.name,"self","usize"]);
  const value=kind==="Div"?"self.v0 / @rhs":"usize.cast(self.v0 * @rhs)";
  return substitute(`impl.${kind}_usize_for_@name = {
    type: {Output: @name},
    ${f}(self, @rhs: usize): Self.Output {
        return @name.new(${value})
    }
}`,b);
}

export function wordWrapper(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["Div","Mul","IntoDiagArg","usize","MAX","StableHash","Display"].every(x=>tokens.includes(x)))return;
  const {imports,items,header,footer}=sections(tokens);
  if(!shape(imports,`use std::fmt;use std::ops::{Div,Mul};
    use rustc_macros::{Decodable_NoContext,Encodable_NoContext,StableHash};`))return;
  need(items.length===7,"expected a newtype and six impls");
  const [record,inherent,...traits]=items,a:Capture={};
  requireShape(record.body,`#[derive(Clone,Copy,Debug)]
    #[derive(StableHash,Encodable_NoContext,Decodable_NoContext)]
    pub struct @name(pub usize);`,a);
  distinct([a.name,"Self","usize","bool","impl","fmt","Div","Mul","rustc_error_messages"]);
  const names=["Decodable_NoContext","Encodable_NoContext","StableHash"];
  const directives:Directives={uses:[],modules:[],derives:new Set(names)};
  const i=imports.lastIndexOf("use");
  need(readDirective(imports,i,directives)===imports.length&&
    names.every(n=>resolve.isDerive?.(n,[])),"newtype derives");
  const derives=resolve(directives,record.body);
  need(derives.length&&names.every(n=>derives.some(d=>d.includes(n))),"derive declaration imports");
  const ctx=resolve.recordIndex(),code=constructors(inherent.body,a),seen=new Set<string>();
  const methods=traits.flatMap(t=>[...t.docs,...t.comments,operation(t.body,a,seen)]);
  ctx.provide(ctx.scope,"api",wordTraits(ctx,a));
  const {attrs}=attributes(record.body);
  return [...header,
    'import { fmt, Div, Mul, Self, usize, bool, impl, rustc_error_messages } from '+JSON.stringify(localModule(ctx.scope,"api")),
    ...derives,"",...record.docs,...record.comments,...attrs.map(row=>attributeComment(["#","[",...row,"]"])),
    "export type "+a.name+" = Self",...inherent.docs,...inherent.comments,code,...methods,...footer,""].join("\n");
}
