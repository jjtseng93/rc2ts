import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";
import {TokenKind,InvisibleOrigin} from "../output/rustc_ast/src/token.partial";
import {Delimiter as D,type Span,type UnmatchedDelim,type MismatchedClosingDelimiter,pprust} from "../output/rustc_parse/src/lexer/diagnostics.api";
import {Matching,TokenTreeDiagInfo,same_indentation_level,report_suspicious_mismatch_block,report_missing_open_delim,make_errors_for_mismatched_closing_delims} from "../output/rustc_parse/src/lexer/diagnostics";

const root=join(import.meta.dir,".."),src=join(root,"compiler"),key="rustc_parse/src/lexer/diagnostics";
const state="rustc_ast_pretty/src/pprust/state";
const read=(path:string)=>readFileSync(path,"utf8");
const file=join(src,key+".rs"),source=read(file);
test("delimiter diagnostics link the real token conversion and fixed spelling projections",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-delim-"));
    try{
        const {targets}=sourceOptions(["--compiler-targets"]);
        const macros=await deriveRegistration(dir);
        for(const arch of ["arm64","x64"]){
            const index=moduleIndex(src,dir,hostCfg(arch),macros,"../rust/library",[],undefined,undefined,undefined,targets);
            const out=index.target(file);
            const run=(text:string)=>translate(text,out,index.resolver(file,out,()=>undefined,true));
            const ts=run(source);
            expect(read(join(root,"output",key+".ts"))).toEndWith(ts);
            expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
            for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
            await index.writePaths(new Map([[file,ts]]),true);
            for(const path of [key+".api.ts",state+".cow.ts",state+".punctuation.ts"]){
                expect(read(join(dir,path))).toBe(read(join(root,"output",path)));
            }
            expect(read(join(dir,"rustc_ast/src/token.partial.ts"))).toContain("function as_close_token_kind(");
            expect(run(source.replaceAll("same_indentation_level","same_margin").replaceAll("matched_spans","grouped")
                .replace("the nearest open delimiter","另一端🦀"))).toContain('span_label(unclosed_span,"另一端🦀")');
            if(arch==="x64")continue;
            for(const [from,to] of [
                ["use crate::pprust","use crate::other"],[".shrink_to_hi()",".shrink_to_lo()"],
                ["open_padding == close_padding","open_padding >= close_padding"],
                ["found_delim.as_close_token_kind()","found_delim.as_open_token_kind()"],
                ["&mut Vec<UnmatchedDelim>","&Vec<UnmatchedDelim>"],
                ["unmatched.found_span,","unmatched.unclosed_span,"],
                ["| Delimiter::Bracket","| Delimiter::Brace"],
                ["{missed_open}","{delimiter}"],[".rev().find(",".find("],
            ]){
                expect(source).toContain(from);
                expect(()=>run(source.replace(from,to))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180000);

class Point {
    constructor(readonly start:number,readonly end:number){}
    lo(){return this.start}
    with_hi(n:number){return new Point(this.start,n)}
    shrink_to_lo(){return new Point(this.start,this.start)}
    shrink_to_hi(){return new Point(this.end,this.end)}
    contains(other:Point){return this.start<=other.start&&this.end>=other.end}
    to(other:Point){return new Point(this.start,other.end)}
    eq(other:Point){return this.start===other.start&&this.end===other.end}
}
class Labels {
    readonly labels:[Span,string][]=[];
    span_label(span:Span,text:string){this.labels.push([span,text]);return this;}
}
test("missing open diagnostics retain all other records and EOF in order, even on unwind",()=>{
    const a=new Point(0,1),b=new Point(6,7);
    const item=(found_delim:UnmatchedDelim["found_delim"]):UnmatchedDelim=>
        ({found_delim,found_span:b,unclosed_span:a,candidate_span:null});
    const ctx=new TokenTreeDiagInfo().unmatched_delims;
    for(const d of [D.Parenthesis,D.Brace,D.Bracket,null] as const)ctx.push(item(d));
    const d=new Labels();
    expect(()=>report_missing_open_delim({span_label(sp,msg){
        if(d.labels.length===2)throw Error("stop");
        d.span_label(sp,msg);return this;
    }},ctx)).toThrow("stop");
    expect(ctx.rows).toEqual([item(D.Brace),item(D.Bracket),item(null)]);
    expect(report_missing_open_delim(d,ctx)).toBeTrue();
    expect(report_missing_open_delim(d,ctx)).toBeFalse();
    expect(ctx.rows).toEqual([item(D.Brace),item(null)]);
    expect(d.labels[1]).toEqual([b.shrink_to_lo(),"missing open `(` for this delimiter"]);
    expect(d.labels[3]).toEqual([b.shrink_to_lo(),"missing open `[` for this delimiter"]);
});

test("closing delimiters, invisible tokens and dynamic spelling rejection",()=>{
    const ctx=new TokenTreeDiagInfo().unmatched_delims,a=new Point(0,1),b=new Point(3,4);
    ctx.push({found_delim:{tag:D.Invisible,value:InvisibleOrigin.ProcMacro},found_span:b,unclosed_span:a,candidate_span:b});
    ctx.push({found_delim:null,found_span:b,unclosed_span:null,candidate_span:null});
    const info:ReturnType<typeof MismatchedClosingDelimiter>[]=[];
    const result=make_errors_for_mismatched_closing_delims(ctx,{dcx(){return {create_err(data){info.push(data);return new Labels()}}}});
    expect(result.length).toBe(1);
    expect(info[0].message).toBe("mismatched closing delimiter: ``");
    expect(info[0].labels.map(row=>row[0])).toEqual([b,b,a]);
    expect(info[0].spans).toEqual([b,a]);
    expect(pprust.token_kind_to_string(TokenKind.ShlEq).toString()).toBe("<<=");
    expect(pprust.token_kind_to_string(TokenKind.Eof).toString()).toBe("<eof>");
    expect(()=>Reflect.apply(pprust.token_kind_to_string,null,[{tag:TokenKind.Literal}])).toThrow();
});

test("enclosing aligned blocks suppress nested mismatch reports but retain if-let hints",()=>{
    const info=new TokenTreeDiagInfo(),a=new Point(0,1),b=new Point(2,3),c=new Point(5,6),d=new Point(8,9);
    const map={span_to_margin:(p:Span)=>p.lo()%2};
    expect(same_indentation_level({span_to_margin(){return null}},a,d)).toBeFalse();
    info.matching_block_spans.push(new Matching(b,c),new Matching(a,d));
    info.if_let_chain_hint_spans.push(c);
    const labels=new Labels();
    report_suspicious_mismatch_block(labels,info,map,D.Brace);
    expect(labels.labels.map(row=>row[0])).toEqual([a,d,c]);
    info.matching_block_spans.pop();
    info.empty_block_spans.push(b);
    const inner=new Labels();
    report_suspicious_mismatch_block(inner,info,map,D.Brace);
    expect(inner.labels.map(row=>row[0])).toEqual([new Point(2,2),new Point(5,5),b,c]);
});

test("mixed delimiter recovery has a native caller with identical output",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-delim-probe-"));
    try{
        for(const path of [key,key+".api",state+".punctuation",state+".cow"])
            expect(auditProbe(dir,"output/"+path+".ts").causes).toBe(0);
        const entry="tests/delimiter-diagnostic-aot.ts";
        const {causes,probe}=buildProbe(dir,entry);
        expect(causes).toBe(0);
        for(const args of [[probe],[process.execPath,entry]]){
            const run=Bun.spawnSync(args);
            expect(run.exitCode).toBe(0);
            expect(run.stdout.toString().trim().split("\n")).toEqual([
                "mismatched closing delimiter: `}`","mismatched closing delimiter: `]`",
                "mismatched closing delimiter: `)`","3","true 2","8",
            ]);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
