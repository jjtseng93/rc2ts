// Dense matrices use exact u64 words even when the row and column keys
// fit in a JS number. Include the iterator and both index helpers in the
// independently measured projection from the defining module.
import {basename} from "node:path";
import {binding} from "./flow-bindings";
import {indexScalars} from "./indexed-schema";
import type {Row} from "./item-syntax";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import type {RecordBinding,RecordIndex} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {matrixMethod,matrixOps} from "./word-matrix-ops";

const aliases=["Idx","PhantomData","usize","u64","Some","None","Option","WordIter","WordVec","Vec","assert","C","T"];
function storage(){
  return ['import * as WordStorage from "@rc2ts/collections/word";',
    ...aliases.map(k=>k==="Option"?"export type Option<T> = WordStorage.Option<T>;":"export import "+k+" = WordStorage."+k+";"),
    `export abstract class IterFields<K> extends WordStorage.WordIterator<K> {
    word:u64;offset:bigint;iter:WordIter;marker:PhantomData<K>
    constructor(v:{word:u64;offset:bigint;iter:WordIter;marker:PhantomData<K>}){
        super()
        this.word=v.word;this.offset=v.offset;this.iter=v.iter;this.marker=v.marker
    }
}
export class BitFields<R,K>{
    num_rows:number;num_columns:number;words:WordVec;marker:PhantomData<[R,K]>
    constructor(v:{num_rows:number;num_columns:number;words:WordVec;marker:PhantomData<[R,K]>}){
        this.num_rows=Idx.from(v.num_rows);this.num_columns=Idx.from(v.num_columns);this.words=v.words;this.marker=v.marker
    }
    copy(){return {num_rows:this.num_rows,num_columns:this.num_columns,marker:this.marker,words:this.words.slice(0,this.words.length)}}
}
`].join("\n");
}

