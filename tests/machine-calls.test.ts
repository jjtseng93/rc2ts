import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {onTrace} from "../src/flow";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {sym} from "../output/rustc_const_eval/src/interpret/intrinsics/atomic.api";
import {arg,Context,numberOf,run} from "./machine-calls-aot";

test("machine calls resolve symbols and signatures and retain operand order",async()=>{
    await verifyPass({file:"rustc_const_eval/src/interpret/intrinsics/atomic.rs"},(source,gen)=>{
        const changed=gen(source.replaceAll("eval_atomic_intrinsic","dispatch").replaceAll("get_ord_at","ordering_slot")
            .replaceAll("generic_args","params").replace("emulation","模擬🦀"));
        expect(changed).toContain("dispatch<tcx");
        expect(changed).toContain("ordering_slot(2)");
        expect(changed).toContain("params.const_at");
        expect(changed).toContain("模擬🦀");
        for(const [before,after] of [
            ["sym::atomic_load","sym::missing_intrinsic"],["neg: true","neg: false"],
            ["self.deref_pointer(ptr)?","self.deref_pointer(ptr)"],["get_ord_at(1)","get_ord_at(0)"],
            ["self.dump_place(&dest)","self.dump_place(&other)"],["M::atomic_store","M::atomic_load"],
            ["[ptr, expected_old, new]","[ptr, new, expected_old]"],["self.return_to_block(ret)?;",""],
            ["use tracing::trace;",""],["intrinsic_name == sym::atomic_cxchgweak","intrinsic_name == sym::atomic_cxchg"],
        ]){
            const mutated=source.replace(before,after);
            expect(mutated).not.toBe(source);
            expect(()=>gen(mutated)).toThrow();
        }
    });
},160_000);

test("all read-modify-write arms return the old value and use the correct ordering slot",()=>{
    const ops=[
        ["or",7],["xor",6],["and",1],["nand",-2],["xadd",8],["xsub",2],
        ["min",3],["umin",3],["max",5],["umax",5],["xchg",3],
    ] as const;
    for(const [op,next] of ops){
        const cx=new Context();
        cx.M.words[0]=5;
        expect(cx.run("atomic_"+op,[arg(0),arg(3)])).toBe(true);
        expect(cx.M.words[0]).toBe(next);
        expect(numberOf(cx.scalar!)).toBe(5);
        expect(cx.generic_args.seen).toEqual(["min","umin","max","umax","xchg"].includes(op)?[1]:[2]);
        expect(cx.blocks).toEqual([7]);
        expect(cx.dumps).toHaveLength(0);
    }
});

test("emulation preserves volatile reads, old/new operands, success byte, fence and lazy dump",()=>{
    const cx=new Context(),p=arg(0),events:unknown[]=[];
    expect(cx.run(sym.atomic_store,[p,arg(5)])).toBe(true);
    cx.run(sym.atomic_load,[p]);
    expect(cx.generic_args.seen).toEqual([1,2,1,2]);
    expect(numberOf(cx.scalar!)).toBe(5);
    cx.run(sym.atomic_cxchg,[p,arg(4),arg(91)]);
    expect(numberOf(cx.pair!.first)).toBe(5);
    expect(cx.pair!.second).toEqual({tag:"Int",size:1,data:0n});
    expect(cx.M.words[0]).toBe(5);
    cx.run(sym.atomic_cxchgweak,[p,arg(5),arg(6)]);
    expect(cx.reads).toEqual([5,4,91,5,6]);
    expect(cx.pair!.second).toEqual({tag:"Int",size:1,data:1n});
    expect(cx.M.words[0]).toBe(6);
    const stop=onTrace(e=>events.push(e.value));
    try{
        expect(cx.run("not_an_intrinsic🦀",[])).toBe(false);
        expect(cx.run(sym.atomic_singlethreadfence,[],null)).toBe(true);
    }finally{stop();}
    expect(events).toEqual([cx.dest]);
    expect(cx.dumps).toEqual([cx.dest]);
    expect(cx.blocks).toEqual([7,7,7,7,null]);
    expect(cx.M.events).toEqual(["store:4","load:4","cmp:false:0:4","cmp:true:0:4","fence:true:4"]);
});

test("failed pointer reads propagate unchanged and invalid calls preserve the source span",()=>{
    const cx=new Context();
    try{cx.run(sym.atomic_cxchg,[arg(1),arg(1),arg(2)]);throw Error("expected failure");}
    catch(e){expect(e).toBe(cx.fault);}
    for(const name of Object.values(sym)){
        try{cx.run(name,[arg(0),arg(1),arg(2),arg(3)]);throw Error("invalid call accepted");}
        catch(e){
            if(!(e instanceof Error))throw e;
            expect(e.message).toBe("invalid `"+name+"` call");
            expect(e.cause).toBe(cx.cur_span());
        }
    }
    expect(cx.M.events).toHaveLength(0);
    expect(cx.blocks).toHaveLength(0);
    expect(cx.reads).toHaveLength(0);
});
test("atomic dispatch over a single-agent word agrees in JIT and Native",()=>{
    const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-atomic-"));
    const expected="91/4294967292/1/5/store:4,MirOp:0,cmp:true:0:4,load:4,fence:false:4/false";
    expect(run()).toBe(expected);
    try{
        for(const name of ["atomic","atomic.api"]){
            const {causes,log}=auditProbe(dir,join(root,"output/rustc_const_eval/src/interpret/intrinsics/"+name+".ts"));
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"machine-calls-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
