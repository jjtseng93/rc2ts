import {includes} from "./clock-inputs";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

// Only the initialized prefix is exposed. Vec and SmallVec can obtain
// pointers directly. ThinVec goes through separate slice accessors.
function storage(ctx:RecordIndex){
  const s=ctx.scope;
  need(["Vec","FnMut","IntoIterator","Drop"].every(n=>s.prelude(n))&&[
    "ptr::read","ptr::write","mem::forget",
  ].every(n=>s.find(n.split("::"))?.external==="core::"+n),"pointer operations");
  for(const [id,owner,reg,ops] of [
    ["SmallVec","smallvec","smallvec-",[
      "pub unsafe fn set_len(&mut self,new_len:usize)",
      "pub fn insert(&mut self,index:usize,element:A::Item)",
      "pub fn as_ptr(&self)->*const A::Item","pub fn as_mut_ptr(&mut self)->*mut A::Item",
    ]],
    ["ThinVec","thin_vec","thin-vec-",[
      "pub unsafe fn set_len(&mut self,len:usize)",
      "pub fn insert(&mut self,idx:usize,elem:T)",
      "pub fn as_slice(&self)->&[T]","pub fn as_mut_slice(&mut self)->&mut[T]",
    ]],
  ] as const){
    const b=s.find([id]),data=b?.owner.packageTokens?.()??[];
    need(b?.kind==="struct"&&b.name===id&&b.owner.id===owner&&b.owner.registry?.startsWith(reg)&&
      includes(data,"pub fn len(&self)->usize")&&ops.every(op=>includes(data,op)),"vector operations for "+id);
  }
  ctx.provide(s,"api",`import {vector_ptr} from "@rc2ts/collections";
export import mem=vector_ptr.mem;
export import ptr=vector_ptr.ptr;
export import Vec=vector_ptr.Vec;
export import Mut=vector_ptr.Mut;
export import Drop=vector_ptr.Drop;
export type SmallVec<T,N extends usize>=vector_ptr.SmallVec<T,N>;
export type ThinVec<T>=vector_ptr.ThinVec<T>;
export type usize=vector_ptr.usize;
export type IntoIterator<T>=vector_ptr.IntoIterator<T>;
export type FnMut<T,I>=vector_ptr.FnMut<T,I>;
export type Const<T>=vector_ptr.Const<T>;
export type Bound<T>=vector_ptr.Bound<T>;
`);
  return ctx.relative(s,"api");
}

function delegates(row:Row,a:Capture,seen:Set<string>){
  const open=row.indexOf("{"),head=row.slice(0,open),p:Capture={ops:a.ops};
  const inline=shape(head,"unsafe impl<T,const @n:usize>@ops for SmallVec<[T;@n]>",p);
  if(!inline)requireShape(head,"unsafe impl<T>@ops for @vec<T>",p);
  const vec=inline?"SmallVec":p.vec;
  need(["SmallVec","Vec","ThinVec"].includes(vec)&&!seen.has(vec),"unique container implementation");
  seen.add(vec);
  if(inline)distinct([p.n,"usize","T","Elem",vec,a.ops]);
  const [read,write]=vec==="ThinVec"?["self.as_slice()","self.as_mut_slice()"]:["self","self"];
  requireShape(row.slice(open),`{
    type Elem=T;
    fn len(&self)->usize{self.len()}
    unsafe fn set_len(&mut self,@len:usize){unsafe{self.set_len(@len);}}
    fn as_ptr(&self)->*const Self::Elem{${read}.as_ptr()}
    fn as_mut_ptr(&mut self)->*mut Self::Elem{${write}.as_mut_ptr()}
    fn insert(&mut self,@idx:usize,@elem:Self::Elem){self.insert(@idx,@elem);}
  }`,p);
  distinct([p.idx,p.elem,"self"]);
  distinct([p.len,"self"]);
  return substitute(`export function impl${vec}<T${inline?",const @n extends usize":""}>():@ops<${vec}<T${inline?",@n":""}>,T>{
    type Elem=T
    return {
        len(self):usize{return self.len()},
        set_len(self,@len:usize){unsafe:{self.set_len(@len)}},
        as_ptr(self):Const<Elem>{return ${read}.as_ptr()},
        as_mut_ptr(self):Mut<Elem>{return ${write}.as_mut_ptr()},
        insert(self,@idx:usize,@elem:Elem){self.insert(@idx,@elem)}
    }
}`,p);
}

