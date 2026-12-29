// Local clients only need spans represented by InlineCtxt. Resolve the
// checked storage limits before exposing expanded data to their methods.
import {print,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {item} from "./fragment";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";

function encoding(lib:RecordScope){
  const rep=definition(lib,"Span","struct","rustc_span::span_encoding");
  const hygiene=lib.child("hygiene");
  signature(hygiene,"pub const fn root()->SyntaxContext{SyntaxContext::from_u32(0)}");
  signature(hygiene,'#[max=0x1FFF_FFFF] #[debug_format="#{}"] #[default] pub struct SyntaxContext{}');
  signature(rep,"pub struct Span(u64);");
  signature(rep,`impl InlineCtxt{
    const PREFIX_VALUE:u32=0b0;
    const PREFIX:SpanField=SpanField::top(1);
    const LEN:SpanField=Self::PREFIX.below(15);
    const CTXT:SpanField=Self::LEN.below(16);
    const LO:SpanField=Self::CTXT.below(32);`);
  signature(rep,`pub(crate) const fn try_new_span(lo:u32,len:u32,ctxt:u32)->Option<Span>{
    if Self::LEN.too_big(len)|Self::CTXT.too_big(ctxt)==0{
      Some(Span(Self::PREFIX.set(Self::PREFIX_VALUE)|Self::LEN.set(len)|Self::CTXT.set(ctxt)|Self::LO.set(lo),))
    }else{None}
  }`);
  signature(rep,`pub fn new(mut lo:BytePos,mut hi:BytePos,ctxt:SyntaxContext,parent:Option<LocalDefId>,)->Self{
    if lo>hi{std::mem::swap(&mut lo,&mut hi);}Span::new_ordered(lo,hi,ctxt,parent)
  }`);
  signature(rep,`let lo32=lo.0;let(len,ctxt32)=(hi.0-lo32,ctxt.as_u32());
    if let Some(parent)=parent{
      if let Some(span)=Span::try_new_span_with_parent(lo32,len,ctxt32,parent){return span;}
    }else if let Some(span)=InlineCtxt::try_new_span(lo32,len,ctxt32){return span;}`);
  signature(rep,`pub fn data(self)->SpanData{
    let data=self.data_untracked();if let Some(parent)=data.parent{(*SPAN_TRACK)(parent);}data
  }`);
  signature(rep,"pub fn data_untracked(self)->SpanData{match self.kind(){SpanKind::InlineCtxt(span)=>span.data(),");
  signature(rep,`fn data(self)->SpanData{SpanData{lo:BytePos(self.lo),hi:BytePos(self.lo.debug_strict_add(self.len)),
    ctxt:SyntaxContext::from_u32(self.ctxt),parent:None,}}`);
  signature(rep,`pub fn map_ctxt(self,map:impl FnOnce(SyntaxContext)->SyntaxContext)->Span{
    let data=match self.kind(){SpanKind::InlineCtxt(span)=>{
      let new_ctxt=map(SyntaxContext::from_u32(span.ctxt));let new_ctxt32=new_ctxt.as_u32();
      return if let Some(span)=InlineCtxt::try_new_span(span.lo,span.len,new_ctxt32){span}
      else{span.data().with_ctxt(new_ctxt)};
    }`);
}

export function inlineSpans(ctx:RecordIndex,lib:RecordScope){
  encoding(lib);
  const t=lib.source().tokens,fields=item(t,"struct","SpanData");
  read(fields.tokens,"pub struct SpanData{pub lo:BytePos,pub hi:BytePos,pub ctxt:SyntaxContext,pub parent:Option<LocalDefId>,}");
  const source=[fields.tokens.join(" "),"impl SpanData {"];
  const out=['import {BytePos,SyntaxContext,Option,Some,None,Inline,bool} from "@rc2ts/host";',
    "export class SpanData{","    constructor(public lo:BytePos,public hi:BytePos,public ctxt:SyntaxContext,public parent:null){}"];
  let methods=item(t,"impl","SpanData").body;
  function emit(name:string,shape:string,ts:string){
    const d=item(methods,"fn",name);
    const a=read(d.tokens,shape);
    source.push(d.tokens.join(" "));
    out.push("    "+print(a,ts));
  }
  for(const [field,x,y] of [["lo","lo","self.hi"],["hi","self.lo","hi"]]){
    emit("with_"+field,`pub fn with_${field}(&self,${field}:BytePos)->Span{Span::new(${x},${y},self.ctxt,self.parent)}`,
      `public with_${field}(${field}:BytePos):Span{let self=this;return Span.new(${x},${y},self.ctxt,self.parent)}`);
  }
  emit("with_ctxt","fn with_ctxt(&self,ctxt:SyntaxContext)->Span{Span::new_ordered(self.lo,self.hi,ctxt,self.parent)}",
    "with_ctxt(ctxt:SyntaxContext):Span{let self=this;return Span.new_ordered(self.lo,self.hi,ctxt,self.parent)}");
  emit("contains","pub fn contains(self,@other:Self)->bool{self.lo<=@other.lo&&@other.hi<=self.hi}",
    "public contains(@other:SpanData):bool{let self=this;return self.lo<=@other.lo&&@other.hi<=self.hi}");
  source.push("}","impl Span {");
  out.push("}","export class Span extends Inline<SpanData,Span>{",
    "    data_untracked(){return new SpanData(this.start,this.end,this.context,this.parent)}");
  methods=item(t,"impl","Span").body;
  for(const edge of ["lo","hi"]){
    emit(edge,`pub fn ${edge}(self)->BytePos{self.data().${edge}}`,
      `public ${edge}():BytePos{return this.data().${edge}}`);
    emit("with_"+edge,`pub fn with_${edge}(self,@p:BytePos)->Span{self.data().with_${edge}(@p)}`,
      `public with_${edge}(@p:BytePos):Span{return this.data().with_${edge}(@p)}`);
  }
  emit("with_ctxt","pub fn with_ctxt(self,@ctxt:SyntaxContext)->Span{self.map_ctxt(|_|@ctxt)}",
    "public with_ctxt(@ctxt:SyntaxContext):Span{return this.map_ctxt(_=>@ctxt)}");
  emit("lo_hi","pub fn lo_hi(self)->(BytePos,BytePos){let @data=self.data();(@data.lo,@data.hi)}",
    "public lo_hi():[BytePos,BytePos]{let @data=this.data();return [@data.lo,@data.hi]}");
  emit("with_root_ctxt","pub fn with_root_ctxt(@lo:BytePos,@hi:BytePos)->Span{Span::new(@lo,@hi,SyntaxContext::root(),None)}",
    "public static with_root_ctxt(@lo:BytePos,@hi:BytePos):Span{return Span.new(@lo,@hi,SyntaxContext.root(),None)}");
  for(const [name,type,body] of [
    ["shrink_to_lo","Span","@span.with_hi(@span.lo)"],["shrink_to_hi","Span","@span.with_lo(@span.hi)"],
    ["is_empty","bool","@span.hi==@span.lo"]]){
    emit(name,`pub fn ${name}(self)->${type}{let @span=self.data_untracked();${body}}`,
      `public ${name}():${type}{let @span=this.data_untracked();return ${body.replace("==","===")}}`);
  }
  function comparison(name:string,type:string,expression:string,result:string){
    emit(name,`pub fn ${name}(self,@other:Span)->${type}{let @span=self.data();let @other=@other.data();${expression}}`,
      `public ${name}(rhs:Span):${type}{let self=this;let @span=self.data();let @other=rhs.data();return ${result}}`);
  }
  for(const [name,expr] of [["contains","@span.contains(@other)"],["overlaps","@span.lo<@other.hi&&@other.lo<@span.hi"],
    ["overlaps_or_adjacent","@span.lo<=@other.hi&&@other.lo<=@span.hi"]])comparison(name,"bool",expr,expr);
  for(const [op,p,q,cmp,relation] of [["start","lo","hi","max",">"],["end","hi","lo","min","<"]]){
    const condition=`@span.${q}${relation}@other.${q}`,body=`Some(@span.with_${p}(cmp::${cmp}(@span.${p},@other.${q})))`;
    comparison("trim_"+op,"Option<Span>",`if ${condition}{${body}}else{None}`,`${condition}?${body.replace("cmp::","Math.")}:None`);
  }
  source.push("}");out.push("}","");
  const ts=out.join("\n");
  checkSimilarity(lib.id+"::SpanData",source.join("\n"),ts);
  ctx.provide(lib,"trim",ts);
  return ctx.relative(lib,"trim");
}
