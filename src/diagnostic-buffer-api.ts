import {basename} from "node:path";
import {read,inside,type Captures} from "./choice-head";
import {diagnosticBuffer} from "./diagnostic-buffer";
import {wrapperEntry} from "./ffi-slices";
import {parts} from "./fragment";
import {innerSpan} from "./positional-module";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {memberName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {includes} from "./clock-inputs";

export function diagnosticInputs(ctx:RecordIndex,a:Captures){
    const s=ctx.scope,sinks=diagnosticBuffer(ctx),di=find(s,"DiagnosticInfo"),ffi=di.owner;
    for(const type of ["Twine","DiagnosticInfo","SMDiagnostic"]){
        const b=find(s,"super::"+type);
        need(b.owner===ffi&&b.kind==="type"&&includes(ffi.source().tokens,"pub(crate) type "+type+";"),"opaque diagnostic type");
    }
    const branded=find(s,"Value");
    same(ffi,"Value",branded);
    same(ffi,"RustString",sinks.buffer);
    same(ffi,"SMDiagnostic",find(s,"SMDiagnostic"));
    need(ctx.load(branded.owner)?.includes("export type Value<"),"missing translated Value");
    const api:string[]=[];
    function op(key:string,signature:string,method:string){
        const name=a[key][0],{b,item}=wrapperEntry(s,name,"super");
        need(b.owner===ffi,"mismatched diagnostic ABI");
        read(item,"pub(crate) fn "+name+signature+";");
        api.push("    abstract "+memberName(name)+method+";");
    }
    op("optimization",`<'@l>(@d:&'@l DiagnosticInfo,@name:&RustString,@function:&mut Option<Value<'@l>>,
        @line:&mut c_uint,@column:&mut c_uint,@filename:&RustString,@message:&RustString,)`,
        "(di: DiagnosticInfo<ll>, name: RustString, fn: Mut<Value<ll>|null>, line: Mut<number>, column: Mut<number>, filename: RustString, message: RustString): void");
    op("source","(@d:&SMDiagnostic,@m:&RustString,@b:&RustString,@loc:&mut c_uint,@ranges:*mut c_uint,@n:&mut usize,)->bool",
        "(diag: SMDiagnostic<ll>, message: RustString, buffer: RustString, loc: Mut<number>, ranges: Uint32Array, num_ranges: Mut<number>): boolean");
    op("inline","<'@l>(@d:&'@l DiagnosticInfo,@cookie:&mut u64,@message:&mut Option<&'@l Twine>,)",
        "(di: DiagnosticInfo<ll>, cookie: Mut<bigint>, message: Mut<Twine|null>): void");
    op("get","<'@l>(@d:&'@l DiagnosticInfo,@cookie:&mut u64,)->&'@l SMDiagnostic",
        "(di: DiagnosticInfo<ll>, cookie: Mut<bigint>): SMDiagnostic<ll>");
    op("kind","(@d:&DiagnosticInfo)->DiagnosticKind","(di: DiagnosticInfo<ll>): DiagnosticKind");
    op("severity","(@d:&DiagnosticInfo)->DiagnosticSeverity","(di: DiagnosticInfo<ll>): DiagnosticSeverity");
    const enums:string[]=[];
    function tags(name:string){
        const b=find(s,"super::"+name);
        same(ffi,name,b);
        const p=read(decl(b).row,"#[derive(Copy,Clone)] #[repr(C)] #[allow(dead_code)] pub(crate) enum "+name+" @@tags");
        const names=parts(inside(p.tags)).map(row=>read(row,"@tag").tag[0]);
        enums.push("export enum "+name+" {\n    "+names.map(memberName).join(",\n    ")+",\n}");
        return new Set(names);
    }
    const kinds=tags("DiagnosticKind");
    tags("DiagnosticSeverity");
    const raw=ctx.provide(ffi,"diagnostic",enums.join("\n\n")+"\n");
    const span=innerSpan(ctx,true);
    function finish(){
        sinks.twine();
        const code=`import type { DiagnosticInfo } from "./${basename(s.file,".rs")}";
import { Mut, ptr } from "@rc2ts/ffi";
import type { RustString } from "${ctx.link(sinks.buffer.owner)}";
import type { Value } from "${ctx.link(branded.owner)}";
import { DiagnosticKind, DiagnosticSeverity } from "${raw}";
${sinks.imports.join("\n")}
export { Mut, type Value, DiagnosticKind, DiagnosticSeverity };
export { type c_uint, type u64, type Option, None, unwrap, expect, ok, at } from "@rc2ts/ffi";
export { InnerSpan } from "${span}";
export class Twine extends ptr.Opaque {}
export class SMDiagnostic<ll> {
    constructor(readonly llvm: llvm<ll>) {}
}
export abstract class llvm<ll> {
${sinks.methods.join("\n")}
${api.join("\n")}
}
`;
        ctx.provide(s,"api",code);
        return ctx.relative(s,"api");
    }
    return {kinds,finish,writer:sinks.writer};
}
