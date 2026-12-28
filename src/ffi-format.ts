// A formatter borrows a typed foreign handle, builds a Rust UTF-8 string
// and forwards write_str's Result without converting a formatter error.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {bufferParameter,builderBody} from "./ffi-buffers";
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";
import {find,same} from "./query-contract";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {decl} from "./receiver-types";
import type {RecordScope,RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {substitute} from "./visitor-walker";

export function writer(s:RecordScope,row:Row){
  const a:Capture=Object.create(null),literals:string[]=[];
  const input=row.map(t=>{
    const value=stringToken(t);
    if(value===undefined)return t;
    literals.push(value);
    return "message";
  });
  if(!shape(input,`impl<'@life> fmt::Debug for @name<'@life>{
    fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{
      @f.write_str(&@ns::@build(|@stream|unsafe{
        @ns::@write(*self,@stream);
      }).expect(message),)
    }
  }`,a))return;
  ensure(literals.length===1&&s.find(["fmt","Debug"])?.external==="core::fmt::Debug","unverified Debug formatter");
  const handle=find(s,a.name),build=find(s,a.ns+"::"+a.build),fn=find(s,a.ns+"::"+a.write);
  ensure(fn.foreignItem&&fn.kind==="fn"&&fn.name===a.write&&handle.name===a.name&&build.name===a.build,"missing writer ABI");
  const {item,header}=fn.foreignItem;
  requireShape(header,'#[link(name="llvm-wrapper",kind="static")] unsafe extern "C"',a);
  requireShape(item,"pub(crate) fn @write<'@param>(@arg:@name<'@param>,@out:&@buffer);",a);
  same(fn.owner,a.name,handle);
  requireShape(decl(handle).row.slice(decl(handle).start),`struct @name<'@brand>{
    @field:ptr::NonNull<@raw>, @marker:@phantom<'@brand>,
  }`,a);
  const rust=find(build.owner,a.buffer);
  same(fn.owner,a.buffer,rust);
  const body=decl(build).row;
  requireShape(body,`pub(crate) fn @build(@f0:impl FnOnce(&@buffer))->Result<String,FromUtf8Error>{
    String::from_utf8(@buffer::@builder(@f0))
  }`,a);
  ensure(build.owner.find(["FromUtf8Error"])?.external==="alloc::string::FromUtf8Error"&&
    build.owner.prelude("String")&&build.owner.prelude("Result")&&build.owner.prelude("FnOnce"),"invalid buffer result");
  const bytes=decl(find(build.owner,a.builder)).row;
  requireShape(bytes,`pub(crate) fn @builder(@g:impl FnOnce(&@buffer))->Vec<u8>{
    @buffer::@builder(@g)
  }`,a);
  ensure(build.owner.prelude("Vec")&&build.owner.primitive("u8"),"unverified byte representation");
  return {a,message:literals[0],s,handle,rust,build,body,bytes};
}
export type Writer=NonNullable<ReturnType<typeof writer>>;

export function renderWriter(ctx:RecordIndex,w:Writer,local:boolean,notes:Row=[]){
  const {a,s,rust,build}=w,emit=(t:string)=>substitute(t,a);
  const buffer=ctx.load(rust.owner);
  ensure(buffer&&buffer.includes(emit("export const @buffer = {"))&&buffer.includes(emit("@builder(")),"missing translated buffer");
  if(local){
    const provider=ctx.load(w.handle.owner);
    ensure(provider&&provider.includes(emit("export type @name<"))&&provider.includes(emit("@field: ptr.NonNull<@raw>")),"missing translated handle");
  }
  const source=ctx.link(rust.owner);
  const binder=bufferParameter(rust.owner,a.buffer,a.builder);
  ensure(buffer.includes("export class "+binder.inner+" extends Owner"),"unresolved generic buffer");
  // Each closure monomorph owns its own call site. Share storage and the
  // validated RustStringInner implementation with the public module.
  const impl=[
    'import { String, Result, FromUtf8Error, FnOnce, Vec, u8 } from "@rc2ts/ffi";',
    "import { "+binder.inner+" } from "+JSON.stringify(source)+";","",
    "type "+binder.outer+" = "+binder.inner+";",
    ...builderBody(binder,false),"",
    emit("export function @build(@f0: FnOnce<@buffer>): Result<String, FromUtf8Error> {"),
    emit("    return String.from_utf8(@buffer.@builder(@f0));"),
    "}","",
    emit("export function @builder(@g: FnOnce<@buffer>): Vec<u8> {"),
    emit("    return @buffer.@builder(@g);"),
    "}","",
  ].join("\n");
  const spec=ctx.provide(build.owner,a.build+"."+a.name,impl);
  const handle=ctx.link(w.handle.owner);
  const view=[
    'export type { fmt } from "@rc2ts/ffi";',
    emit("import type { @buffer } from ")+JSON.stringify(source)+";",
    emit("import type { @name } from ")+JSON.stringify(handle)+";",
    emit("export type { @name };"),
    emit("import { @build } from ")+JSON.stringify(spec)+";",
    emit("export const @ns = {"),
    emit("    @build,"),
    emit("    @write<$@life>(self: @name<$@life>, @stream: @buffer) {"),
    emit("        self.@field.@write(self, @stream);"),
    "    }","};","",
  ].join("\n");
  ctx.provide(s,a.ns,view);
  const path=local?ctx.relative(s,a.ns):"./"+basename(s.file,".rs")+"."+a.ns;
  const code=[...notes,emit("import { fmt, @ns, @name } from ")+JSON.stringify(path)+";","",
    "export const Debug = {",
    emit("    fmt<$@life>(self: @name<$@life>, @f: fmt.Formatter): fmt.Result {"),
    emit("        return @f.write_str("),
    emit("            @ns.@build((@stream) => {"),
    emit("                @ns.@write(self, @stream);"),
    "            }).expect("+JSON.stringify(w.message)+"),",
    "        );","    }","}","",
  ].join("\n");
  return {code,impl,spec,view};
}

export function ffiDisplay(tokens:Row,get:()=>RecordIndex,strict=false){
  try{
    const p=implementationItems(tokens,["impl"]);
    if(!p||p.items.length!==1)return;
    const ctx=get(),w=writer(ctx.scope,p.items[0].d.row);
    if(!w)return;
    const uses=new Set(["fmt",w.a.ns,w.a.name]);
    ensure(p.groups.flat().every(u=>!u.glob&&uses.delete(u.local))&&!uses.size,"unhandled display imports");
    return renderWriter(ctx,w,true,p.notes(Infinity)).code;
  }catch(e){
    if(strict||!(e instanceof SyntaxError))throw e;
  }
}
