// Recognize a compiler diagnostic hook by its complete AtomicRef contract.
// Keep the transcribers, default callback, global slot, unwind payload and
// typed entry point together in their original module.
import {implementationItems} from "./associated-impl-syntax";
import {publicMacro,macroNotes} from "./macro-public";
import {read,print} from "./choice-head";
import {ensure} from "./body-inputs";
import {typeName} from "./record-fields";
import {signature} from "./lint-handler";
import {sameBinding} from "./input-shapes";
import {stringToken} from "./record-code";
import {distinct} from "./expansion-bridge";
import {rustTokens} from "./rust";
import type {RecordScope} from "./record-index";
import type {Row} from "./item-syntax";

export function diagnosticHook(source:string,tokens:Row,get:(()=>RecordScope)|undefined){
  if(!get||!["macro","panic_any","static","track_caller","AtomicRef"].every(k=>tokens.includes(k)))return;
  const group=implementationItems(tokens,["struct","macro","fn","static"],false);
  if(!group||group.items.length<5)return;
  const [marker,...rest]=group.items;
  const [call,slot,init]=rest.slice(-3),macros=rest.slice(0,-3);
  if(marker.kind!=="struct"||call.kind!=="fn"||slot.kind!=="static"||init.kind!=="fn"||macros.some(e=>e.kind!=="macro"))return;
  const offsets:number[]=[],raw=rustTokens(source,false,offsets),active=tokens.filter(t=>!t.startsWith("//"));
  ensure(raw.length===active.length&&raw.every((x,i)=>x===active[i]),"unverified diagnostic configuration");
  const hooks=macros.map(({d,at})=>publicMacro(source,offsets,d.row,at));
  let a=read(marker.d.row,"pub struct @marker;");
  a=read(call.d.row,`#[cold]#[track_caller]
    pub fn @call(@s:Option<@span>,@args:@fmt::Arguments<'_>,@loc:&'static @location<'static>,)->!{
      let @result=(*@slot)(@s,@args,@loc);
      if @result{@panic(@marker);}else{@panic(format!(@@message));}
    }`,a);
  ensure(stringToken(a.message[0])==="{"+a.args[0]+"}","expected a Display panic payload");
  a=read(slot.d.row,`pub static @slot:@atomic<
    fn(Option<@span>,@fmt::Arguments<'_>,&'static @location<'static>)->bool,
  > = @atomic::new(&(@initial as _));`,a);
  a=read(init.d.row,`fn @initial(
    _:Option<@span>,@ignored:@fmt::Arguments<'_>,@site:&'static @location<'static>,
  )->bool{@value}`,a);
  ensure(a.value[0]==="true"||a.value[0]==="false","expected literal diagnostic default");
  const scope=get();
  const type=(k:string)=>typeName(a[k][0]);
  const names=["marker","call","slot","initial"].map(type);
  const keys=["fmt","location","panic","atomic","span"],imports=keys.map(type);
  const top=[...names,...imports,...hooks.map(m=>m.key),"Option"];
  distinct([...top,...["s","args","loc","result"].map(type)]);
  distinct([...top,...["ignored","site"].map(type)]);
  const uses=group.groups.flat();
  ensure(uses.length===imports.length&&imports.every(name=>{
    const u=uses.find(u=>u.local===name),b=u&&scope.find(u.path);
    return b&&!u.vis&&!u.glob&&sameBinding(scope.find([name]),b);
  }),"unverified hook imports");
  const span=scope.find([a.span[0]]),atom=scope.find([a.atomic[0]]);
  ensure(scope.find([a.fmt[0],"Arguments"])?.external==="core::fmt::Arguments"&&
    scope.find([a.location[0]])?.external==="core::panic::location::Location"&&
    scope.find([a.panic[0]])?.external==="std::panic::panic_any"&&scope.prelude("Option")&&
    scope.prelude("format")&&!scope.macro(["format"])&&
    span?.owner.id==="rustc_span::span_encoding"&&span.name==="Span"&&span.kind==="struct"&&
    atom?.owner.id==="rustc_data_structures::atomic_ref"&&atom.name==="AtomicRef"&&atom.kind==="struct",
    "missing span or panic API");
  signature(span.owner,"#[repr(packed(4))]pub struct Span(u64);");
  signature(atom.owner,`pub const fn new(initial:&'static T)->AtomicRef<T>{
    AtomicRef(AtomicPtr::new(initial as *const T as *mut T),PhantomData)
  }`);
  signature(atom.owner,`fn deref(&self)->&Self::Target{unsafe{&*self.0.load(Ordering::SeqCst)}}`);
  signature(atom.owner,`pub fn swap(&self,new:&'static T)->&'static T{
    unsafe{&*self.0.swap(new as *const T as *mut T,Ordering::SeqCst)}
  }`);
  const exported=["fmt","Location","panic_any","AtomicRef","Span"];
  const list=imports.map((name,i)=>([0,1,4].includes(i)?"type ":"")+exported[i]+(name===exported[i]?"":" as "+name));
  list.splice(4,0,"type Option");
  const notes=macroNotes(group.notes);
  const lines=['import { '+list.join(", ")+' } from "@rc2ts/bug";',"",...notes(marker.at+1),print(a,"export class @marker {}"),""];
  for(let i=0;i<macros.length;i++){
    const m=macros[i];
    lines.push(...notes(m.at+1),hooks[i].code,"");
    group.notes(m.at+m.d.row.length);
  }
  lines.push(...notes(call.at+call.d.row.length),
    print(a,`export function @call(
    @s: Option<@span>,
    @args: @fmt.Arguments,
    @loc: @location,
): never {
    let @result = @slot.invoke(@s, @args, @loc);
    if (@result) {
        @panic(new @marker());
    } else {
        @panic(@args());
    }
}`),"",...notes(slot.at+slot.d.row.length),
    print(a,`export const @slot: @atomic<
    (@s: Option<@span>, @args: @fmt.Arguments, @loc: @location) => boolean
> = @atomic.new(@initial);`),"",...notes(init.at+init.d.row.length),
    print(a,`function @initial(
    _: Option<@span>,
    @ignored: @fmt.Arguments,
    @site: @location,
): boolean {
    return @value;
}`),...notes(Infinity),"");
  return lines.join("\n");
}
