// Two-field indexed tables. Keep the index search and insertion-order
// iteration at their original call sites. Only the container primitives
// (including explicit Idx conversion) are supplied by the storage adapter.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {sharedVectorView} from "./collection-types";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function storage(ctx:RecordIndex){
  const s=ctx.scope,vec=binding(s,"IndexVec","struct"),v=vec.owner;
  const slice=binding(v,"IndexSlice","struct"),view=slice.owner;
  need(sharedVectorView(vec,slice)&&sameBinding(v.find(["Idx"]),binding(s,"Idx","trait"))&&
    sameBinding(view.find(["Idx"]),binding(s,"Idx","trait")),"indexed shared storage");
  signature(v,`#[derive(Clone,PartialEq,Eq,Hash)]#[repr(transparent)] pub struct IndexVec<I:Idx,T>{
    pub raw:Vec<T>,_marker:PhantomData<fn(&I)>,}`);
  signature(v,"pub const fn new()->Self{IndexVec::from_raw(Vec::new())}");
  signature(v,"pub const fn from_raw(raw:Vec<T>)->Self{IndexVec{raw,_marker:PhantomData}}");
  signature(v,"fn from_iter<J>(iter:J)->Self where J:IntoIterator<Item=T>,{IndexVec::from_raw(Vec::from_iter(iter))}");
  signature(v,"pub fn into_iter(self)->vec::IntoIter<T>{self.raw.into_iter()}");
  signature(view,"pub fn iter(&self)->slice::Iter<'_,T>{self.raw.iter()}");
  signature(view,"pub const fn len(&self)->usize{self.raw.len()}");
  signature(view,"pub const fn is_empty(&self)->bool{self.raw.is_empty()}");
  signature(view,`pub fn get<R:IntoSliceIdx<I,[T]>>(&self,index:R,)->Option<&<R::Output as SliceIndex<[T]>>::Output>{
    self.raw.get(index.into_slice_idx())}`);
  signature(view,"fn index(&self,index:R)->&Self::Output{&self.raw[index.into_slice_idx()]}");
  const check="let _=I::new(self.len());";
  signature(view,`pub fn indices(&self,)->impl DoubleEndedIterator<Item=I>+ExactSizeIterator+Clone+'static{
    ${check}(0..self.len()).map(|n|I::new(n))}`);
  for(const owned of [true,false]){
    const prefix=owned?"into_":"",borrow=owned?"":"&";
    signature(owned?v:view,`pub fn ${prefix}iter_enumerated(${borrow}self${owned?",":""})->impl DoubleEndedIterator<Item=(I,${borrow}T)>+ExactSizeIterator{
      ${check}self.raw.${prefix}iter().enumerate().map(|(n,t)|(I::new(n),t))}`);
  }
}

