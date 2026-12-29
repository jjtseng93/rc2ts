import {basename} from "node:path";
import {print,read,bind} from "./choice-head";
import {includes} from "./clock-inputs";
import {signature} from "./lint-handler";
import {find,same,inputMethod} from "./query-contract";
import {decl,members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";

// Only the public input contract is borrowed for the external recorder.
// Its interval constructor and thread-ID computation belong to rustc.
function interval(ctx:RecordIndex,owner:RecordScope){
    const structure=find(owner,"TimingGuard");
    read(decl(structure).row,"#[must_use] pub struct TimingGuard<'@l>(Option<measureme::TimingGuard<'@l>>);");
    need(owner.prelude("Some")&&owner.prelude("Option")&&owner.primitive("u32"),"invalid timing guard prelude");
    const impl=owner.source().implementations.find(d=>bind(d.row.slice(0,d.row.indexOf("{")),"impl<'@l> TimingGuard<'@l>"));
    need(impl,"missing timing guard");
    const start=[...members(impl.row,impl.row.indexOf("{"))].find(d=>d.row[d.start+1]==="start");
    need(start,"interval constructor");
    const a=read(start.row,`#[inline] pub fn start(@profiler:&'a SelfProfiler,@kind:StringId,@id:EventId,)->TimingGuard<'a>{
        let @thread_id=@current();
        let @raw=&@profiler.profiler;
        let @guard=@raw.start_recording_interval_event(@kind,@id,@thread_id);
        TimingGuard(Some(@guard))
    }`);
    read(decl(find(owner,a.current[0])).row,`fn @current()->u32{
        std::thread::current().id().as_u64().get() as u32
    }`,a);
    const file=basename(owner.file,".rs");
    return ctx.provide(owner,"interval",print(a,`import { EventId, StringId, SelfProfiler, measureme, std, u32 } from "./${file}.intervals";

export class TimingGuard {
    constructor(readonly guard: measureme.TimingGuard) {}
    [Symbol.dispose]() { this.guard[Symbol.dispose](); }
    static start(@profiler: SelfProfiler, @kind: StringId, @id: EventId): TimingGuard {
        const @thread_id = @current();
        const @raw = @profiler.profiler;
        const @guard = @raw.start_recording_interval_event(@kind, @id, @thread_id);
        return new TimingGuard(@guard);
    }
}

function @current(): u32 {
    return Number(std.thread.current().id().as_u64().get()) >>> 0;
}
`));
}

export function intervalInputs(ctx:RecordIndex){
    const s=ctx.scope,prof=find(s,"SelfProfiler"),owner=prof.owner;
    same(owner,"TimingGuard",find(s,"TimingGuard"));
    for(const [name,path] of Object.entries({Arc:"alloc::rcs::arc::Arc",CStr:"core::ffi::c_str::CStr",
        c_char:"std::os::raw::c_char",c_void:"core::ffi::c_void"})){
        need(s.find([name])?.external===path,"unexpected profiler input "+name);
    }
    const packageOf=(name:string,crate:string)=>{
        const b=s.find(name.split("::"));
        need(b&&b.owner.registry?.startsWith(crate+"-")&&b.name===name.split("::").at(-1),"unverified dependency "+name);
        const row=b.owner.packageTokens?.();
        need(row,"missing dependency source "+name);
        return {row,b};
    };
    const table=packageOf("StringComponent","measureme");
    const id=packageOf("EventId","measureme");
    const strings=packageOf("StringId","measureme");
    const sep=packageOf("SEPARATOR_BYTE","measureme");
    const raw=packageOf("measureme::Profiler","measureme");
    const demangle=packageOf("rustc_demangle::demangle","rustc-demangle");
    same(owner,"EventId",id.b);
    same(owner,"StringId",strings.b);
    same(owner,"Profiler",raw.b);
    same(owner,"measureme::TimingGuard",packageOf("measureme::TimingGuard","measureme").b);
    need(table.b.owner===strings.b.owner&&sep.b.owner===id.b.owner&&
        includes(table.row,"pub enum StringComponent<'s>{Value(&'s str),Ref(StringId),}")&&
        includes(strings.row,"pub struct StringId(u64);")&&includes(id.row,"pub struct EventId(StringId);")&&
        includes(id.row,"pub fn from_label(label:StringId)->Self{EventId(label)}")&&
        includes(raw.row,`pub fn start_recording_interval_event<'a>(&'a self,event_kind:StringId,
            event_id:EventId,thread_id:u32,)->TimingGuard<'a>{`)&&
        includes(raw.row,"impl<'a> Drop for TimingGuard<'a>")&&
        includes(demangle.row,"pub fn demangle(mut s:&str)->Demangle{")&&
        includes(demangle.row,"impl<'a> fmt::Display for Demangle<'a>"),"unverified event or symbol API");
    const i=sep.row.indexOf(sep.b.name);
    need(i>=2,"missing event separator");
    const literal=read(sep.row.slice(i-2,i+7),"pub const SEPARATOR_BYTE:&str=@@value;");
    const separator=stringToken(literal.value[0]);
    need(separator!==undefined,"event separator is not a string");
    signature(owner,"pub struct SelfProfiler { profiler: Profiler,");
    inputMethod(ctx,owner,"impl SelfProfiler","fn alloc_string<STR:SerializableString+?Sized>(&self,@s:&STR)->StringId");
    inputMethod(ctx,owner,"impl SelfProfiler","fn get_or_alloc_cached_string<A>(&self,@s:A)->StringId where A:Borrow<str>+Into<String>,");
    const types=ctx.provide(owner,"intervals",`export { std } from "@rc2ts/thread";
export type { u32 } from "@rc2ts/ffi";
export type StringId = bigint;
export const SEPARATOR_BYTE = ${JSON.stringify(separator)};
export class EventId {
    private constructor(readonly label: StringId) {}
    static from_label(label: StringId) { return new EventId(label); }
}
export type StringComponent = {Ref: StringId} | {Value: string};
export const StringComponent = {
    Ref(Ref: StringId): StringComponent { return {Ref}; },
    Value(Value: string): StringComponent { return {Value}; },
};
export namespace measureme {
    export interface TimingGuard extends Disposable {}
    export interface Profiler {
        start_recording_interval_event(event_kind: StringId, event_id: EventId, thread_id: number): TimingGuard;
    }
}
export interface SelfProfiler {
    readonly profiler: measureme.Profiler;
    alloc_string(s: string | readonly StringComponent[]): StringId;
    get_or_alloc_cached_string(s: string): StringId;
}
`);
    const spec=interval(ctx,owner);
    ctx.provide(s,"api",`export { CStr, type CStrPtr, DropVec as Vec, trim_matches } from "@rc2ts/ffi";
export type { Arc } from "@rc2ts/sync";
export { TimingGuard } from "${spec}";
export { type SelfProfiler, type StringId, StringComponent, EventId, SEPARATOR_BYTE } from "${types}";
export type str = string;
export type c_void<T> = T;
export interface Lib { demangle(s: string): { to_string(): string }; }
`);
    return ctx.relative(s,"api");
}
