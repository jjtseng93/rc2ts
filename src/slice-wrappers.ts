import {bind,inside,print,read} from "./choice-head";
import {parts} from "./fragment";
import {stringToken} from "./record-code";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";
import {sliceInputs} from "./ffi-slices";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";

// Borrowed C tables carry one length per pointer, not byte counts for
// records. Keep the declaration order through destructuring and dispatch.
export function sliceWrappers(tokens:Row,get:()=>RecordIndex){
    if(!["CString","build_byte_buffer","unzip","as_ptr","is_empty"].every(t=>tokens.includes(t)))return;
    const {row,d,notes}=visitorSource(tokens,row=>({row,a:{}}));
    const ctx=get(),s=ctx.scope;
    need(d.uses.length===3&&d.uses.every(u=>!u.vis&&!u.glob&&u.local===u.path.at(-1))&&
        s.find(["CString"])?.external==="alloc::ffi::c_str::CString"&&
        ["AsRef","Vec"].every(t=>s.prelude(t))&&["u32","u8","u64","bool","str"].every(t=>s.primitive(t)),"slice prelude");
    const {method,record,finish,instantiate}=sliceInputs(ctx);
    const out:string[]=[],fields:string[]=[],types:string[]=[];
    const doc=notes(0,"use");
    let table="",names="",hasImpl=false;
    for(let i=0,end=0;i<row.length;i=end){
        end=itemEnd(row,i);
        need(end>i,"invalid wrapper item");
        const t=row.slice(i,end);
        if(t[0]==="#"){
            const a=read(t,"#[derive(Debug,Default)] pub(crate) struct @type @@body");
            need(!table,"duplicate table");
            table=a.type[0];
            out.push(notes(0,"struct",table)+"export class "+table+" {");
            for(const field of parts(inside(a.body))){
                const p=read(field,"pub(crate) @field: Vec<ffi::@record>");
                fields.push(p.field[0]);
                types.push(p.record[0]);
                record(p.record[0]);
                out.push(print(p,"    @field: ffi.@record[] = [];"));
            }
            need(fields.length&&new Set(fields).size===fields.length,"invalid tables");
            names=fields.join(", ");
            out.push("    static default() { return new "+table+"(); }");
            continue;
        }
        if(t[0]==="impl"){
            need(table&&!hasImpl,"unexpected table impl");
            const checks=fields.map(f=>f+".is_empty()").join(" && ");
            const a=read(t,`impl ${table} {pub(crate) fn @f(&self)->bool {
                let Self { ${names} } = self;
                ${checks}
            }}`);
            hasImpl=true;
            out.push(notes(4,"fn",a.f[0])+print(a,"    @f(): boolean {"),
                "        const { "+names+" } = this;",
                "        return "+fields.map(f=>"!"+f+".length").join(" && ")+";","    }","}","");
            continue;
        }
        need(!table||hasImpl,"missing table methods");
        const head="pub(crate) fn @f";
        const open=t.indexOf("{");
        const name=t[t.indexOf("fn")+1];
        const doc=notes(0,"fn",name);
        const input="llvm: llvm";
        const branded="<'@l>(@m: llvm::Module<'@l>)";
        const handle=t[6]==="<"&&t.includes("CString");
        const str=bind(t,head+(handle?branded:"()")+` -> CString {
            CString::new(llvm::build_byte_buffer(|@s| {
                llvm::@write(${handle?"@m,":""}@s);
            })).expect(@@msg)
        }`);
        if(str){
            const message=stringToken(str.msg[0]);
            need(message!==undefined,"invalid CString diagnostic");
            method(str.write[0],true,handle?["Module<'@ll>","&RustString"]:["&RustString"],"",handle);
            out.push(doc+print(str,"export function @f"+(handle?"<$@l>("+input+", @m: llvm.Module<$@l>":"("+input)+"): CString {"),
                print(str,"    return CString.new(llvm."+instantiate(name)+"(@s => {"),
                print(str,"        llvm.@write("+(handle?"@m, ":"")+"@s);"),
                "    })).expect("+JSON.stringify(message)+");","}","");
            continue;
        }
        const value=bind(t,head+`<'@l>(@v:llvm::Value<'@l>,@n:&str,)->llvm::Value<'@l>{
            unsafe {llvm::@call(@v,@n.as_ptr(),@n.len(),)}
        }`);
        if(value){
            method(value.call[0],false,["Value<'@ll>","*const c_uchar","size_t"],"Value<'@ll>",true);
            out.push(doc+print(value,"export function @f<$@l>("+input+", @v: llvm.Value<$@l>, @n: string): llvm.Value<$@l> {"),
                print(value,"    const bytes = AsRef.as_ref(@n);"),
                print(value,"    return llvm.@call(@v, bytes, bytes.length);"),"}","");
            continue;
        }
        const strings=bind(t,head+`(@list:&[impl AsRef<str>])->Vec<u8>{
            let (@ptrs,@lens)=@list.iter().map(AsRef::as_ref)
                .map(|@s:&str|(@s.as_ptr(),@s.len())).unzip::<_,_,Vec<_>,Vec<_>>();
            llvm::build_byte_buffer(|@buf| unsafe {
                llvm::@call(@ptrs.as_ptr(),@ptrs.len(),@lens.as_ptr(),@lens.len(),@buf,);
            })
        }`);
        if(strings){
            method(strings.call[0],false,["*const *const c_uchar","size_t","*const size_t","size_t","&RustString"]);
            out.push(doc+print(strings,"export function @f("+input+", @list: readonly AsRef<string>[]): Vec<u8> {"),
                print(strings,"    const @ptrs: Uint8Array[] = [], @lens: number[] = [];"),
                print(strings,"    for (const entry of @list) {"),
                print(strings,"        const @s = AsRef.as_ref(entry);"),
                print(strings,"        @ptrs.push(@s); @lens.push(@s.length);"),"    }",
                print(strings,"    return llvm."+instantiate(name)+"(@buf => {"),
                print(strings,"        llvm.@call(@ptrs, @ptrs.length, @lens, @lens.length, @buf);"),"    });","}","");
            continue;
        }
        if(t.slice(0,open).includes(table)){
            const args=["@ids","@expr",...fields].map(f=>f+".as_ptr(), "+f+".len(),").join(" ");
            const a=read(t,head+`(@ids:&[u32],@expr:&[ffi::@type],@r:&${table},)->Vec<u8>{
                let ${table} { ${names} } = @r;
                llvm::build_byte_buffer(|@buf| unsafe {llvm::@call(${args} @buf,)})
            }`);
            record(a.type[0]);
            method(a.call[0],false,["*const c_uint","size_t",...[a.type[0],...types].flatMap(x=>["*table "+x,"size_t"]),"&RustString"]);
            out.push(doc+print(a,"export function @f("+input+", @ids: readonly u32[], @expr: readonly ffi.@type[], @r: "+table+"): Vec<u8> {"),
                print(a,"    const { "+names+" } = @r;"),
                notes(4,"llvm","::","build_byte_buffer")+print(a,"    return llvm."+instantiate(name)+"(@buf => {"),
                print(a,"        llvm.@call("),
                ...[a.ids[0],a.expr[0],...fields].map(f=>"            "+f+", "+f+".length,"),
                print(a,"            @buf,"),"        );","    });","}","");
            continue;
        }
        const bytes=bind(t,head+"(@b:&[u8])->u64 { unsafe {llvm::@call(@b.as_ptr(),@b.len())} }");
        if(bytes){
            method(bytes.call[0],false,["*const c_uchar","size_t"],"u64");
            out.push(doc+print(bytes,"export function @f("+input+", @b: Vec<u8>): bigint {"),
                print(bytes,"    return llvm.@call(@b, @b.length);"),"}","");
            continue;
        }
        const a=read(t,head+"()->u32 {llvm::@call()}");
        method(a.call[0],true,[],"u32");
        out.push(doc+print(a,"export function @f("+input+"): u32 {"),print(a,"    return llvm.@call();"),"}","");
    }
    need(hasImpl,"incomplete slice wrapper");
    const {ffi,api}=finish();
    return doc+'import { CString, AsRef, u32, u8, Vec } from "@rc2ts/ffi";\n'+
        'import type * as ffi from '+JSON.stringify(ffi)+';\n'+
        'import type { llvm } from '+JSON.stringify(api)+';\n\n'+out.join("\n")+notes(0);
}
