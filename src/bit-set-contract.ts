// The host bitset is valid for ordinary integer indices and membership
// operations. Prove the word layout, bounds and change flag before using it.
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {implementations} from "./receiver-inputs";
import {decl,members} from "./receiver-types";
import {attributes,type RecordBinding,type Declaration} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {visibility} from "./use";

const body=(d:Declaration)=>d.row.slice(d.start);
export const bitSetSpecifier="@rc2ts/bit_set";

export function bitSetContract(b:RecordBinding){
  const {owner,name}=b;
  if(!owner.local||b.kind!=="struct"||b.indexType||decl(b).vis!=="pub")throw SyntaxError("expected a public bit set");
  const layout=shape(body(decl(b)),"struct @set<@t>{@size:usize,@words:Box<[@word]>,@marker:@phantom<@t>,}",{set:name});
  if(!layout||!owner.primitive("usize")||!owner.primitive("u64")||!owner.primitive("bool")||
     !["Box","vec","assert","size_of"].every(id=>owner.prelude(id))||
     !/^(?:std|core)::marker::PhantomData$/.test(owner.find([layout.phantom])?.external??""))
    throw SyntaxError("unsupported bit set layout");
  const {word,size,words,marker,phantom,t}=layout;
  const alias=binding(owner,word,"type");
  requireShape(body(decl(alias)),"type @word=u64;",{word});
  const functions=new Map<string,Row>();
  let idx="";
  for(const {row,open,trait,params} of implementations(b)){
    if(trait.length||params.length!==1)continue;
    const head=shape(params[0],"@t:@idx",{t});
    if(!head)continue;
    for(const d of members(row,open)){
      const r=body(d);
      if(d.vis!=="pub"||r[0]!=="fn"||!["new_empty","contains","insert"].includes(r[1]))continue;
      if(functions.has(r[1])||idx&&idx!==head.idx)throw SyntaxError("ambiguous bit set operation");
      idx=head.idx;
      functions.set(r[1],r);
    }
  }
  const index=binding(owner,idx,"trait"),trait=decl(index),open=trait.row.indexOf("{",trait.start);
  if(![...members(trait.row,open)].some(d=>shape(body(d),"fn index(self)->usize;")))
    throw SyntaxError("missing scalar index");
  const make:Capture={t,size,words,marker,phantom,set:name};
  requireShape(functions.get("new_empty")??[],
    "fn new_empty(@size:usize)->@set<@t>{let @n=@len(@size);@set{@size,@words:vec![0;@n].into_boxed_slice(),@marker:@phantom,}}",make);
  const read:Capture={t,size,words};
  requireShape(functions.get("contains")??[],
    "fn contains(&self,@v:@t)->bool{assert!(@v.index()<self.@size);let (@i,@m)=@mask(@v);(self.@words[@i]&@m)!=0}",read);
  const update:Capture={t,size,words};
  const insert=functions.get("insert")??[],assertion=insert.indexOf("assert")+2;
  if(insert[assertion]!=="(")throw SyntaxError("missing insertion bound");
  const end=groupEnd(insert,assertion),[bound,...message]=parts(insert.slice(assertion+1,end-1),true);
  // The panic wording is immaterial. Check that all arguments merely
  // report the same checked index and domain.
  requireShape([...insert.slice(0,assertion+1),...bound,...insert.slice(end-1)],
    "fn insert(&mut self,@v:@t)->bool{assert!(@v.index()<self.@size);@add(&mut self.@words,@v)}",update);
  if(message.length&&(message.length!==3||message[0].length!==1||stringToken(message[0][0])===undefined||
     !shape(message[1],"@v.index()",update)||!shape(message[2],"self.@size",update)))
    throw SyntaxError("unsupported insertion assertion arguments");
  function helper(id:string){return body(decl(binding(owner,id,"fn")));}
  const unit:Capture={idx,len:make.len};
  requireShape(helper(make.len),"fn @len<@k:@idx>(@n:@k)->usize{@n.index().div_ceil(@bits)}",unit);
  requireShape(helper(read.mask),
    "fn @mask<@k:@idx>(@v:@k)->(usize,@word){let @v=@v.index();let @i=@v/@bits;let @m=1<<(@v%@bits);(@i,@m)}",
    {idx,mask:read.mask,bits:unit.bits,word});
  requireShape(helper(update.add),
    "fn @add<@k:@idx>(@w:&mut [@word],@v:@k)->bool{let (@i,@m)=@mask(@v);let @cell=&mut @w[@i];let @old=*@cell;let @next=@old|@m;*@cell=@next;@next!=@old}",
    {idx,mask:read.mask,add:update.add,word});
  const constants=new Map<string,Row>(),row=owner.source().tokens;
  for(let i=0;i<row.length;){
    const k=visibility(row,attributes(row,i).end).end,end=itemEnd(row,k);
    if(end<=i)throw SyntaxError("invalid bit storage item");
    if(row[k]==="const"&&row[k+2]===":")constants.set(row[k+1],row.slice(k,end));
    i=end;
  }
  const sizes:Capture={bits:unit.bits,word};
  requireShape(constants.get(unit.bits)??[],"const @bits:usize=@bytes*8;",sizes);
  requireShape(constants.get(sizes.bytes)??[],"const @bytes:usize=size_of::<@word>();",sizes);
  return index;
}