export function denseMatrix(ctx:RecordIndex,b:RecordBinding){
  const s=b.owner,src=s.source();
  need(b.name==="BitMatrix"&&b.kind==="struct"&&s.local&&
    s.find(["PhantomData"])?.external==="core::marker::PhantomData"&&
    s.find(["slice"])?.external==="alloc::slice"&&s.find(["iter","zip"])?.external==="core::iter::adapters::zip::zip"&&
    ["Option","Some","None","Iterator","Vec","Clone","assert","vec","size_of"].every(k=>s.prelude(k)&&!s.macro([k]))&&
    ["u64","usize","bool"].every(k=>s.primitive(k))&&indexScalars(binding(s,"Idx","trait")).has("usize"),"dense index bindings");
  const source:Row=["use std::marker::PhantomData;use std::{iter,slice};use crate::Idx;"];
  const ts:Row=[`import {${aliases.join(",")},BitFields,IterFields} from "./${basename(ctx.relative(s,"api"))}"`];
  function take(row:Row|undefined,pattern:string){
    need(row,"missing word declaration");
    requireShape(row,pattern,{});
    source.push(row.join(" "));
  }
  const offset=src.tokens.findIndex((k,i)=>k==="type"&&src.tokens[i+1]==="Word");
  const limit=src.tokens.indexOf(";",src.tokens.indexOf(";",src.tokens.indexOf(";",offset)+1)+1);
  take(src.tokens.slice(offset,limit+1),"type Word=u64;const WORD_BYTES:usize=size_of::<Word>();const WORD_BITS:usize=WORD_BYTES*8;");
  function implementation(header:string){
    const found=src.implementations.filter(({row})=>shape(row.slice(0,row.indexOf("{")),header));
    need(found.length===1,"missing bit operation block");
    return found[0].row;
  }
  take(src.items.get("BitIter")?.row,`pub struct BitIter<'a,T:Idx>{
    word:Word,offset:usize,iter:slice::Iter<'a,Word>,marker:PhantomData<T>,
  }`);
  const ctor="impl<'a,T:Idx> BitIter<'a,T>";
  take(implementation(ctor),ctor+`{
    #[inline] fn new(words:&'a [Word])->BitIter<'a,T>{
      BitIter{word:0,offset:usize::MAX-(WORD_BITS-1),iter:words.iter(),marker:PhantomData,}
    }
  }`);
  const iterator="impl<'a,T:Idx> Iterator for BitIter<'a,T>";
  take(implementation(iterator),iterator+`{
    type Item=T;
    fn next(&mut self)->Option<T>{
      loop{
        if self.word!=0{
          let bit_pos=self.word.trailing_zeros() as usize;
          self.word^=1<<bit_pos;
          return Some(T::new(bit_pos+self.offset));
        }
        self.word=*self.iter.next()?;
        self.offset=self.offset.wrapping_add(WORD_BITS);
      }
    }
  }`);
  const decl=src.items.get(b.name);
  need(decl&&decl.attrs.some(r=>shape(r,"derive(Clone,Eq,PartialEq)"))&&decl.attrs.every(r=>
    shape(r,"derive(Clone,Eq,PartialEq)")||shape(r,"derive(Decodable_NoContext,Encodable_NoContext)")),"matrix clone");
  take(decl.row.slice(decl.row.indexOf("pub")),`pub struct BitMatrix<R:Idx,C:Idx>{
    num_rows:usize,num_columns:usize,words:Vec<Word>,marker:PhantomData<(R,C)>,
  }`);
  ts.push(`type Word=u64
const WORD_BYTES:usize=u64.size_of()
const WORD_BITS:usize=WORD_BYTES*8
export interface BitIter<T>{
  word:Word
  offset:bigint
  iter:WordIter
  marker:PhantomData<T>
}
export class BitIter<T extends Idx> extends IterFields<T>{
  static new<T extends Idx>(words:WordVec):BitIter<T>{
    return new BitIter({word:0n,offset:usize.MAX-BigInt(WORD_BITS-1),iter:words.iter(),marker:PhantomData})
  }
  next():Option<T>{
    let self=this
    for(;;){
      if(self.word!=0n){
        let bit_pos=u64.trailing_zeros(self.word) as usize
        self.word=BigInt(self.word)^1n<<BigInt(bit_pos)
        return Some(T.new(bit_pos+Number(self.offset)))
      }
      let word=self.iter.next()
      if(word===None)return None
      self.word=word
      self.offset=usize.wrapping_add(self.offset,WORD_BITS)
    }
  }
}
export interface BitMatrix<R,C>{
    num_rows:usize
    num_columns:usize
    words:WordVec
    marker:PhantomData<[R,C]>
}
export class BitMatrix<R extends Idx,C extends Idx> extends BitFields<R,C>{`);
  const row=implementation("impl<R:Idx,C:Idx> BitMatrix<R,C>"),open=row.indexOf("{");
  source.push(row.slice(0,open+1).join(" "));
  const wanted=new Set(Object.keys(matrixOps));
  for(const m of members(row,open)){
    const name=m.row[m.start+1];
    if(!Object.hasOwn(matrixOps,name))continue;
    need(wanted.delete(name)&&!m.attrs.length,"duplicate or annotated matrix method");
    source.push(m.row.join(" "));
    ts.push(indent(matrixMethod(name,m.row)));
    if(name==="new")ts.push("    clone(){return new BitMatrix<R,C>(this.copy())}");
  }
  need(!wanted.size,"missing matrix method");
  source.push("}");
  take(src.items.get("num_words")?.row,"#[inline] fn num_words<T:Idx>(domain_size:T)->usize{domain_size.index().div_ceil(WORD_BITS)}");
  take(src.items.get("word_index_and_mask")?.row,`#[inline] fn word_index_and_mask<T:Idx>(elem:T)->(usize,Word){
    let elem=elem.index();let word_index=elem/WORD_BITS;let mask=1<<(elem%WORD_BITS);(word_index,mask)
  }`);
  ts.push(`}
function num_words<T extends Idx>(domain_size:T):usize{
    return usize.div_ceil(Idx.from(domain_size),WORD_BITS)
}
function word_index_and_mask<T extends Idx>(elem:T){
    let word_index=usize.div(elem,WORD_BITS)
    let mask=1n<<BigInt(elem%WORD_BITS)
    return {word_index,mask}
}`);
  const code=ts.join("\n")+"\n";
  checkSimilarity(s.id+"::"+b.name,source.join("\n"),code);
  ctx.provide(s,"api",storage());
  return ctx.provide(s,"matrix",code);
}
