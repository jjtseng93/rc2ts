// A transparent handle carries a raw pointer and a phantom function type.
// Check the raw declarations, lifetimes and full conversion methods before
// exposing any name. A pointer's brand is independent of its JS address.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {renderWriter,writer,type Writer} from "./ffi-format";
import {checkedKinds} from "./ffi-raw";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {substitute} from "./visitor-walker";

function brandModel(tokens:Row){
  const p=implementationItems(tokens,["type","struct","impl","unsafe"]);
  if(!p||!p.items.length||p.items[0].kind!=="type")return;
  const uses=new Set(["std::marker::PhantomData","std::fmt","std::ptr"]);
  ensure(p.groups.flat().every(u=>!u.glob&&u.local===u.path.at(-1)&&uses.delete(u.path.join("::")))&&!uses.size,
    "opaque view imports");
  const a:Capture=Object.create(null),types=new Map<string,Capture>(),pending=new Set<string>();
  const code:Row=[],emit=(t:string)=>substitute(t,a);
  const note=(i:number)=>code.push(...p.notes(p.items[i]?.at??Infinity));
  note(0);
  const importsAt=code.length;
  code.push("");
  let checked=false,debug=false;
  for(const [i,item] of p.items.entries()){
    const {row,start}=item.d;
    note(i+1);
    if(!i){
      requireShape(row,"type @brand<'@a> = PhantomData<fn(&'@a())->&'@a()>;",a);
      code.push(emit("type @brand<$@a> = PhantomData<(a: $@a) => $@a>;"),"");
      continue;
    }
    if(item.kind==="struct"){
      ensure(["Clone,Copy","Clone,Copy,PartialEq,Eq,Hash"].some(list=>
        ["lint::pass_by_value","rustc_pass_by_value"].some(m=>
          shape(row.slice(0,start),"#[derive("+list+")] #[repr(transparent)] #["+m+"] pub(crate)"))),
        "unverified pointer layout");
      const def=row.slice(start);
      if(def.includes("NonNull")){
        const b:Capture={brand:a.brand};
        requireShape(def,`struct @name<'@life>{
          @field:ptr::NonNull<@raw>, @invariant:@brand<'@life>,
        }`,b);
        ensure(!types.has(b.name)&&!pending.has(b.raw)&&b.field!==b.invariant,"duplicate handle");
        pending.add(b.raw);
        types.set(b.name,b);
        code.push(substitute("export type @name<$@life> = Readonly<{",b),
          substitute("    @field: ptr.NonNull<@raw>,",b),
          substitute("    @invariant: @brand<$@life>,",b),"}>;","");
      }else{
        ensure(!a.tuple,"duplicate checked type");
        requireShape(def,"struct @tuple<'@life>(@ty<'@life>);",a);
        ensure(types.has(a.ty),"missing checked pointer");
        code.push(emit("export type @tuple<$@life> = readonly [@ty<$@life>];"));
      }
      continue;
    }
    if(item.kind==="unsafe"&&row[0]==="unsafe"){
      const c=new MethodSyntax(row);
      c.need("unsafe","extern",'"C"',"{");
      while(!c.accept("}")){
        const access=c.accept("pub","(","crate",")")?"export ":"";
        c.need("type");
        const raw=typeName(c.take());
        c.need(";");
        const brand=[...types.values()].find(v=>v.raw===raw);
        ensure(brand&&pending.delete(raw),"unrelated extern handle");
        code.push(access+"type "+raw+" = ptr.Raw<"+JSON.stringify(brand.name)+">;");
      }
      c.done();
      code.push("");
      continue;
    }
    const b:Capture=Object.create(null);
    if(item.kind==="unsafe"){
      const left=row.indexOf("(",row.indexOf("fn"));
      const arg=row.slice(left+1,row.indexOf(")",left));
      if(arg[1]===":"&&arg[2]!=="ptr"){
        requireShape(row,`pub(crate) unsafe fn @wrap<'@life>(
          @dependency:@scope<'@life>,@field:ptr::NonNull<@raw>,
        )->@name<'@life>{@name{@field,@invariant:PhantomData}}`,b);
        ensure(types.has(b.scope),"unknown context argument");
      }else{
        requireShape(row,`pub(crate) unsafe fn @wrap<'@life>(@field:ptr::NonNull<@raw>)->@name<'@life>{
          @name{@field,@invariant:PhantomData}
        }`,b);
      }
      const target=types.get(b.name);
      ensure(target&&target.raw===b.raw&&target.field===b.field&&target.invariant===b.invariant&&!pending.has(b.raw),"mismatched wrapper");
      const extra=b.scope?substitute("@dependency: @scope<$@life>, ",b):"";
      code.push(substitute("export function @wrap<$@life>("+extra+"@field: ptr.NonNull<@raw>"+(b.scope?",":"")+"): @name<$@life> {",b),
        substitute("    return { @field, @invariant: PhantomData };",b),"}","");
      continue;
    }
    if(shape(row,`impl<'@life> @name<'@life>{pub(crate) fn @field(self)->ptr::NonNull<@raw>{ self.@field }}`,b)){
      const target=types.get(b.name);
      ensure(target&&target.field===b.field&&target.raw===b.raw,"unknown handle accessor");
      code.push(substitute("export const @name = {",b),
        substitute("    @field<$@life>(self: @name<$@life>): ptr.NonNull<@raw> {",b),
        substitute("        return self.@field;",b),"    }","};","");
    }else if(row.includes("to_rust")){
      ensure(a.tuple&&!checked,"missing conversion type");
      requireShape(row,`impl<'@life> @tuple<'@life>{
        pub(crate) fn @from(@var:@ty<'@life>)->Option<Self>{
          if super::@kindOf(@var).@convert()==super::@kind::@selected{
            Some(Self(@var))
          }else{None}
        }
      }`,a);
      code.push(emit("export const @tuple = {"),
        emit("    @from<$@life>(@var: @ty<$@life>): Option<@tuple<$@life>> {"),
        emit("        if (super_.@kindOf(@var).@convert() === super_.@kind.@selected) {"),
        emit("            return Some([@var]);"),"        } else {","            return None;","        }","    },");
      checked=true;
    }else{
      ensure(checked&&!debug,"unknown handle implementation");
      requireShape(row,`impl fmt::Debug for @tuple<'_>{
        fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{
          fmt::Debug::fmt(&self.0,@f)
        }
      }`,a);
      code.push(emit("    fmt<$@life>(self: @tuple<$@life>, @f: fmt.Formatter): fmt.Result {"),
        emit("        return fmt.Debug.fmt(self[0], @f);"),"    }","};","");
      debug=true;
    }
  }
  ensure(!pending.size&&debug,"missing raw type or delegated formatter");
  return {a,types,code,importsAt};
}

