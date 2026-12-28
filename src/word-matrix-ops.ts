// Lower disjoint zipped row ranges as integer loops. A slice borrowed from
// the word vector remains the same storage during an indexed update.
import type {Row} from "./item-syntax";
import {distinct} from "./expansion-bridge";
import {requireShape} from "./record-repetitions";
import {need} from "./traversal-model";

export const matrixOps:Record<string,[string,string]>={
  new:[`pub fn new(num_rows: usize, num_columns: usize) -> BitMatrix<R, C> {
    let @words_per_row = num_words(num_columns);
    BitMatrix {
        num_rows,
        num_columns,
        words: vec![0; num_rows * @words_per_row],
        marker: PhantomData,
    }
}`,
    `static new<R extends Idx,C extends Idx>(num_rows:usize,num_columns:usize):BitMatrix<R,C>{
    let @words_per_row=num_words(num_columns)
    return new BitMatrix({
        num_rows,num_columns,
        words:WordVec.zero(num_rows*@words_per_row),
        marker:PhantomData
    })
}`],
  range:[`fn range(&self, @row: R) -> (usize, usize) {
    let @words_per_row = num_words(self.num_columns);
    let @start = @row.index() * @words_per_row;
    (@start, @start + @words_per_row)
}`,
    `range(@row:R):[usize,usize]{
    let self=this
    let @words_per_row=num_words(self.num_columns)
    let @start=Idx.from(@row)*@words_per_row
    return [@start,@start+@words_per_row]
}`],
  insert:[`pub fn insert(&mut self, @row: R, @column: C) -> bool {
    assert!(@row.index() < self.num_rows && @column.index() < self.num_columns);
    let (@start, _) = self.range(@row);
    let (@word_index, @mask) = word_index_and_mask(@column);
    let words = &mut self.words[..];
    let @word = words[@start + @word_index];
    let @new_word = @word | @mask;
    words[@start + @word_index] = @new_word;
    @word != @new_word
}`,
    `insert(@row:R,@column:C):boolean{
    let self=this
    assert(Idx.from(@row)<self.num_rows&&Idx.from(@column)<self.num_columns)
    let [@start,_]=self.range(@row)
    let {@word_index,@mask}=word_index_and_mask(@column)
    let words=self.words
    let @word=words.at(@start+@word_index)
    let @new_word=@word|@mask
    words.set(@start+@word_index,@new_word)
    return @word!=@new_word
}`],
  contains:[`pub fn contains(&self, @row: R, @column: C) -> bool {
    assert!(@row.index() < self.num_rows && @column.index() < self.num_columns);
    let (@start, _) = self.range(@row);
    let (@word_index, @mask) = word_index_and_mask(@column);
    (self.words[@start + @word_index] & @mask) != 0
}`,
    `contains(@row:R,@column:C):boolean{
    let self=this
    assert(Idx.from(@row)<self.num_rows&&Idx.from(@column)<self.num_columns)
    let [@start,_]=self.range(@row)
    let {@word_index,@mask}=word_index_and_mask(@column)
    return (self.words.at(@start+@word_index)&@mask)!=0n
}`],
  intersect_rows:[`pub fn intersect_rows(&self, @row1: R, @row2: R) -> Vec<C> {
    assert!(@row1.index() < self.num_rows && @row2.index() < self.num_rows);
    let (@row1_start, @row1_end) = self.range(@row1);
    let (@row2_start, @row2_end) = self.range(@row2);
    let mut @result = Vec::with_capacity(self.num_columns);
    for (@base, (@i, @j)) in (@row1_start..@row1_end).zip(@row2_start..@row2_end).enumerate() {
        let mut @v = self.words[@i] & self.words[@j];
        for @bit in 0..WORD_BITS {
            if @v == 0 {
                break;
            }
            if @v & 0x1 != 0 {
                @result.push(C::new(@base * WORD_BITS + @bit));
            }
            @v >>= 1;
        }
    }
    @result
}`,
    `intersect_rows(@row1:R,@row2:R):Vec<C>{
    let self=this
    assert(Idx.from(@row1)<self.num_rows&&Idx.from(@row2)<self.num_rows)
    let [@row1_start,@row1_end]=self.range(@row1)
    let [@row2_start,@row2_end]=self.range(@row2)
    let @result=Vec.with_capacity<C>(self.num_columns)
    for(let @base=0,@i=@row1_start,@j=@row2_start;@i<@row1_end&&@j<@row2_end;@base++,@i++,@j++){
        let @v=self.words.at(@i)&self.words.at(@j)
        for(let @bit=0;@bit<WORD_BITS;@bit++){
            if(@v==0n)break
            if((@v&0x1n)!=0n)@result.push(C.new(@base*WORD_BITS+@bit))
            @v>>=1n
        }
    }
    return @result
}`],
  union_rows:[`pub fn union_rows(&mut self, @read: R, @write: R) -> bool {
    assert!(@read.index() < self.num_rows && @write.index() < self.num_rows);
    let (@read_start, @read_end) = self.range(@read);
    let (@write_start, @write_end) = self.range(@write);
    let words = &mut self.words[..];
    let mut @changed = 0;
    for (@read_index, @write_index) in iter::zip(@read_start..@read_end, @write_start..@write_end) {
        let @word = words[@write_index];
        let @new_word = @word | words[@read_index];
        words[@write_index] = @new_word;
        @changed |= @word ^ @new_word;
    }
    @changed != 0
}`,
    `union_rows(@read:R,@write:R):boolean{
    let self=this
    assert(Idx.from(@read)<self.num_rows&&Idx.from(@write)<self.num_rows)
    let [@read_start,@read_end]=self.range(@read)
    let [@write_start,@write_end]=self.range(@write)
    let words=self.words
    let @changed=0n
    for(let @read_index=@read_start,@write_index=@write_start;@read_index<@read_end&&@write_index<@write_end;@read_index++,@write_index++){
        let @word=words.at(@write_index)
        let @new_word=@word|words.at(@read_index)
        words.set(@write_index,@new_word)
        @changed|=@word^@new_word
    }
    return @changed!=0n
}`],
  iter:[`pub fn iter(&self, @row: R) -> BitIter<'_, C> {
    assert!(@row.index() < self.num_rows);
    let (@start, @end) = self.range(@row);
    BitIter::new(&self.words[@start..@end])
}`,
    `iter(@row:R):BitIter<C>{
    let self=this
    assert(Idx.from(@row)<self.num_rows)
    let [@start,@end]=self.range(@row)
    return BitIter.new(self.words.slice(@start,@end))
}`],
};

export function matrixMethod(name:string,row:Row){
  need(Object.hasOwn(matrixOps,name),"unsupported row operation");
  const [pattern,body]=matrixOps[name];
  const vars:Record<string,string>={};
  requireShape(row,pattern,vars);
  distinct([...Object.values(vars),"self","words","WORD_BITS","Idx","iter","C","Vec","BitIter","BitMatrix","assert",
    "word_index_and_mask","num_words","usize","PhantomData","WordVec"]);
  const rendered=body.replace(/@(\w+)/g,(_,k)=>vars[k]);
  return !vars.mask?rendered:rendered.replace("{"+vars.word_index+","+vars.mask+"}","{"+["word_index","mask"].map(k=>k===vars[k]?k:k+":"+vars[k]).join(",")+"}");
}
