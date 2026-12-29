import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {onTrace} from "../src/flow";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {fixture,Projections,run,Value,Walk} from "./value-walk-aot";
import {NonZero} from "../output/rustc_const_eval/src/interpret/visitor.api";

test("value traversal validates every recursive edge, type case and exit",async()=>{
    await verifyPass({file:"rustc_const_eval/src/interpret/visitor.rs"},(source,gen)=>{
        const edited=gen(source.replaceAll("visit_field","inspect_field").replaceAll("ValueVisitor","Inspect")
            .replaceAll("new_val","child").replaceAll("idx","ordinal").replace("a field","欄位🦀"));
        expect(edited).toContain("class Inspect");
        expect(edited).toContain("this.inspect_field");
        expect(edited).toContain("this.visit_value(child)");
        expect(edited).toContain("idx:ordinal");
        expect(edited).toContain("欄位🦀");
        for(const [from,to] of [
            ["self.visit_field(v, 1","self.visit_field(v, 0"],[".iter().copied()",".iter().rev().copied()"],
            ["throw_inval!(TooGeneric)","interp_ok(())"],["self.ecx().project_downcast(v, idx)?","v"],
            ["ty::Error(..)","ty::Char"],["if def.is_box()","if !def.is_box()"],
            ["inner_mplace.layout","v.layout()"],["use tracing::trace;",""],
            ["self.visit_variantless(v)?;",""],["iter.next(self.ecx())?","iter.next(self.ecx())"],
        ]){
            const mutated=source.replace(from,to);
            expect(mutated).not.toBe(source);
            expect(()=>gen(mutated)).toThrow();
        }
    });
},160_000);

test("one layout recursively visits only the selected variant and its fields in memory order",()=>{
    const context=new Projections(),walk=new Walk(()=>context),value=fixture(),patterns:string[]=[];
    const off=onTrace(e=>patterns.push(e.pattern));
    try{walk.visit_value(value);}finally{off();}
    expect(walk.visited).toEqual(["V1:tuple","F1:dyn","F0:box","Bptr","F1:配列","F0:🚲","F1:union","U3","F0:never","Enever"]);
    expect(context.polls).toBe(3);
    expect(patterns).toContain("walk_value: dyn object layout: {:#?}");
    expect(patterns).toContain("walk_value: variant layout: {:#?}");
    expect(patterns.filter(p=>p==="walk_value: type: {ty}")).toHaveLength(8);
    expect(()=>new NonZero(0)).toThrow();
});

test("overridable hooks preempt the default read and can stop array iteration at the first error",()=>{
    class SelectFirst extends Walk{
        read_discriminant(){return 0;}
    }
    const cx=new Projections(),first=new SelectFirst(()=>cx);
    first.visit_value(fixture());
    expect(first.visited).toEqual(["V0:ignored"]);
    const stop=Error("stop");
    class Fail extends Walk{
        visit_field(v:Value,index:number,field:Value){
            if(field.label==="🚲")throw stop;
            super.visit_field(v,index,field);
        }
    }
    try{new Fail(()=>cx).visit_value(fixture());throw Error("continued");}
    catch(e){expect(e).toBe(stop);}
    expect(cx.polls).toBe(1);
});

test("generic type errors precede field and variant processing",()=>{
    const cx=new Projections(),walk=new Walk(()=>cx);
    for(const tag of ["Param","Alias","Bound","Placeholder","Infer","Error"] as const){
        const v=new Value("generic",{tag},{tag:"Array"},"Empty");
        try{walk.visit_value(v);throw Error("unreachable");}
        catch(e){
            if(!(e instanceof Error))throw e;
            expect(e.message).toBe("encountered overly generic constant");
            expect(e.cause).toEqual({kind:"InvalidProgram",info:"TooGeneric"});
        }
    }
    expect(cx.polls).toBe(0);
    expect(walk.visited).toHaveLength(0);
});
test("recursive value traversal agrees in JIT and Native",()=>{
    const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-visitor-"));
    const expected="V1:tuple,F1:dyn,F0:box,Bptr,F1:配列,F0:🚲,F1:union,U3,F0:never,Enever/3";
    expect(run()).toBe(expected);
    try{
        for(const name of ["visitor","visitor.api"]){
            const {causes,log}=auditProbe(dir,join(root,"output/rustc_const_eval/src/interpret/"+name+".ts"));
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"value-walk-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
