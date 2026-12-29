import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {Context,library} from "./symbol-dump-aot";
import {dump_symbol_names_and_def_paths as report} from "../output/rustc_symbol_mangling/src/test";
import {with_no_trimmed_paths} from "../output/rustc_symbol_mangling/src/test.api";
import {with_no_trimmed_paths as flag} from "../output/rustc_middle/src/ty/print/pretty.thread_flags";

const file="rustc_symbol_mangling/src/test";

test("owner diagnostics follow resolved imports, attribute spans, query arguments and format captures",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"symbol-inputs-"));
    try{
        // Only the dependency's declarations participate in name resolution.
        const pkg=join(dir,"rustc-demangle-0.1.28");
        await Bun.write(join(pkg,"Cargo.toml"),'[package]\nname="rustc-demangle"\nversion="0.1.28"\nedition="2021"\n');
        await Bun.write(join(pkg,"src/lib.rs"),`
            pub struct Demangle<'a>(&'a str);
            pub struct TryDemangleError;
            pub fn try_demangle(s:&str)->Result<Demangle,TryDemangleError>{Ok(Demangle(s))}
            impl<'a> fmt::Display for Demangle<'a>{
                fn fmt(&self,f:&mut fmt::Formatter)->fmt::Result{let alternate=f.alternate(); f.write_str(self.0)}
            }
        `);
        await verifyPass({file:file+".rs"},(source,gen)=>{
            const renamed=gen(source.replaceAll("dump_symbol_names_and_def_paths","輸出符號")
                .replaceAll("mangled","名稱").replaceAll("symbol-name(","符號🦀(").replaceAll("tcx","ctx"));
            expect(renamed).toContain("function 輸出符號(ctx:TyCtxt");
            expect(renamed).toContain('format("符號🦀({名稱})",名稱.name)');
            for(const [before,after] of [
                ["rustc_middle::ty::{GenericArgs","other::ty::{GenericArgs"],
                ["id == CRATE_OWNER_ID","id != CRATE_OWNER_ID"],
                ["tcx.dep_graph.with_ignore","tcx.dep_graph.with_tracking"],
                ["RustcDumpSymbolName(span)","Inline(span)"],
                ["RustcDumpDefPath(span)","UnknownAttribute(span)"],
                ["RustcDumpSymbolName(span) => span","RustcDumpSymbolName(span) => other"],
                ["GenericArgs::identity_for_item(tcx, id.def_id)","GenericArgs::identity_for_item(tcx, def_id)"],
                ["tcx.erase_and_anonymize_regions(args)","args"],
                ["Instance::new_raw(def_id, args)","Instance::new_raw(def_id, other)"],
                ["span.to(def_span)","def_span.to(span)"],["{mangled}","{def_id}"],["{mangled}","{mangled}{}"],
                ["{demangling:#}","{demangling}"],["try_demangle(mangled.name)","try_demangle(other.name)"],
                ["def_path_str(id.def_id)","def_path_str(CRATE_OWNER_ID.def_id)"],
            ]){
                expect(source).toContain(before);
                expect(()=>gen(source.replace(before,after)),before).toThrow();
            }
        },resolve(import.meta.dir,"../../rust/library"),[pkg]);
    }finally{rmSync(dir,{recursive:true,force:true});}
},240000);

const expected=[
    "generics 1","erase 2","1..21 symbol-name(_Rfoo)","demangling(測試🦀::foo::hash)",
    "demangling-alt(測試🦀::foo)","emit","4..6 def-path(測試🦀::item1)",
    "generics 2","erase 2","2..22 symbol-name(literal)","emit","6..8 def-path(測試🦀::item3)",
];

test("disabled reports skip queries, repeated attributes use their first span, scoped guards restore on throw",()=>{
    const tcx=new Context();
    tcx.enabled=false;
    report(tcx,library);
    expect(tcx.events).toEqual([]);
    tcx.enabled=true;
    report(tcx,library);
    expect(tcx.events).toEqual(expected);
    expect(tcx.ignored).toBe(false);
    expect(flag.get()).toBe(false);
    tcx.panic=true;
    with_no_trimmed_paths(()=>{
        expect(()=>report(tcx,library)).toThrow("path");
        expect(tcx.ignored).toBe(false);
        expect(flag.get()).toBe(true);
        return "";
    });
    expect(with_no_trimmed_paths()).toBe(false);
    tcx.escaping=true;
    expect(()=>report(tcx,library)).toThrow("args of instance id1 has escaping bound vars: args");
    expect(tcx.ignored).toBe(false);
    expect(flag.get()).toBe(false);
});

test("the owner walk and its consumer agree in JIT and Native AOT",()=>{
    const dir=mkdtempSync(join(tmpdir(),"symbol-owners-"));
    try{
        for(const suffix of [".ts",".api.ts"])expect(auditProbe(dir,"output/"+file+suffix).causes).toBe(0);
        const source="tests/symbol-dump-aot.ts",{probe,causes}=buildProbe(dir,source);
        expect(causes).toBe(0);
        for(const cmd of [[process.execPath,source],[probe]]){
            const run=Bun.spawnSync(cmd);
            expect(run.exitCode,run.stderr.toString()).toBe(0);
            expect(run.stdout.toString().trim()).toBe([...expected,"false false"].join("\n"));
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240000);
