// Scalar index traits on transparent unsigned wrappers. Each conversion
// dictionary exposes the one named function directly so disjoint Rust
// Self types do not share a megamorphic JS method property.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

function std(s:RecordScope,path:string,...origins:string[]){
  const name=s.find(path.split("::"))?.external;
  need(name&&origins.includes(name),"unexpected index type "+path);
}
function conversion(body:Row,traits:Captures,s:RecordScope){
  const p=bind(body,"impl<I:@trait,T> @convert<I,[T]> for @@@source { @@@inside }",traits);
  const a=p??read(body,"impl<I,T> @convert<I,[T]> for ops::RangeFull @@methods",traits);
  const source=p?p.source.join(""):"ops::RangeFull";
  const d=read(p?p.inside:inside(a.methods),"type Output=@@@dest; #[inline] fn @method(self)->Self::Output @@impl",a);
  const result=d.dest.join(""),expr=inside(d.impl);
  const q=print(d,"@method");
  let key="",value="";
  if(source==="I"){
    need(result==="usize","single index output");
    read(expr,"self.index()");
    key=source;value="self.index()";
  }else if(!p){
    std(s,source,"std::ops::RangeFull","core::ops::range::RangeFull");
    read(expr,"self");
    need(result===source,"full slice output");
    key="RangeFull";value="self";
  }else{
    const range=/^(ops|core::range)::(Range|RangeFrom|RangeTo|RangeInclusive|RangeToInclusive)<I>$/.exec(source);
    need(range&&result===source.replace("<I>","<usize>"),"mismatched range output");
    const [,ns,name]=range,core=ns!=="ops",path=ns+"::"+name,ctor=path.replaceAll("::",".");
    if(core)std(s,path,path);
    else std(s,path,"std::ops::"+name,"core::ops::range::"+name);
    key=(core?"Core":"")+name;
    if(!core&&name==="RangeInclusive"){
      read(expr,path+"::new(self.start().index(),self.end().index())");
      value=ctor+".new(self.start().index(), self.end().index())";
    }else if(!core&&(name==="RangeTo"||name==="RangeToInclusive")){
      read(expr,(name==="RangeTo"?"..":"..=")+"self.end.index()");
      value=ctor+"(self.end.index())";
    }else{
      need(name!=="RangeTo","unsupported core range");
      const fields=name==="Range"?["start","end"]:name==="RangeFrom"?["start"]:name==="RangeInclusive"?["start","last"]:["last"];
      const init=fields.map(f=>f+": self."+f+".index()").join(", ");
      read(expr,path+" {"+init+"}");
      value=ctor+"({ "+init+" })";
    }
  }
  const input=source.replaceAll("::","."),output=result.replaceAll("::",".");
  const bounds=p?"I extends "+print(a,"@trait")+",T":"I,T";
  return {key,code:`    ${key}<${bounds}>():${print(a,"@convert")}<I,T[],${input}${source==="I"?",usize":""}>{
        type Output=${output};
        return function ${q}(self):Output{return ${value}}
    },`};
}

export function sliceIndices(tokens:Row,index:()=>RecordIndex,cfg:ReadonlySet<string>){
  if(!["SliceIndex","impl","trait","ops","usize","increment_by","index","Hash"].every(n=>tokens.includes(n)))return;
  const {imports,items,header,footer}=sections(tokens);
  read(imports,"use std::fmt::Debug; use std::hash::Hash; use std::ops; use std::slice::SliceIndex;");
  const s=index().scope;
  need(cfg.has("target_pointer_width=64"),"64-bit index projection");
  std(s,"Debug","std::fmt::Debug","core::fmt::Debug");
  std(s,"Hash","std::hash::Hash","core::hash::Hash");
  std(s,"ops","std::ops","core::ops");
  std(s,"SliceIndex","std::slice::SliceIndex","core::slice::index::SliceIndex");
  need(s.prelude("assert")&&!s.macro(["assert"])?.owner.local,"shadowed index assertion");
  need(items.length>=5,"missing index traits or impls");
  const [trait,...rest]=items;
  const a=read(trait.body,`pub trait @trait:Copy+'static+Eq+PartialEq+Debug+Hash{
    fn new(@idx:usize)->Self;
    fn index(self)->usize;
    #[inline] fn increment_by(&mut self,@by:usize){*self=self.plus(@by);}
    #[inline] #[must_use=@@message] fn plus(self,@n:usize)->Self{Self::new(self.index()+@n)}
  }`);
  const scalars=new Set<string>(),factories:Row=[];
  for(const item of rest.splice(0,2)){
    const b=read(item.body,"impl @trait for @width @@block",a),type=b.width[0];
    need(!scalars.has(type)&&(type==="usize"||type==="u32"),"unsupported index width");
    scalars.add(type);
    const narrow=type!=="usize",cast=narrow?"assert!(@n<=u32::MAX as usize); @n as u32":"@n";
    const c=read(inside(b.block),"#[inline] fn new(@n:usize)->Self{"+cast+"} #[inline] fn index(self)->usize{self"+(narrow?" as usize":"")+"}");
    factories.push(...item.docs,...item.comments,print({...b,...c},"    static @width(@n:usize){return new @trait(@n,@width.MAX)}"));
  }
  const second=rest.shift()!;
  const d=read(second.body,"pub trait @convert<I,T:?Sized>{type Output:SliceIndex<T>; fn @method(self)->Self::Output;}",a);
  distinct([d.trait[0],d.convert[0],"I","T","Debug","Hash","ops","core","Ref","usize","u32","SliceIndex","assert","add","wrap"]);
  const add=cfg.has("debug_assertions")?"add":"wrap";
  const out=[...header,`import { Debug, Hash, ops, SliceIndex, core, Ref, usize, u32, ${add}, assert } from "@rc2ts/slice";`,
    ...trait.docs,...trait.comments,print(a,`export class @trait<B extends bigint=bigint> implements Debug,Hash {
    new(@idx:usize){return new @trait(@idx,this.max)}
    index(){return this.self}
    increment_by(self:Ref<@trait<B>>,@by:usize){
        self.value=self.value.plus(@by);
    }
    plus(@n:usize) {
        return this.new(${add}(this.index(),@n));
    }
    private constructor(readonly self:usize,readonly max:B){
        assert(self>=0n&&self<=max);
    }`),...factories,"}",...second.docs,...second.comments,
    print(d,`export interface @convert<I,T,Self,Output extends SliceIndex<T>=SliceIndex<T,Self>>{ (self:Self):Output; }
export const @convert={`)];
  const members=new Set<string>();
  for(const item of rest){
    const {key,code}=conversion(item.body,d,s);
    need(!members.has(key),"duplicated conversion");
    members.add(key);
    out.push(...item.docs,...item.comments,code);
  }
  return [...out,"};",...footer].join("\n")+"\n";
}
