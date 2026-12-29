import {basename} from "node:path";
import {bind} from "./choice-head";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Require both methods on the same concrete receiver. Word storage and
// marker fields use the collection bridge shared with the graph traversals.
export function hashWords(ctx:RecordIndex,bits:RecordScope){
  const root=[
    `type Word = u64;`,
    `const WORD_BYTES: usize = size_of::<Word>();`,
    `const WORD_BITS: usize = WORD_BYTES * 8;`,
    `pub struct DenseBitSet<T> {
    domain_size: usize,
    words: Box<[Word]>,
    marker: PhantomData<T>,
}`,
    `pub struct BitMatrix<R: Idx, C: Idx> {
    num_rows: usize,
    num_columns: usize,
    words: Vec<Word>,
    marker: PhantomData<(R, C)>,
}`,
    `fn num_words<T: Idx>(domain_size: T) -> usize {
    domain_size.index().div_ceil(WORD_BITS)
}`,
  ];
  for(const syntax of root)signature(bits,syntax);
  const groups=[
    ["impl<T:Idx> DenseBitSet<T>",
    `pub fn new_empty(domain_size: usize) -> DenseBitSet<T> {
        let num_words = num_words(domain_size);
        DenseBitSet {
            domain_size,
            words: vec![0; num_words].into_boxed_slice(),
            marker: PhantomData,
        }
    }`,
    `pub fn stable_hash_inner(this: &Self, hasher: &mut impl std::hash::Hasher) {
        let &DenseBitSet { domain_size, ref words, marker: PhantomData } = this;
        hasher.write_usize(domain_size);

        words.iter().for_each(|&word| hasher.write_u64(word));
    }`],
    ["impl<R:Idx,C:Idx> BitMatrix<R,C>",
    `pub fn new(num_rows: usize, num_columns: usize) -> BitMatrix<R, C> {
        let words_per_row = num_words(num_columns);
        BitMatrix {
            num_rows,
            num_columns,
            words: vec![0; num_rows * words_per_row],
            marker: PhantomData,
        }
    }`,
    `pub fn stable_hash_inner(this: &Self, hasher: &mut impl std::hash::Hasher) {
        let &BitMatrix { num_rows, num_columns, ref words, marker: PhantomData } = this;
        hasher.write_usize(num_rows);
        hasher.write_usize(num_columns);

        words.iter().for_each(|&word| hasher.write_u64(word));
    }`],
  ];
  for(const [head,...methods] of groups){
    const entry=bits.source().implementations.find(d=>bind(d.row.slice(d.start),head+" @@body"));
    need(entry,"bit-vector inherent impl");
    for(const method of methods){
      const words=rustTokens(method);
      need(entry.row.some((t,i)=>t===words[0]&&words.every((v,j)=>entry.row[i+j]===v)),"hash order and constructor");
    }
  }
  const rust=[...root.slice(0,4),...groups.flatMap(([head,...ms],i)=>[i?root[4]:"",head+"{"+ms.join("\n")+"}"]),root[5]].join("\n");
  const ts=`import {Idx,usize,u64,PhantomData,WordVec,vec,Hasher,SetFields,BitFields} from "./${basename(bits.file,'.rs')}.hash"
type Word=u64
const WORD_BYTES:usize=u64.size_of()
const WORD_BITS:usize=WORD_BYTES*8
export interface DenseBitSet<T>{
    domain_size:usize
    words:WordVec
    marker:PhantomData<T>
}
export class DenseBitSet<T extends Idx> extends SetFields<T>{
    static new_empty<T extends Idx>(domain_size:usize):DenseBitSet<T>{
        const num_words_=num_words(domain_size)
        return new DenseBitSet({domain_size,words:vec(0n,num_words_).into_boxed_slice(),marker:PhantomData})
    }
    static stable_hash_inner<T extends Idx>(self:DenseBitSet<T>,hasher:Hasher){
        const {domain_size,words,marker:PhantomData}=self
        hasher.write_usize(domain_size)
        words.iter().for_each(word=>hasher.write_u64(word))
    }
}
export interface BitMatrix<R,C>{
    num_rows:usize
    num_columns:usize
    words:WordVec
    marker:PhantomData<[R,C]>
}
export class BitMatrix<R extends Idx,C extends Idx> extends BitFields<R,C>{
    static new<R extends Idx,C extends Idx>(num_rows:usize,num_columns:usize):BitMatrix<R,C>{
        const words_per_row=num_words(num_columns)
        return new BitMatrix({num_rows,num_columns,words:vec(0n,num_rows*words_per_row),marker:PhantomData})
    }
    static stable_hash_inner<R extends Idx,C extends Idx>(self:BitMatrix<R,C>,hasher:Hasher){
        const {num_rows,num_columns,words,marker:PhantomData}=self
        hasher.write_usize(num_rows)
        hasher.write_usize(num_columns)
        words.iter().for_each(word=>hasher.write_u64(word))
    }
}
function num_words<T extends Idx>(domain_size:T):usize{
    return usize.div_ceil(Idx.from(domain_size),WORD_BITS)
}
`;
  checkSimilarity(bits.file+"#word storage",rust,ts);
  ctx.provide(bits,"hash",`import {WordVec,PhantomData} from "@rc2ts/collections/word"
export {WordVec,Idx,usize,u64,PhantomData} from "@rc2ts/collections/word"
export {StableHasher as Hasher} from "@rc2ts/hasher"
export function vec(zero:0n,n:number){return WordVec.zero(n)}
export class SetFields<T>{
    domain_size:number;words:WordVec;marker:PhantomData<T>
    constructor(v:{domain_size:number,words:WordVec,marker:PhantomData<T>}){
        this.domain_size=v.domain_size;this.words=v.words;this.marker=v.marker
    }
}
export class BitFields<R,C>{
    num_rows:number;num_columns:number;words:WordVec;marker:PhantomData<[R,C]>
    constructor(v:{num_rows:number,num_columns:number,words:WordVec,marker:PhantomData<[R,C]>}){
        this.num_rows=v.num_rows;this.num_columns=v.num_columns;this.words=v.words;this.marker=v.marker
    }
}
`);
  ctx.provide(bits,"hashed",ts);
  return ctx.relative(bits,"hashed");
}
