import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {onTrace} from "../src/flow";
import {Instance} from "../output/rustc_middle/src/ty/instance.mir";
import {CoverageAttrKind as K,CodegenFnAttrFlags} from "../output/rustc_mir_transform/src/coverage/query.api";
import {bits} from "./type-folder-fixture";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {Local,q,inputs,run,mark} from "./coverage-query-aot";

test("provider registration and MIR scanning require every predicate",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-coverage-")),flags=join(dir,"bitflags-2.13.2");
    try{
        await Bun.write(join(flags,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"\n');
        await Bun.write(join(flags,"src/lib.rs"),bits);
        await verifyPass("coverage/query",(source,gen)=>{
            const ts=gen(source.replaceAll("all_coverage_in_mir_body","標記").replaceAll("bcbs_seen","可見")
                .replaceAll("providers","查詢表").replace("comptime","編譯期 🦀"));
            for(const key of ["標記","可見","查詢表","編譯期 🦀"])expect(ts).toContain(key);
            for(const [from,to] of [
                ["= coverage_attr_on;","= is_eligible_for_coverage;"],["!def_kind","def_kind"],["always: true","always: false"],
                ["::NAKED","::NEVER_UNWIND"],["Coverage(kind) => kind","Coverage(kind) => !kind"],["None => true","None => false"],
                ["as_deref()?","as_deref().unwrap()"],["!is_inlined","is_inlined"],["priority_list[1..]","priority_list[..]"],
                ["insert(false_bcb)","insert(true_bcb)"],["inlined_parent_scope.is_some()","inlined_parent_scope.is_none()"],
            ]){
                const changed=source.replace(from,to);
                expect(changed).not.toBe(source);
                expect(()=>gen(changed)).toThrow();
            }
        },"../rust/library",[flags]);
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("explicit attributes override inherited exclusions and constness is queried only for fn-like definitions",()=>{
    const {cx}=inputs(),root=new Local(0),owner=new Local(1,[K.Off],root),child=new Local(2,[K.On,K.Off],owner);
    expect(cx.coverage_attr_on(root)).toBe(true);
    expect(cx.coverage_attr_on(new Local(3,[],owner))).toBe(false);
    cx.derived=true;
    expect(cx.coverage_attr_on(root)).toBe(false);
    expect(cx.coverage_attr_on(child)).toBe(true);
    cx.derived=false;
    const log:string[]=[];
    const restore=onTrace(event=>{if(event.value===child)log.push(event.pattern);});
    try{
        cx.tag="Struct";
        expect(q.is_eligible_for_coverage!(cx,child)).toBe(false);
        cx.tag="Closure";
        expect(q.is_eligible_for_coverage!(cx,child)).toBe(true);
        expect(cx.calls).toBe(0);
        cx.tag="AssocFn";cx.always=true;
        expect(q.is_eligible_for_coverage!(cx,child)).toBe(false);
        cx.tag="Fn";cx.always=false;cx.attrs=CodegenFnAttrFlags.NAKED;
        expect(q.is_eligible_for_coverage!(cx,child)).toBe(false);
        expect(cx.calls).toBe(2);
        expect(log.map(line=>line.slice(line.lastIndexOf("(")))).toEqual(["(not an fn-like)","(comptime)","(`#[naked]`)"]);
    }finally{restore();}
});

test("MIR can be absent and inlined markers cannot supply a synthetic counter",()=>{
    const {cx,info}=inputs();
    const instance=Instance.new_raw<unknown>(new Local(0).id,{items:[],has_escaping_bound_vars:()=>false,is_empty:()=>true,debug:()=>"[]"});
    const original=info.priority_list.slice();
    cx.body.coverage_mir_info=null;
    expect(q.coverage_codegen_info!(cx,instance.def)).toBeNull();
    cx.body.coverage_mir_info=info;
    cx.body.source_scopes=[{inlined:[instance,0n],inlined_parent_scope:null},{inlined:null,inlined_parent_scope:0}];
    const result=q.coverage_codegen_info!(cx,instance.def)!;
    expect(result.num_counters).toBe(0);
    expect(result.term_for_bcb.slice(0,5).every(t=>t?.tag==="Zero")).toBe(true);
    expect(info.priority_list).toEqual(original);
    cx.body.source_scopes=[{inlined:null,inlined_parent_scope:null}];
    cx.body.basic_blocks=[{statements:[mark(6,0)]}];
    expect(()=>q.coverage_codegen_info!(cx,instance.def)).toThrow("assertion");
});

test("instrumentation counters and all three registered queries share one Native program",()=>{
    const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-codegen-info-"));
    const expected="6,5,4,3,2,1,0;2;1";
    expect(run()).toBe(expected);
    try{
        for(const name of ["query","query.api"]){
            const {causes,log}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/coverage/"+name+".ts"));
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"coverage-query-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
