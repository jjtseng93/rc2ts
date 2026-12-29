// Resolve borrowed pointer/length pairs against declarations in the original
// extern block. The caller supplies the C entry points, never the Rust logic.
import {builderBody,bufferParameter} from "./ffi-buffers";
import {find,same} from "./query-contract";
import {read} from "./choice-head";
import {parts} from "./fragment";
import {need} from "./traversal-model";
import {decl} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {readDirective,type Directives} from "./use";
import {memberName} from "./record-fields";

export function wrapperEntry(s:RecordScope,name:string,namespace="llvm"){
    const b=find(s,namespace+"::"+name);
    need(b.foreignItem&&b.name===name&&b.kind==="fn","unknown C entry point "+name);
    const {header,item}=b.foreignItem;
    read(header,'#[link(name="llvm-wrapper",kind="static")] unsafe extern "C"');
    return {b,item};
}

export function sliceInputs(ctx:RecordIndex){
    const s=ctx.scope,builder=find(s,"llvm::build_byte_buffer");
    const buffer=find(builder.owner,"RustString");
    const {f}=read(decl(builder).row,`pub(crate) fn build_byte_buffer(@f: impl FnOnce(&RustString)) -> Vec<u8> {
        RustString::build_byte_buffer(@f)
    }`);
    need(builder.owner.prelude("Vec")&&builder.owner.prelude("FnOnce")&&builder.owner.primitive("u8")&&
        ctx.load(buffer.owner)?.includes("build_byte_buffer("),"unresolved byte buffer");
    const mod=find(s,"llvm::Module"),value=find(s,"llvm::Value");
    const brands=ctx.load(mod.owner);
    need(mod.owner===value.owner&&brands?.includes("export type Module<")&&brands.includes("export type Value<"),"missing lifetime brands");
    const records=new Map<string,ReturnType<typeof find>>();
    function record(type:string){
        const b=find(s,"ffi::"+type);
        need(b.kind==="struct"&&b.name===type&&ctx.load(b.owner)?.includes("export class "+type+" "),"missing C record "+type);
        records.set(type,b);
    }
    // A Rust closure has its own anonymous type. Generate the two generic
    // functions once per actual closure, using the same checked FnOnce model
    // as the Debug writers. All instances still own the same RefCell ABI.
    const binder=bufferParameter(buffer.owner,buffer.name,builder.name);
    const calls=new Map<string,string>();
    function instantiate(caller:string){
        const alias=builder.name+"_"+calls.size;
        const code=[
            'import { '+binder.inner+' } from '+JSON.stringify(ctx.link(buffer.owner))+';',
            'import { FnOnce, Vec, u8 } from "@rc2ts/ffi";', '',
            ...builderBody(binder,false,"class"),'',
            'export function '+builder.name+'('+f[0]+': FnOnce<'+binder.inner+'>): Vec<u8> {',
            '    return '+binder.outer+'.'+binder.build+'('+f[0]+')','}','',
        ].join("\n");
        const spec=ctx.provide(builder.owner,builder.name+"."+caller,code);
        calls.set(alias,'import { '+builder.name+' as '+alias+' } from '+JSON.stringify(spec)+';');
        return alias;
    }
    const methods=new Map<string,string>();
    function method(name:string,safe:boolean,args:string[],result="",branded=false){
        const {b,item}=wrapperEntry(s,name);
        const a=read(item,`pub(crate) ${safe?"safe ":""}fn ${name}${branded?"<'@ll>":""} @@params ${result?"->"+result:""};`);
        const params=parts(a.params.slice(1,-1));
        need(params.length===args.length,"invalid external arity");
        const types=params.map((param,i)=>{
            const type=args[i],table=type.startsWith("*table ");
            const p=read(param,table?"@id: *const @@@path":"@id:"+type,a);
            const label=memberName(p.id[0])+": ";
            if(type==="&RustString"){
                same(b.owner,"RustString",buffer);
                return label+"RustString";
            }
            if(type==="Module<'@ll>"||type==="Value<'@ll>"){
                const handle=type.startsWith("Module")?mod:value;
                same(b.owner,handle.name,handle);
                return label+"branded."+handle.name+"<$ll>";
            }
            if(table){
                const key=type.slice(7);
                same(b.owner,p.path.join(""),records.get(key)!);
                return label+"readonly ffi."+key+"[]";
            }
            const abi=type.split(" ").at(-1)!;
            const imports:Directives={uses:[],modules:[]};
            for(const row of b.owner.source().uses)if(row[0]==="use"&&row[1]==="libc")readDirective(row,0,imports);
            need(imports.uses.some(u=>!u.glob&&u.local===abi&&u.path.join("::")==="libc::"+abi),"unknown C scalar "+abi);
            if(abi==="c_uchar")return label+(type==="*const c_uchar"?"Uint8Array":"readonly Uint8Array[]");
            return label+(type==="size_t"?"number":"readonly number[]");
        });
        const ret=result==="u64"?"bigint":result==="u32"?"number":result?"branded.Value<$ll>":"void";
        const signature="    abstract "+memberName(name)+(branded?"<$ll>":"")+"("+types.join(", ")+"): "+ret+";";
        need(!methods.has(name)||methods.get(name)===signature,"inconsistent C signature");
        methods.set(name,signature);
    }
    function finish(){
        const owner=records.values().next().value?.owner;
        need(owner&&[...records.values()].every(b=>b.owner===owner),"inconsistent C record module");
        const ffi=ctx.link(owner);
        const source=[
            ...calls.values(),
            'import type { RustString } from '+JSON.stringify(ctx.link(buffer.owner))+';',
            'import type * as branded from '+JSON.stringify(ctx.link(mod.owner))+';',
            'import type * as ffi from '+JSON.stringify(ffi)+';',
            'export namespace llvm {',
            '    export type Module<T> = branded.Module<T>; export type Value<T> = branded.Value<T>;',
            '}',
            'export abstract class llvm {',
            ...[...calls.keys()].map(alias=>'    readonly '+alias+' = '+alias+';'),
            ...methods.values(),'}','',
        ].join("\n");
        return {ffi,api:ctx.provide(s,"llvm",source)};
    }
    return {method,record,finish,instantiate};
}
