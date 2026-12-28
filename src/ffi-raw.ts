// Validate both sides of the conversion from an ABI integer. A repr(C)
// discriminant can have numeric holes and is not a contiguous JS enum.
import {ensure} from "./body-inputs";
import {parts} from "./item-syntax";
import {find,same} from "./query-contract";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {decl} from "./receiver-types";
import type {RecordScope,RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {substitute} from "./visitor-walker";

function checkedDerive(s:RecordScope,name:string){
  const b=find(s,name),body=b.owner.source().macros.get(b.name);
  ensure(b.kind==="macro"&&body,"missing integer derive");
  requireShape(body,`macro_rules! @derive{
    derive()(
      $(#[$@meta:meta])* $@vis:vis enum $@ty:ident{
        $($(#[$@annotations:meta])* $@variant:ident $(=$@disc:expr)?),* $(,)?
      }
    )=>{
      impl ::core::convert::TryFrom<u32> for $@ty{
        type Error=u32;
        #[allow(deprecated)]
        fn try_from(@value:u32)->::core::result::Result<$@ty,Self::Error>{
          $(if @value==const{$@ty::$@variant as u32}{return Ok($@ty::$@variant)})*
          Err(@value)
        }
      }
    }
  }`,{derive:b.name});
}

export function checkedKinds(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,ffi=s.parent?.();
  ensure(ffi,"missing foreign owner");
  const call=find(s,"super::"+a.kindOf),k=find(s,"super::"+a.kind);
  ensure(call.foreignItem&&call.owner===ffi&&k.owner===ffi&&call.name===a.kindOf&&k.name===a.kind,"ABI or kind changed");
  const {item,header}=call.foreignItem;
  requireShape(header,'unsafe extern "C"',a);
  requireShape(item,"pub(crate) safe fn @kindOf<'@lf>(@input:@ty<'@lf>)->@rawEnum<@kind>;",a);
  same(ffi,a.ty,find(s,a.ty));
  const entry=decl(k).row;
  requireShape(entry.slice(0,entry.indexOf("{")+1),
    "#[derive(Copy,Clone,PartialEq,Debug,@derive)] #[repr(C)] pub(crate) enum @kind {",a);
  checkedDerive(ffi,a.derive);
  const variants=new Map<string,number>(),seen=new Set<number>();
  for(const row of parts(entry.slice(entry.indexOf("{")+1,-1))){
    const name=typeName(row[0]),n=Number(row[2]);
    ensure(row.length===3&&row[1]==="="&&/^(0|[1-9]\d*)$/.test(row[2])&&n<=0xffffffff&&
      !variants.has(name)&&!seen.has(n),"unknown ABI variant");
    variants.set(name,n);
    seen.add(n);
  }
  ensure(variants.has(a.selected),"missing tested variant");
  const def=decl(find(ffi,a.rawEnum)).row;
  requireShape(def,`#[repr(transparent)] pub(crate) struct @rawEnum<@T>{
    @value:u32,@marker:PhantomData<fn()->@T>,
  }`,a);
  const method=ffi.source().implementations.find(d=>shape(d.row.slice(0,d.row.indexOf("{")),
    "impl<@T:TryFrom<u32>> @rawEnum<@T>",{T:a.T,rawEnum:a.rawEnum}));
  ensure(method,"missing checked conversion");
  const errors:string[]=[];
  const row=method.row.map(t=>{
    const msg=stringToken(t);
    if(msg===undefined)return t;
    errors.push(msg);
    return "failure";
  });
  requireShape(row,`impl<@T:TryFrom<u32>> @rawEnum<@T>{
    #[track_caller] pub(crate) fn @convert(self)->@T where @T::Error:Debug,{
      @T::try_from(self.@value).expect(failure)
    }
  }`,a);
  ensure(errors.length===1&&ffi.find(["Debug"])?.external==="core::fmt::Debug"&&
    ffi.find(["PhantomData"])?.external==="core::marker::PhantomData"&&ffi.prelude("TryFrom"),"unverified enum dependencies");
  const emit=(t:string)=>substitute(t,a);
  const ts=[
    'import { u32, PhantomData, TryFrom } from "@rc2ts/ffi";',"",
    emit("export class @rawEnum<@T> {"),
    emit("    declare @marker: PhantomData<() => @T>;"),
    emit("    constructor(readonly @value: u32, private @T: TryFrom<u32, @T>) {}"),"",
    emit("    @convert(): @T {"),
    emit("        return this.@T.try_from(this.@value).expect(")+JSON.stringify(errors[0])+");",
    "    }","}","",emit("export enum @kind {"),
    ...[...variants].map(([v,n])=>"    "+v+" = "+n+","),"}","",
  ].join("\n");
  const spec=ctx.provide(ffi,a.kind+".raw",ts);
  const conversion=[
    emit("const checked: TryFrom<u32, @kind> = {"),
    "    try_from(value) {",
    ...[...variants.keys()].map(v=>emit(`        if (value === @kind.${v}) return Ok(@kind.${v});`)),
    "        return Err(value);","    }","};",
  ];
  return {ts,source:[...def,...method.row,...entry],spec,conversion};
}
