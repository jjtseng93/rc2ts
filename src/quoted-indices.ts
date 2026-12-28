// Project just the numeric representation and inherent conversions of
// expanded newtype_index! invocations. The outer Rust source, including
// all macro calls, is scored independently with its named re-exports.
import {indexType} from "./index-type";
import {inside,read} from "./choice-head";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function quotedIndices(ctx:RecordIndex,path:string[],calls:string[][]){
  const {scope}=ctx,m=scope.macro(path);
  need(m?.name==="newtype_index"&&m.owner.id==="rustc_index_macros","newtype origin");
  const origin=m.owner.id+"::"+m.name;
  const parts=calls.map(call=>{
    const input=inside(call);
    const expanded=scope.quoted?.(path,input);
    need(expanded,"missing newtype expansion");
    const start=expanded.indexOf("struct"),name=expanded[start+1],impl=expanded.indexOf("impl");
    need(start>0&&impl>start,"expected index struct");
    const source=expanded.slice(0,groupEnd(expanded,impl+2)).join(" ");
    // Within this crate, pub(crate) has the same access as pub.
    const restricted=expanded[start-1]===")";
    const shape=restricted?'#[debug_format=@@debug]pub(crate) struct @name{}':'#[orderable]#[debug_format=@@debug]pub struct @name{}';
    const {debug}=read(input,shape,{name:[name]});
    need(debug[0]===JSON.stringify(name+"({})"),"index format");
    const tokens=restricted?expanded.join(" ").replaceAll("pub ( crate )","pub").split(" "):expanded;
    const index=indexType(name,{origin,tokens});
    need(index&&!index.constants.size&&scope.find([name])?.owner===scope,"invalid index declaration");
    const {max}=index;
    const ts=`export type ${name} = u32 & { private_use_as_methods_instead: "${name}" };
export namespace ${name} {
    type Self = ${name};
    export const MAX_AS_U32: u32 = ${max};
    export const MAX: Self = from_u32(${max});
    export const ZERO: Self = from_u32(0) >>> 0 as Self;

    export function from_usize(value: usize): Self {
        assert(value <= (${max} as usize));
        return from_u32_unchecked(value as u32);
    }
    export function from_u32(value: u32): Self {
        assert(value <= ${max});
        return from_u32_unchecked(value);
    }
    export const from_u16 = (value: u16): Self => {
        value = u16(value) as u32;
        assert(value <= ${max});
        return from_u32_unchecked(value);
    }
    export function from_u32_unchecked(value: u32): Self {
        const private_use_as_methods_instead = u32(value);
        return private_use_as_methods_instead as Self;
    }
    export function index(self: Self): usize {
        return as_usize(self);
    }
    export function as_u32(self: Self): u32 {
        const private_use_as_methods_instead = self;
        return private_use_as_methods_instead;
    }
    export function as_usize(self: Self): usize {
        return as_u32(self) as usize;
    }
}`;
    checkSimilarity(name,source,ts);
    return {source,ts,name};
  });
  const ts='import { assert, u16, u32, usize } from "@rc2ts/compat";\n\n'+parts.map(p=>p.ts).join("\n\n")+"\n";
  checkSimilarity(origin,parts.map(p=>p.source).join("\n"),ts);
  ctx.provide(scope,path[0],ts);
  return {path:ctx.relative(scope,path[0]),names:parts.map(p=>p.name)};
}
