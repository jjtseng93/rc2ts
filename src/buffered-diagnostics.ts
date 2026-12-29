import {bind,read,inside,print,type Captures} from "./choice-head";
import {diagnosticInputs} from "./diagnostic-buffer-api";
import {parts,matchArms} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {memberName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

// Preserve each arm, including payload conversion and the wildcard handling
// future ABI discriminants. Neither enum has to share the other's ordering.
function dispatch(a:Captures,tags:Set<string>,abi:Set<string>){
    const cases:string[]=[],seen=new Set<string>();
    let fallback=false;
    for(const {pattern,value} of matchArms(inside(a.arms))){
        need(!fallback,"arm after fallback");
        const v=value[0]==="{"?inside(value):value;
        if(pattern.join("")==="_"){
            read(v,"@other(di)",a);
            cases.push(print(a,"            default: return @other(di);"));
            fallback=true;
            continue;
        }
        const p=read(pattern,"@Dk::@key",a),key=p.key[0];
        need(!seen.has(key)&&abi.has(key),"invalid external tag "+key);
        seen.add(key);
        const head=print(p,"            case @Dk.@key: return ");
        const tag=bind(v,"@opt(@Opt::unpack(@tag,di))",a);
        if(tag){
            need(tags.has(tag.tag[0]),"unknown diagnostic tag");
            cases.push(head+print(tag,"@opt(@Opt.unpack(K.@tag, di));"));
            continue;
        }
        const method=bind(v,"@asm(@Asm::@method(di))",a);
        if(method){
            need([a.fromSource[0],a.fromAsm[0]].includes(method.method[0]),"unknown payload conversion");
            cases.push(head+print(method,"@asm(@Asm.@method(di));"));
        }else{
            read(v,"@unit",a);
            cases.push(head+print(a,"@unit;"));
        }
    }
    need(fallback,"missing diagnostic fallback");
    return cases.join("\n");
}

export function bufferedDiagnostics(tokens:Row,get:()=>RecordIndex){
    if(!["SMDiagnostic","DiagnosticInfo","build_string","InnerSpan","twine_to_string"].every(t=>tokens.includes(t)))return;
    const {d,a,emit,notes}=visitorSource(tokens,row=>({a:read(row,`
        #[derive(Copy,Clone,Debug)] pub(crate) enum @Kind @@tags
        pub(crate) struct @Opt<'@l>{
            pub kind:@Kind, pub pass_name:String, #[expect(dead_code)] pub function:Value<'@l>,
            pub line:c_uint, pub column:c_uint, pub filename:String, pub message:String,
        }
        impl<'@l> @Opt<'@l>{
            unsafe fn unpack(kind:@Kind,di:&'@l DiagnosticInfo)->Self{
                let mut function=None; let mut line=0; let mut column=0;
                let mut message=None; let mut filename=None;
                let pass_name=super::build_string(|pass_name|{
                    message=super::build_string(|message|{
                        filename=super::build_string(|filename|unsafe{
                            super::@optimization(di,pass_name,&mut function,&mut line,&mut column,filename,message,)
                        }).ok()
                    }).ok()
                }).ok();
                let mut filename=filename.unwrap_or_default();
                if filename.is_empty(){filename.push_str(@@unknown);}
                @Opt{kind,pass_name:pass_name.expect(@@passError),function:function.unwrap(),
                    line,column,filename,message:message.expect(@@messageError),}
            }
        }
        pub(crate) struct @Source{pub message:String,pub source:Option<(String,Vec<InnerSpan>)>,}
        impl @Source{
            pub(crate) unsafe fn unpack(diag:&SMDiagnostic)->@Source{
                let mut have_source=false; let mut buffer=String::new(); let mut loc=0;
                let mut ranges=[0;@@length]; let mut num_ranges=ranges.len()/2;
                let message=super::build_string(|message|{
                    buffer=super::build_string(|buffer|unsafe{
                        have_source=super::@source(diag,message,buffer,&mut loc,ranges.as_mut_ptr(),&mut num_ranges,);
                    }).expect(@@bufferError);
                }).expect(@@sourceError);
                @Source{message,source:have_source.then(||{
                    let mut spans=vec![InnerSpan::new(loc as usize,loc as usize)];
                    for i in 0..num_ranges{
                        spans.push(InnerSpan::new(ranges[i*2] as usize,ranges[i*2+1] as usize));
                    }
                    (buffer,spans)
                }),}
            }
        }
        #[derive(Clone)] pub(crate) struct @Asm {
            pub severity:super::DiagnosticSeverity,pub cookie:u64,pub message:String,pub source:Option<(String,Vec<InnerSpan>)>,
        }
        impl @Asm {
            unsafe fn @fromAsm(di:&DiagnosticInfo)->Self{
                let mut cookie=0; let mut message=None;
                unsafe{super::@inline(di,&mut cookie,&mut message);}
                @Asm{severity:di.severity(),cookie,message:super::twine_to_string(message.unwrap()),source:None,}
            }
            unsafe fn @fromSource(di:&DiagnosticInfo)->Self{
                let mut cookie=0;
                let smdiag=unsafe{@Source::unpack(super::@get(di,&mut cookie))};
                @Asm{severity:di.severity(),cookie,message:smdiag.message,source:smdiag.source,}
            }
        }
        pub(crate) enum @Diag<'@l>{
            @opt(@Opt<'@l>), @asm(@Asm), @unit, @other(&'@l DiagnosticInfo),
        }
        impl<'@l> @Diag<'@l>{
            pub(crate) unsafe fn unpack(di:&'@l DiagnosticInfo)->Self{
                use super::DiagnosticKind as @Dk;
                unsafe{let kind=super::@kind(di);match kind @@arms}
            }
        }
        impl DiagnosticInfo{
            pub(crate) fn severity(&self)->super::DiagnosticSeverity{unsafe{super::@severity(self)}}
        }
    `)}),"restricted");
    const ctx=get(),s=ctx.scope;
    const wanted=new Set(["libc::c_uint","rustc_span::InnerSpan","super::DiagnosticInfo","super::SMDiagnostic","crate::llvm::Value"]);
    let pub=false,local=false;
    for(const u of d.uses){
        const path=u.path.join("::");
        if(u.glob&&u.vis==="crate"&&path==="self::"+a.Diag[0]&&!pub)pub=true;
        else if(u.glob&&!u.vis&&path==="self::"+a.Kind[0]&&!local)local=true;
        else need(!u.vis&&!u.glob&&u.path.at(-1)===u.local&&wanted.delete(path),"diagnostic input "+path);
    }
    need(pub&&local&&!wanted.size&&["Option","None","String","Vec","vec"].every(k=>s.prelude(k))&&
        ["usize","u64"].every(k=>s.primitive(k))&&!s.macro(["vec"]),"invalid diagnostic prelude");
    const string=(t:Row)=>{
        const value=stringToken(t[0]);need(value!==undefined,"expected diagnostic string");
        return JSON.stringify(value);
    };
    const variants=parts(inside(a.tags)).map(row=>memberName(read(row,"@tag").tag[0]));
    const tags=new Set(variants);
    need(tags.size===variants.length&&/^(?:0|[1-9]\d*)$/.test(a.length[0])&&Number(a.length[0])%2===0,"invalid tag or range buffer");
    const {writer,kinds,finish}=diagnosticInputs(ctx,a);
    const match=dispatch(a,tags,kinds);
    const pass=writer(a.Opt[0],"pass_name"),msg=writer(a.Opt[0],"message"),file=writer(a.Opt[0],"filename");
    const report=writer(a.Source[0],"message"),buffer=writer(a.Source[0],"buffer");
    const api=finish();
    return emit`${notes(0,"use")}import { c_uint, InnerSpan, Value, llvm, DiagnosticKind as @Dk, DiagnosticSeverity, SMDiagnostic, Twine, Option, ok, at, None, unwrap, expect, u64, Mut } from "${api}";

export enum @Kind {
    ${variants.join(",\n    ")},
}

export interface @Opt<@l> {
    kind: @Kind;
    pass_name: string;
    function: Value<@l>;
    line: c_uint;
    column: c_uint;
    filename: string;
    message: string;
}

export namespace @Opt {
    export function unpack<@l>(kind: @Kind, di: DiagnosticInfo<@l>): @Opt<@l> {
        const fn = new Mut<Value<@l> | null>(None);
        const line = new Mut(0);
        const column = new Mut(0);
        let message: Option<string> = None;
        let filename: Option<string> = None;
        const pass_name = ok(di.llvm.${pass}(pass_name => {
            message = ok(di.llvm.${msg}(message => {
                filename = ok(di.llvm.${file}(filename => {
                    di.llvm.@optimization(
                        di, pass_name, fn, line, column, filename, message,
                    );
                }));
            }));
        }));
        let filename_str = filename ?? "";
        if (filename_str.length === 0) {
            filename_str += ${string(a.unknown)};
        }
        return {
            kind,
            pass_name: expect(pass_name, ${string(a.passError)}),
            function: unwrap(fn.value),
            line: line.value,
            column: column.value,
            filename: filename_str,
            message: expect<string>(message, ${string(a.messageError)}),
        };
    }
};

export interface @Source {
    message: string;
    source: Option<[string, InnerSpan[]]>;
}

export namespace @Source {
    export function unpack<@l>(diag: SMDiagnostic<@l>): @Source {
${notes(8,"let","mut","have_source")}        let have_source = false;
        let buffer = "";
        const loc = new Mut(0);
        const ranges = new Uint32Array(${a.length[0]});
        const num_ranges = new Mut(ranges.length / 2);
        const message = diag.llvm.${report}(message => {
            buffer = diag.llvm.${buffer}(buffer => {
                have_source = diag.llvm.@source(diag, message, buffer, loc, ranges, num_ranges);
            }).expect(${string(a.bufferError)});
        }).expect(${string(a.sourceError)});
        return {
            message,
            source: have_source ? (() => {
                const spans = [InnerSpan.new(loc.value, loc.value)];
                for (let i = 0; i < num_ranges.value; i++) {
                    spans.push(InnerSpan.new(at(ranges, i * 2), at(ranges, i * 2 + 1)));
                }
                return [buffer, spans];
            })() : None,
        };
    }
};

export interface @Asm {
    severity: DiagnosticSeverity;
    cookie: u64;
    message: string;
    source: Option<[string, InnerSpan[]]>;
}

export const @Asm = {
    @fromAsm<@l>(di: DiagnosticInfo<@l>): @Asm {
        const cookie = new Mut(0n);
        const message = new Mut<Twine | null>(None);
        di.llvm.@inline(di, cookie, message);
        return {
            severity: di.severity(),
            cookie: cookie.value,
            message: di.llvm.twine_to_string(unwrap(message.value)),
            source: None,
        };
    },
    @fromSource<@l>(di: DiagnosticInfo<@l>): @Asm {
        const cookie = new Mut(0n);
        const smdiag = @Source.unpack(di.llvm.@get(di, cookie));
        return {
            severity: di.severity(),
            cookie: cookie.value,
            message: smdiag.message,
            source: smdiag.source,
        };
    }
};

export type @Diag<@l> =
    | { @opt: @Opt<@l> }
    | { @asm: @Asm }
    | typeof @unit
${notes(4,"other","(")}    | { @other: DiagnosticInfo<@l> };

export const @unit = { @unit: true };
export function @opt<@l>(@opt: @Opt<@l>) { return { @opt }; }
export function @asm(@asm: @Asm) { return { @asm }; }
export function @other<@l>(@other: DiagnosticInfo<@l>) { return { @other }; }

const K = @Kind;
export namespace @Diag {
    export function unpack<@l>(di: DiagnosticInfo<@l>): @Diag<@l> {
        const kind = di.llvm.@kind(di);
        switch (kind) {
${match}
        }
    }
};

export class DiagnosticInfo<@l> {
    constructor(readonly llvm: llvm<@l>) {}
    severity(): DiagnosticSeverity {
        return this.llvm.@severity(this);
    }
}
${notes(0)}`;
}