function inherent(row:Row,vars:Capture){
  const a={...vars};
  const emit=(body:string)=>"public "+memberName(a.name)+substitute(body,a);
  const head="#[inline]pub fn @name";
  if(shape(row,head+"()->Self{@map{@rows:IndexVec::new(),@keys:Vec::new()}}",a))
    return emit("(): Self {\n    return { @rows: IndexVec.new(), @keys: Vec.new() }\n}");
  for(const [op,ty] of [["len","usize"],["is_empty","bool"]])
    if(shape(row,head+"(&self)->"+ty+"{self.@rows."+op+"()}",a))
      return emit("(self: Self): "+ty+" { return self.@rows."+op+"() }");
  if(shape(row,head+"(&self,@idx:@I)->Option<&(@K,@V)>{self.@rows.get(@idx)}",a))
    return emit("(self: Self, @idx: @I): Option<Pair<@K, @V>> { return self.@rows.get(@idx) }");
  for(const indexed of [false,true]){
    const item="Pair<@K, @V>",type=indexed?"At<@I, "+item+">":item;
    const op=indexed?"iter_enumerated":"iter";
    const pair=(t:string)=>indexed?"(@I,"+t+")":t;
    if(shape(row,head+"(self)->impl DoubleEndedIterator<Item="+pair("(@K,@V)")+">{self.@rows.into_"+op+"()}",a))
      return emit("(self: Self): DoubleEndedIterator<"+type+"> { return self.@rows.into_"+op+"() }");
    const pattern=indexed?"(i,(k,v))":"(k,v)";
    if(shape(row,head+"(&self)->impl '_+DoubleEndedIterator<Item="+pair("(&@K,&@V)")+">{self.@rows."+op+
        "().map(|"+pattern+"|"+pattern+")}",a)){
      const unpack=indexed?"{ i, x: { k, v } }":"{ k, v }";
      return emit("(self: Self): DoubleEndedIterator<"+type+"> {\n    return self.@rows."+op+
        "().map(("+unpack+") => ("+unpack+"))\n}");
    }
  }
  if(shape(row,head+`(&self,@key:@K)->impl Iterator<Item=(@I,&@V)>{
    let @lo=self.@keys.partition_point(|&i|self.@rows[i].0<@key);
    self.@keys[@lo..].iter().map_while(move |&i|{
      let (k,v)=&self.@rows[i];
      (k==&@key).then_some((i,v))
    })
  }`,a)){
    need(!vars.pairs||vars.pairs===a.name,"enumerated lookup");
    vars.pairs=a.name;
    return emit(`(self: Self, @key: @K): Iterator<Hit<@I, @V>> {
    let @lo = self.@keys.partition_point(i => self.@rows.at(i).k.lt(@key))
    return self.@keys.slice(@lo).iter().map_while(i => {
        let { k, v } = self.@rows.at(i)
        return then_some(k.eq(@key), { i, v })
    })
}`);
  }
  if(shape(row,head+"(&self,@key:@K)->impl Iterator<Item=&@V>{self.@pairs(@key).map(|(_,v)|v)}",a)){
    need(!vars.lookup||vars.lookup===a.name,"value lookup");
    vars.lookup=a.name;
    vars.pairs=a.pairs;
    return emit("(self: Self, @key: @K): Iterator<@V> {\n    return this.@pairs(self, @key).map(({ v }) => v)\n}");
  }
  if(shape(row,head+"(&self,@key:@K)->bool{self.@lookup(@key).next().is_some()}",a)){
    vars.lookup=a.lookup;
    return emit("(self: Self, @key: @K): bool { return this.@lookup(self, @key).next().is_some() }");
  }
}

function trait(row:Row,a:Capture){
  const emit=(s:string)=>substitute(s,a);
  const g="<@I:Idx,@K,@V>",r=" for @map<@I,@K,@V>";
  if(shape(row,"impl<@I:Idx,@K:Eq,@V:Eq>Eq"+r+"{}",a))
    return emit("export type implEq<@I extends Idx, @K extends Eq, @V extends Eq> = @map<@I, @K, @V>");
  if(shape(row,"impl<@I:Idx,@K:PartialEq,@V:PartialEq> PartialEq"+r+
    "{fn eq(&self,@other:&Self)->bool{self.@rows==@other.@rows}}",a))
    return emit(`export function implPartialEq<@I extends Idx, @K extends PartialEq, @V extends PartialEq>(): PartialEq<@map<@I, @K, @V>> {
    return { eq(self, @other): bool { return self.@rows.eq(@other.@rows) } }
}`);
  if(shape(row,"impl"+g+"Hash"+r+` where @K:Hash,@V:Hash,{
    fn hash<@H:Hasher>(&self,@hasher:&mut @H){self.@rows.hash(@hasher)}
  }`,a))return emit(`export function implHash<@I extends Idx, @K extends Hash, @V extends Hash>() {
    type Self = @map<@I, @K, @V>
    return { hash<@H extends Hasher>(self: Self, @hasher: @H) { self.@rows.hash(@hasher) } }
}`);
  if(shape(row,"impl<@I:Idx,@K:Ord,@V>FromIterator<(@K,@V)>"+r+`{
    fn from_iter<@J>(@iter:@J)->Self where @J:IntoIterator<Item=(@K,@V)>,{
      let @rows=IndexVec::<@I,_>::from_iter(@iter);
      let mut @keys:Vec<_>=@rows.indices().collect();
      @keys.sort_by_key(|&@idx|&@rows[@idx].0);
      @map{@rows,@keys}
    }
  }`,a))return emit(`export function implFromIterator<@I extends Idx, @K extends Ord, @V>(@I: Idx<@I>) {
    type Self = @map<@I, @K, @V>
    return {
        from_iter<@J extends Iterable<Pair<@K, @V>>>(@iter: @J): Self {
            let @rows = IndexVec.from_iter(@iter, @I)
            let @keys: Vec<@I> = @rows.indices().collect()
            @keys.sort_by_key(@idx => @rows.at(@idx).k)
            return { @rows, @keys }
        }
    }
}`);
  if(shape(row,"impl"+g+"std::ops::Index<@I>"+r+`{
    type Output=@V;
    fn index(&self,@idx:@I)->&Self::Output{&self.@rows[@idx].1}
  }`,a))return emit(`export function implIndex<@I extends Idx, @K, @V>(): Index<@I, @map<@I, @K, @V>, @V> {
    type Output = @V
    return { index(self, @idx: @I): Output { return self.@rows.at(@idx).v } }
}`);
}