export function vectorRelocation(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["SmallVec","ThinVec","Drop","forget","as_mut_ptr","FnMut","unsafe"].every(k=>tokens.includes(k)))return;
  const {imports,items,header,footer}=sections(tokens);
  if(items[0]?.body[1]!=="trait")return;
  requireShape(imports,"use std::{mem,ptr};use smallvec::SmallVec;use thin_vec::ThinVec;",{});
  need(items.length>=4,"vector protocols");
  const [trait,body,access,...rest]=items,a:Capture={};
  requireShape(trait.body,`pub trait @trait<T>{
    fn @method<F,I>(&mut self,@f:F) where F:FnMut(T)->I,I:IntoIterator<Item=T>;
  }`,a);
  requireShape(body.body,`impl<V:@ops>@trait<V::Elem> for V{
    fn @method<F,I>(&mut self,mut @f:F)
      where F:FnMut(V::Elem)->I,I:IntoIterator<Item=V::Elem>,{
      struct @guard<'a,V:@ops>(&'a mut V);
      impl<'a,V:@ops> Drop for @guard<'a,V>{fn drop(&mut self){unsafe{self.0.set_len(0);}}}
      let @g=@guard(self);
      let mut @read=0;
      let mut @write=0;
      unsafe{
        while @read<@g.0.len(){
          let @val=ptr::read(@g.0.as_ptr().add(@read));
          let @it=@f(@val).into_iter();
          @read+=1;
          for @next in @it{
            if @write<@read{
              ptr::write(@g.0.as_mut_ptr().add(@write),@next);
              @write+=1;
            }else{
              @g.0.insert(@write,@next);
              @read+=1;
              @write+=1;
            }
          }
        }
        @g.0.set_len(@write);
        mem::forget(@g);
      }
    }
  }`,a);
  requireShape(access.body,`pub unsafe trait @ops{
    type Elem;
    fn len(&self)->usize;
    unsafe fn set_len(&mut self,@len:usize);
    fn as_ptr(&self)->*const Self::Elem;
    fn as_mut_ptr(&mut self)->*mut Self::Elem;
    fn insert(&mut self,@idx:usize,@elem:Self::Elem);
  }`,a);
  distinct([a.trait,a.ops,a.guard,"impl","mem","ptr","Bound","Vec","ThinVec","SmallVec","Drop","Const","Mut","FnMut","IntoIterator","usize","implVec","implSmallVec","implThinVec","Elem","V","T","F","I"]);
  distinct([a.f,a.g,a.read,a.write,a.val,a.it,"self","mem","ptr","Drop",a.guard]);
  distinct([a.next,a.g,a.read,a.write,a.it,"ptr"]);
  distinct([a.len,"self"]);
  distinct([a.idx,a.elem,"self"]);
  const seen=new Set<string>();
  const adapters=rest.flatMap(d=>[...d.docs,...d.comments,delegates(d.body,a,seen)]);
  const api=storage(get());
  const doc=(notes:Row,n:number)=>notes.map(t=>" ".repeat(n)+t+"\n").join("");
  const docs=new Map<number,Row>();
  const start=tokens.indexOf("impl");
  let index=0;
  for(let i=start;i<tokens.length&&index<body.body.length;i++){
    const t=tokens[i];
    if(t.startsWith("//"))docs.set(index,[...docs.get(index)??[],t]);
    else index++;
  }
  let mark=0;
  function comments(end:number,n:number){
    const rows=[];
    while(mark<=end)rows.push(...docs.get(mark++)??[]);
    return doc(rows,n);
  }
  const r=body.body;
  const notes=[
    doc(trait.comments,4),doc(body.docs,0),comments(r.indexOf("drop"),8),comments(r.indexOf("set_len"),16),
    comments(r.indexOf("while"),12),comments(r.indexOf("ptr"),16),comments(r.indexOf("insert"),24),
    comments(r.lastIndexOf("set_len"),12),comments(r.indexOf("forget"),12),comments(r.length,4),
    doc([...access.docs,...access.comments],0),
  ];
  const code=substitute(`import {mem,ptr,SmallVec,ThinVec,Vec,usize,IntoIterator,FnMut,Const,Mut,Drop,Bound} from ${JSON.stringify(api)}
export type @trait<T,V>={
%doc%    @method<F extends FnMut<T,I>,I extends IntoIterator<T>>(self:V,@f:F):void
}
%doc%export function impl<V extends Bound<Elem>,Elem>():@trait<Elem,V>{
    return {@method(self,@f){
%doc%        class @guard<V extends Bound<Elem>> extends Drop<V>{
            drop(){unsafe:{
%doc%                this.v.set_len(0)
            }}
        }
        using @g=new @guard(self)
        let @read=0
        let @write=0
        unsafe:{
%doc%            while(@read<@g.v.len()){
%doc%                let @val=ptr.read(@g.v.as_ptr().add(@read))
                let @it=@f(@val).into_iter()
                @read+=1
                for(let @next of @it){
                    if(@write<@read){
                        ptr.write(@g.v.as_mut_ptr().add(@write),@next)
                        @write+=1
                    }else{
%doc%                        @g.v.insert(@write,@next)
                        @read+=1
                        @write+=1
                    }
                }
            }
%doc%            @g.v.set_len(@write)
%doc%            mem.forget(@g)
        }
%doc%    }}
}
%doc%export type @ops<V,Elem>={
    len(self:V):usize
    set_len(self:V,@len:usize):void
    as_ptr(self:V):Const<Elem>
    as_mut_ptr(self:V):Mut<Elem>
    insert(self:V,@idx:usize,@elem:Elem):void
}`,a);
  return [...header,...trait.docs,code.replace(/%doc%/g,()=>notes.shift()!),...adapters,...footer,""].join("\n");
}
