// Generic wrappers over a deque with an independent logical index.
// Keep inherent operations and each indexing trait in its own dictionary.
// The impl type parameter is erased once, at dictionary construction.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import type {Row} from "./item-syntax";
import {memberName} from "./record-fields";
import {members} from "./receiver-types";
import type {RecordIndex} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {substitute} from "./visitor-walker";

function operation(row:Row,context:Capture){
  const a={...context};
  const emit=(tail:string)=>"public static "+memberName(a.name)+substitute(tail,a);
  const head="pub(super) fn @name";
  if(shape(row,head+"()->Self{@record{@data:VecDeque::new(),@offset:0}}",a))
    return emit("(): Self {\n    return { @data: VecDeque.new(), @offset: 0 }\n}");
  if(shape(row,head+"(&self)->bool{self.@data.is_empty()}",a))
    return emit("(self: Self): bool { return self.@data.is_empty() }");
  if(shape(row,head+"(&self)->usize{self.@offset}",a))
    return emit("(self: Self): usize { return self.@offset }");
  if(shape(row,head+"(&mut self){self.@data.clear();}",a))
    return emit("(self: Self) { self.@data.clear() }");
  if(shape(row,head+`(&mut self,@value:@item)->usize{
    let @index=self.@offset+self.@data.len();
    self.@data.push_back(@value);
    @index
  }`,a))return emit(`(self: Self, @value: @item): usize {
    let @index = usize.add(self.@offset, self.@data.len())
    self.@data.push_back(@value)
    return @index
}`);
  for(const get of ["front","back"]){
    if(shape(row,head+"(&self)->Option<&@item>{self.@data."+get+"()}",a))
      return emit("(self: Self): Option<@item> { return self.@data."+get+"() }");
    if(shape(row,head+"(&mut self)->Option<&mut @item>{self.@data."+get+"_mut()}",a))
      return emit("(self: Self): Option<Mut<@item>> { return self.@data."+get+"_mut() }");
  }
  if(shape(row,head+`(&mut self)->Option<@item>{
    let @first=self.@data.pop_front()?;
    self.@offset+=1;
    Some(@first)
  }`,a))return emit(`(self: Self): Option<@item> {
    let @first = self.@data.pop_front()
    if (@first === None) return None
    self.@offset += 1
    return Some(@first.v)
}`);
}

function indexing(row:Row,a:Capture,mut:boolean){
  const t=mut?"IndexMut":"Index",fn=mut?"index_mut":"index",borrow=mut?"&mut ":"&";
  const associated=mut?"":"type Output=@item;";
  const b={...a};
  if(!shape(row,`impl<@item>${t}<usize> for @record<@item>{
    ${associated}
    fn ${fn}(${borrow}self,@index:usize)->${borrow}Self::Output{
      ${borrow}self.@data[@index.checked_sub(self.@offset).unwrap()]
    }
  }`,b))return;
  return substitute(`export function impl${t}<@item>(): ${t}<usize, @record<@item>, @item> {
${mut?"":"    type Output = @item\n"}    return {
        ${fn}(self, @index: usize): ${mut?"Mut<@item>":"Output"} {
            return self.@data.${fn}(usize.checked_sub(@index, self.@offset).unwrap())
        }
    }
}`,b);
}

export function dequeRecords(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("VecDeque")||!tokens.includes("checked_sub")||!tokens.includes("IndexMut"))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.length!==4)return;
  const [record,body,read,write]=plan.items,a:Capture=Object.create(null);
  const row=body.d.row,open=row.indexOf("{");
  if(!shape(record.d.row,"pub(super) struct @record<@item>{@data:VecDeque<@item>,@offset:usize,}",a)||
    !shape(row.slice(0,open),"impl<@item> @record<@item>",a))return;
  const immutable=indexing(read.d.row,a,false),mutable=indexing(write.d.row,a,true);
  if(!immutable||!mutable)return;
  const ctx=get(),s=ctx.scope;
  const imports=new Map([["VecDeque","alloc::collections::vec_deque::VecDeque"],
    ["Index","core::ops::index::Index"],["IndexMut","core::ops::index::IndexMut"]]);
  for(const u of plan.groups.flat()){
    const origin=imports.get(u.local);
    if(!origin||u.glob||s.find(u.path)?.external!==origin||s.find([u.local])?.external!==origin)return;
    imports.delete(u.local);
  }
  if(imports.size||!s.primitive("usize")||!s.primitive("bool")||!["Some","None","Option"].every(k=>s.prelude(k)))return;

  const api="./"+basename(s.file,".rs")+".api",code=(text:string)=>substitute(text,a);
  const notes=(pos:number,n=0)=>plan.notes(pos).map(line=>" ".repeat(n)+line);
  const out=['import { VecDeque, Index, IndexMut, usize, Option, Some, None, bool, Mut } from '+JSON.stringify(api),"",
    ...notes(record.at+1),code("export interface @record<@item> {"),
    code("    @data: VecDeque<@item>,"),...notes(body.at-1,4),code("    @offset: usize,"),"}","",
    ...notes(body.at+1),code(`export function impl<@item>() {
    type Self = @record<@item>
    return class {`)];
  let pos=body.at+open+1;
  for(const member of members(row,open)){
    const text=operation(member.row,a);
    if(!text)return;
    pos+=member.row.length;
    out.push(...notes(pos-1,8),...text.split("\n").map(line=>"        "+line));
  }
  out.push("    }","}","",...notes(write.at-1),immutable,"",...notes(Infinity),mutable,"");
  ctx.provide(s,"api",`export { IndexedDeque as VecDeque, boxedSome as Some, type BoxedOption as Option,
    type ReadIndex as Index, type WriteIndex as IndexMut, dequeIndex as usize } from "@rc2ts/collections";
export { None, Mut, type bool } from "@rc2ts/compat";
export type usize = number;
`);
  return out.join("\n");
}
