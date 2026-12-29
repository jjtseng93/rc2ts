// String and byte sinks share the ownership model of rustc_llvm::RustString.
// Every nested FnOnce has a distinct anonymous type, even when it captures
// the same field name. The outer and inner temporary lifetimes must overlap.
import {basename} from "node:path";
import {read,print} from "./choice-head";
import {builderBody,bufferParameter} from "./ffi-buffers";
import {wrapperEntry} from "./ffi-slices";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function diagnosticBuffer(ctx:RecordIndex){
    const s=ctx.scope,builder=find(s,"super::build_string"),owner=builder.owner;
    const buffer=find(owner,"RustString");
    const {f}=read(decl(builder).row,`pub(crate) fn build_string(@f:impl FnOnce(&RustString))->Result<String,FromUtf8Error>{
        String::from_utf8(RustString::build_byte_buffer(@f))
    }`);
    need(["FnOnce","String","Result"].every(t=>owner.prelude(t))&&
        owner.find(["FromUtf8Error"])?.external==="alloc::string::FromUtf8Error"&&
        ctx.load(buffer.owner)?.includes("export const RustString = {"),"missing string builder");
    const binder=bufferParameter(buffer.owner,buffer.name,"build_byte_buffer");
    const body=[
        'import { String, Result, FromUtf8Error, FnOnce, Vec, u8 } from "@rc2ts/ffi";',
        'import { '+binder.inner+' } from '+JSON.stringify(ctx.link(buffer.owner))+';', '',
        ...builderBody(binder,false,"class"),'',
        'export function '+builder.name+'('+f[0]+': FnOnce<'+binder.inner+'>): Result<String, FromUtf8Error> {',
        '    return String.from_utf8('+binder.outer+'.'+binder.build+'('+f[0]+'))','}','',
    ].join("\n");
    const imports:string[]=[],methods:string[]=[];
    function writer(prefix:string,stream:string){
        const fn=builder.name+"_"+imports.length;
        const spec=ctx.provide(owner,builder.name+"."+prefix+"."+stream,body);
        imports.push('import { '+builder.name+' as '+fn+' } from '+JSON.stringify(spec)+';');
        methods.push("    readonly "+fn+" = "+fn+";");
        return fn;
    }
    function twine(){
        const converter=find(s,"super::twine_to_string");
        const a=read(decl(converter).row,`pub(crate) fn twine_to_string(@tr:&Twine)->String{
            unsafe {build_string(|@s|@write(@tr,@s)).expect(@@message)}
        }`);
        const message=stringToken(a.message[0]);
        need(message!==undefined&&converter.owner===owner,"invalid diagnostic message");
        const {b,item}=wrapperEntry(s,a.write[0],"super");
        read(item,"pub(crate) fn @write(@x:&Twine,@dst:&RustString);",a);
        same(b.owner,"RustString",buffer);
        same(b.owner,"Twine",find(owner,"Twine"));
        const api="./"+basename(s.file,".rs")+".api";
        const tr='import type { Twine, llvm } from '+JSON.stringify(api)+';\n'+body+print(a,`
export function twine_to_string<ll>(this: llvm<ll>, @tr: Twine) {
    return build_string(@s => this.@write(@tr, @s)).expect(`)+JSON.stringify(message)+')\n}\n';
        const spec=ctx.provide(owner,builder.name+"."+converter.name,tr);
        imports.push('import { twine_to_string } from '+JSON.stringify(spec)+';');
        methods.push("    readonly twine_to_string = twine_to_string;",
            print(a,"    abstract @write(tr: Twine, s: RustString): void;"));
    }
    return {imports,methods,buffer,writer,twine};
}