export function orderedIndexRecords(tokens:Row,get:()=>RecordIndex){
  if(!["partition_point","sort_by_key","IndexVec","map_while"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.length<3)return;
  const [record,methods,...traits]=plan.items,a:Capture=Object.create(null);
  if(!shape(record.d.row,`#[derive(Clone,Debug,StableHash)] pub struct @map<@I:Idx,@K,@V>{
    @rows:IndexVec<@I,(@K,@V)>,#[stable_hash(ignore)] @keys:Vec<@I>,
  }`,a))return;
  const ctx=get(),s=ctx.scope;
  const names=new Set(["Hash","Hasher","Idx","IndexVec","StableHash"]);
  for(const u of plan.groups.flat()){
    const found=s.find([u.local]);
    if(u.glob||!names.delete(u.local)||!found||!sameBinding(s.find(u.path),found))return;
  }
  if(names.size||s.macro(["StableHash"])?.owner.id!=="rustc_macros"||
    s.find(["std","ops","Index"])?.external!=="core::ops::index::Index"||
    ["Hash","Hasher"].some(n=>s.find([n])?.external!=="core::hash::"+n)||
    !["Eq","PartialEq","Ord","Vec","Option","Iterator","DoubleEndedIterator","FromIterator","IntoIterator"].every(n=>s.prelude(n)))return;
  storage(ctx);
  const row=methods.d.row,open=row.indexOf("{");
  requireShape(row.slice(0,open),"impl<@I:Idx,@K:Ord,@V> @map<@I,@K,@V>",a);
  const notes=(pos:number,n=0)=>plan.notes(pos).map(line=>" ".repeat(n)+line);
  const api="./"+basename(s.file,".rs")+".api",code=(text:string)=>substitute(text,a);
  const support="Index Pair At Hit Hash Hasher Idx IndexVec Ord Vec Option then_some Eq PartialEq DoubleEndedIterator Iterator".split(" ");
  const out=["import { "+support.join(", ")+", usize, bool } from "+JSON.stringify(api),"",
    ...notes(record.at+1),code("export type @map<@I extends Idx, @K, @V> = {"),
    ...notes(record.at+record.d.row.indexOf(a.rows)+1,4),code("    @rows: IndexVec<@I, Pair<@K, @V>>"),
    ...notes(methods.at-1,4),code("    @keys: Vec<@I>"),"}","",...notes(methods.at+1),
    code(`export function impl<@I extends Idx, @K extends Ord, @V>() {
    type Self = @map<@I, @K, @V>
    return new class {`)];
  let pos=methods.at+open+1;
  const seen=new Set<string>();
  for(const member of members(row,open)){
    const op=inherent(member.row,a);
    if(!op||seen.has(member.row[member.start+1]))return;
    seen.add(member.row[member.start+1]);
    pos+=member.row.length;
    out.push(...notes(pos-1,8),indent(indent(op)));
  }
  if(!seen.has(a.lookup)||!seen.has(a.pairs))return;
  out.push("    }","}");
  const rendered=new Set<string>();
  for(const t of traits){
    const ts=trait(t.d.row,{...a});
    if(!ts||rendered.has(ts))return;
    rendered.add(ts);
    out.push("",...notes(t.at+t.d.row.length-1),ts);
  }
  ctx.provide(s,"api",['import { OrderedIndex } from "@rc2ts/collections";',
    'export { type usize, type bool } from "@rc2ts/collections";',
    ...support.map(n=>"export import "+n+" = OrderedIndex."+n+";"),""].join("\n"));
  return out.concat(...notes(Infinity),"").join("\n");
}
