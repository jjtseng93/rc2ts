import {RefCellVec} from "../output/rustc_hir_typeck/src/typeck_root_ctxt.api";
import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {run} from "./typeck-root-aot";

const root=resolve(import.meta.dir,"..");
const name="rustc_hir_typeck/src/typeck_root_ctxt";
test("typeck root checks context defaults, escaping variables and mutable registration",async()=>{
    await verifyPass({file:name+".rs"},(source,gen)=>{
        expect(gen(source.replaceAll("register_infer_ok_obligations","推論"))).toContain("推論<T>");
        expect(gen(source.replaceAll("deferred_offload_checks","稍後"))).toContain("稍後:");
        expect(()=>gen(source.replaceAll("deferred_offload_checks","register_predicate"))).toThrow();
        for(const [from,to] of [
            ["FulfillmentError<'tcx>","Ty<'tcx>"],
            ["RefCell<ty::TypeckResults<'tcx>>","RefCell<Vec<TyVid>>"],
            ["ignoring_regions()","other()"],["in_hir_typeck()","other()"],
            ["has_escaping_bound_vars()","is_empty()"],["span_bug!","panic!"],
            ["borrow_mut()","borrow()"],["infer_ok.value","infer_ok.other"],
            ["TypingMode::typeck_for_body","TypingMode::non_body_analysis"],
            ["deferred_cast_checks: RefCell::new(Vec::new())","locals: RefCell::new(Vec::new())"],
            ["Cell::new(None)","Cell::new(Some(x))"],["super::callee","super::other"]
        ]){
            expect(source).toContain(from);
            expect(()=>gen(source.replace(from,to))).toThrow();
        }
    },resolve(root,"../rust/library"));
},180_000);
test("the body typing mode, default results and both fulfillment solvers execute",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-typeck-native-"));
    try{
        for(const file of [name,name+".api","rustc_middle/src/ty/typeck_results.body","rustc_middle/src/ty/typeck_results.tables","rustc_type_ir/src/infer_ctxt.anchor","rustc_type_ir/src/infer_ctxt.body"]){
            const {causes,log}=auditProbe(dir,join(root,"output",file+".ts"));
            expect(causes,log).toBe(0);
        }
        expect(run((error,phase)=>{
            expect(error).toBeInstanceOf(Error);
            if(!(error instanceof Error))throw error;
            expect(error.message).toBe(["escaping bound vars in predicate 甲🦀","already borrowed","中斷🚧"][phase]);
            if(phase===0)expect(error.cause).toEqual({span:8n,detail:"甲🦀"});
        })).toBe(7);
        const entry=join(import.meta.dir,"typeck-root-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe("7");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("views release exactly once and cannot be reused after disposal",()=>{
    const cell=RefCellVec.new<number[]>([]);
    const a=cell.borrow(),b=cell.borrow();
    expect(()=>cell.borrow_mut()).toThrow("already borrowed");
    a[Symbol.dispose]();
    a[Symbol.dispose]();
    expect(()=>a.value).toThrow("borrow ended");
    expect(()=>cell.borrow_mut()).toThrow("already borrowed");
    b[Symbol.dispose]();
    {
        using writer=cell.borrow_mut();
        expect(()=>cell.borrow()).toThrow("already mutably borrowed");
        writer.value.push(27);
    }
    using read=cell.borrow();
    expect(read.value).toEqual([27]);
});