function views(ctx:RecordIndex,types:Map<string,Capture>){
  const s=ctx.scope,writers=new Map<string,Writer>();
  let root=s;
  while(root.parent?.())root=root.parent!()!;
  for(const module of root.children()){
    if(!module.local||module.inlineParent())continue;
    for(const d of module.source().implementations){
      if(!d.row.includes("Debug")||!d.row.includes("write_str"))continue;
      const w=writer(module,d.row);
      if(!w||w.handle.owner!==s)continue;
      ensure(types.get(w.a.name)?.field===w.a.field&&!writers.has(w.a.name),"conflicting formatter");
      writers.set(w.a.name,w);
    }
  }
  return writers;
}

export function opaqueBrands(tokens:Row,get:()=>RecordIndex,strict=false){
  try{
    const model=brandModel(tokens);
    if(!model)return;
    const {a,types,code,importsAt}=model;
    const ctx=get(),s=ctx.scope;
    ensure(s.find(["fmt","Debug"])?.external==="core::fmt::Debug"&&s.find(["ptr"])?.external==="core::ptr"&&
      s.find(["PhantomData"])?.external==="core::marker::PhantomData"&&s.prelude("Option")&&s.prelude("Some")&&s.prelude("None"),
      "invalid phantom or option types");
    const r=checkedKinds(ctx,a);
    const writers=views(ctx,types),w=writers.get(a.ty);
    ensure(w,"missing inner Debug implementation");
    const view=renderWriter(ctx,w,false),debug=ctx.provide(w.s,"Debug",view.code);
    const emit=(t:string)=>substitute(t,a);
    const handle=types.get(a.ty)!;
    const inputs:Row=[];
    for(const [k,b] of writers){
      ensure(b.rust.owner===w.rust.owner&&b.a.buffer===w.a.buffer,"different opaque buffer");
      inputs.push(`    ${k}: {`,
        ...k===a.ty?[emit("        @kindOf<L>(ty: @ty<L>): u32;")]:[],
        `        ${b.a.write}<L>(self: ${k}<L>, s: ${w.a.buffer}): void;`,"    };");
    }
    const imports=[
      'import { fmt as format, TryFrom, u32, Ok, Err } from "@rc2ts/ffi";',
      'export { PhantomData, type Option, Some, None } from "@rc2ts/ffi";',
      'import type { '+w.a.buffer+' } from '+JSON.stringify(ctx.link(w.rust.owner))+';',
      'import type { '+[...writers.keys()].join(", ")+' } from '+JSON.stringify(ctx.relative(s))+';',
      'import { Debug as Inner } from '+JSON.stringify(debug)+';',
      emit("import { @rawEnum, @kind } from ")+JSON.stringify(r.spec)+";","",
      "interface Inputs {",...inputs,"}","",
      "export namespace ptr {",
      "    export class Handle<K extends string> {",
      "        constructor(readonly kind: K, readonly address: object) {",
      "            if (address == null) throw Error(\"null foreign handle\");",
      "        }",
      "    }",
      "    export type Raw<K extends string> = Handle<K> & (K extends keyof Inputs ? Inputs[K] : {});",
      "    export type NonNull<T extends object> = T;",
      "}","",
      "export namespace fmt {",
      "    export type Formatter = format.Formatter;",
      "    export type Result = format.Result;",
      "    export const Debug = Inner;",
      "}","",
      ...r.conversion,"",
      "export const super_ = {",
      emit("    @kind,"),
      emit("    @kindOf<L>(ty: @ty<L>) {"),
      emit("        return new @rawEnum(ty."+handle.field+".@kindOf(ty), checked);"),
      "    }","};","",
    ];
    ctx.provide(s,"imports",imports.join("\n"));
    code.splice(importsAt,0,'import { PhantomData, fmt, ptr, Option, Some, None, super_ } from '+JSON.stringify(ctx.relative(s,"imports"))+';');
    return code.join("\n");
  }catch(e){
    if(strict||!(e instanceof SyntaxError))throw e;
  }
}
