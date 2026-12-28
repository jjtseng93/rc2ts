// Derive an injectable ABI from the visible extern declarations. The
// provider owns native symbol resolution. Its opaque handles cannot be
// exchanged between unrelated APIs just because both are C pointers.
import {ensure} from "./body-inputs";
import {binding} from "./flow-bindings";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import type {Owned} from "./owned-foreign";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {typeName} from "./record-fields";

function external(s:RecordScope,owner:RecordScope,ns:string,name:string,params:string[],ret:string){
  const fn=find(s,ns+"::"+name);
  ensure(fn.owner===owner&&fn.kind==="fn"&&fn.name===name&&fn.foreignItem,"unrelated foreign callee "+name);
  const {header,item}=fn.foreignItem,meta=attributes(header);
  ensure(shape(header.slice(meta.end),'unsafe extern "C"')&&(!meta.attrs.length||
    meta.attrs.length===1&&meta.attrs[0].join("")==='link(name="llvm-wrapper",kind="static")'),"unknown ABI");
  const c=new MethodSyntax(item);
  c.need("pub","(","crate",")","fn",name);
  const args=parts(c.group("("));
  ensure(shape(c.rest(),(ret?"->"+ret:"")+";")&&args.length===params.length&&
    args.every((row,i)=>shape(row,"@param:"+params[i])),"foreign signature mismatch "+name);
}

function repr(s:RecordScope,owner:RecordScope,ns:string,name:string){
  const b=find(s,ns+"::"+name);
  ensure(b.name===name&&b.owner===owner&&b.kind==="enum","expected external enum");
  const d=decl(b);
  ensure(d.attrs.some(a=>a.join("")==="repr(C)")&&shape(d.row.slice(d.start,d.start+3),"enum @name{",{name}),"invalid C enum");
  const values=parts(d.row.slice(d.start+3,-1)).map((v,i)=>{
    ensure(shape(v,"@variant")||shape(v,"@variant="+i),"unsupported native enum discriminant");
    return "        "+typeName(v[0])+": "+i+",";
  });
  return ["    export const "+name+" = {",...values,"    } as const;",
    "    export type "+name+" = typeof "+name+"[keyof typeof "+name+"];"];
}

export function ownedBindings(ctx:RecordIndex,{a,args,values,literals}:Owned){
  const s=ctx.scope,target=find(s,a.ns+"::"+a.target),ffi=target.owner;
  ensure(target.kind==="type"&&target.name===a.target&&s.prelude("Drop")&&s.prelude("Result"),
    "unexpected native ownership or result");
  signature(ffi,"type "+a.target+";");
  ensure(s.find(["CStr"])?.external==="core::ffi::c_str::CStr"&&
    s.find(["NonNull"])?.external==="core::ptr::non_null::NonNull","missing standard pointer types");
  const small=binding(s,"SmallCStr","struct"),error=binding(s,a.error,"enum");
  same(error.owner,"SmallCStr",small);
  ensure(ctx.load(small.owner)?.includes("static from(s: ffi.CStr)"),"missing translated C string conversion");
  const d=decl(error),variants=parts(d.row.slice(d.row.indexOf("{")+1,-1));
  const ordinal=variants.findIndex(v=>v[attributes(v).end]===a.failure);
  ensure(ordinal>=0&&variants.every(v=>!v.slice(attributes(v).end).includes("=")),"unsupported error discriminants");
  const e=variants[ordinal];
  ensure(shape(e.slice(attributes(e).end),"@failure{@key:SmallCStr}",{failure:a.failure,key:a.key}),
    "invalid native error payload");
  external(s,ffi,a.ns,a.create,values.map(p=>p.ffi),"*mut "+a.target);
  external(s,ffi,a.ns,a.dispose,["ptr::NonNull<"+a.target+">"],"");
  const more:string[]=[];
  if(literals){
    external(s,ffi,a.ns,a.check,["&"+a.target,"*const c_uchar","usize"],"bool");
    const feature=find(s,a.util+"::"+a.feature);
    ensure(feature.kind==="struct"&&feature.name===a.feature&&feature.owner.prelude("IntoIterator")&&s.prelude("String"),"missing feature input");
    signature(feature.owner,"impl<'a> IntoIterator for "+a.feature+"<'a>{ type Item=&'a str;type IntoIter=impl Iterator<Item=&'a str>;fn into_iter(self)->Self::IntoIter");
    more.push(`export namespace ${a.util} {
    export interface ${a.feature}<L> { into_iter(): import("@rc2ts/c").Strings }
}`);
  }
  const enums=[...new Set(args.filter(t=>t.type.includes(".")).map(t=>t.ffi))];
  const params=values.map((p,i)=>"        arg"+i+": "+(p.ffi==="*const c_char"?"Uint8Array":
    p.ffi==="bool"?"boolean":p.ffi==="u64"?"bigint":p.type)+",");
  const smallPath=ctx.link(small.owner);
  // Specialize the two Option callbacks per foreign handle. With a shared
  // map or success record, Native AOT merges distinct Symbol.dispose targets.
  const ts=[
    'export { type CStr, type bool, type u64, type Result } from "@rc2ts/c";',
    'import { Pointer, type Result } from "@rc2ts/c";',
    'export type NonNull<T extends {}> = Pointer<T>;',
    "class Present<T> { readonly ok = true; constructor(readonly value: T) {} }",
    'export const NonNull = {',
    '    new(ptr: '+a.ns+'.'+a.target+' | null) {',
    '        return { map<T extends {}>(fn: (value: Pointer<'+a.ns+'.'+a.target+'>) => T) {',
    '            const value = ptr === null ? null : fn(new Pointer(ptr));',
    '            return { ok_or_else<E>(error: () => E): Result<T, E> {',
    '                return value === null ? {ok: false, error: error()} : new Present(value);',
    '            } };',
    '        } };',
    '    }',
    '};',
    'import { SmallCStr } from '+JSON.stringify(smallPath)+';',
    'export { SmallCStr };',
    'import { fields, type Variant } from "@rc2ts/compat";',
    'export const '+a.error+' = {',
    '    '+a.failure+': fields('+ordinal+')<{ '+a.key+': SmallCStr }>,',
    '} as const;',
    'export type '+a.error+'<L> = Variant<typeof '+a.error+'>;',
    'declare const handle: unique symbol;',
    'export namespace '+a.ns+' {',
    '    export interface '+a.target+' { readonly [handle]: '+JSON.stringify(ffi.id+"::"+a.target)+' }',
    ...enums.flatMap(n=>repr(s,ffi,a.ns,n)),'}',
    'export interface '+a.ns+' {',
    '    '+a.create+'(',...params,'    ): '+a.ns+'.'+a.target+' | null;',
    ...literals?['    '+a.check+'(info: '+a.ns+'.'+a.target+', bytes: Uint8Array, len: number): boolean;']:[],
    '    '+a.dispose+'(value: '+a.ns+'.'+a.target+'): void;',
    '}',...more,"",
  ].join("\n");
  ctx.provide(s,"ffi",ts);
  return ctx.relative(s,"ffi");
}
