import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {run} from "./counters-aot";
import {CoverageCounters,transcribe_counters} from "../output/rustc_mir_transform/src/coverage/counters";
import {BasicCoverageBlock as B,CovTerm,CounterId,ExpressionId,Op} from "../output/rustc_mir_transform/src/coverage/counters.api";
import {type CounterTerm} from "../output/rustc_mir_transform/src/coverage/counters/node_flow";
import {DenseBitSet,Rows} from "../src/collections";

const name="rustc_mir_transform/src/coverage/counters";
test("both graph imports, the priority comparator and the signed fold follow the source",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-terms-"));
    try{
        const extra:string[]=[];
        const dependency=async(pkg:string,version:string,code:string)=>{
            const path=join(dir,pkg+"-"+version);
            await Bun.write(join(path,"Cargo.toml"),'[package]\nname="'+pkg+'"\nversion="'+version+'"\nedition="2021"\n');
            await Bun.write(join(path,"src/lib.rs"),code);
            extra.push(path);
        };
        await dependency("either","1.19.0","pub enum Either<L,R>{Left(L),Right(R)}");
        await dependency("itertools","0.15.0","pub trait Itertools:Iterator{}");
        await verifyPass("coverage/counters",(source,gen)=>{
            const ts=gen(source.replaceAll("transcribe_counters","轉錄").replaceAll("make_sum","加總").replaceAll("bcbs_seen","節點"));
            expect(ts).toContain("function 轉錄");
            expect(ts).toContain(".加總(");
            expect(ts).toContain("節點.contains(");
            for(const [from,to] of [
                ["node_flow::","balanced_flow::"],["!graph[n]","graph[n]"],[".reverse()",""],
                ["Either::Left","Either::Right"],["!bcbs_seen","bcbs_seen"],["pos.sort()","neg.sort()"],
                ["Op::Subtract","Op::Add"],["id + 1","id + 2"],["new_expr.clone()","new_expr"],
            ]){
                const changed=source.replace(from,to);
                expect(changed).not.toBe(source);
                expect(()=>gen(changed)).toThrow();
            }
        },"../rust/library",extra);
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("signed terms sort numerically and structural expression keys are shared",()=>{
    const b=B.from_usize;
    const seen=DenseBitSet.new_filled<B>(14),needs=DenseBitSet.new_empty<B>(14);
    seen.remove(b(8));
    for(const key of [0,1,4,8])needs.insert(b(key));
    const counter_terms=Rows.from_fn_n<B,CounterTerm<B>>(()=>[],14);
    for(const n of [0,1]){
        let terms=counter_terms.at(b(n));
        for(let node of n?[2,11]:[11,2])terms.push({node:b(node),op:Op.Add});
        terms.push({node:b(8),op:Op.Add},{node:b(5),op:Op.Subtract});
    }
    counter_terms.at(b(4)).push({node:b(5),op:Op.Subtract});
    const result=transcribe_counters({counter_terms},needs,seen);
    expect([...result.phys_counter_for_node.entries()]).toEqual([[b(2),CounterId.ZERO],[b(11),CounterId.from_usize(1)],[b(5),CounterId.from_usize(2)]]);
    expect(result.next_counter_id).toBe(CounterId.from_usize(3));
    expect(result.node_counters[0]).toEqual(result.node_counters[1]);
    expect(result.node_counters[2]).toBeNull();
    expect(result.node_counters[8]).toEqual(CovTerm.Zero);
    const c=(n:number)=>CovTerm.Counter(CounterId.from_usize(n));
    expect(result.expressions).toEqual([
        {lhs:c(0),op:Op.Add,rhs:c(1)},
        {lhs:CovTerm.Expression(ExpressionId.ZERO),op:Op.Subtract,rhs:c(2)},
        {lhs:CovTerm.Zero,op:Op.Subtract,rhs:c(2)},
    ]);
    expect(()=>result.set_node_counter(b(1),c(1))).toThrow("node bcb1 already has a counter: Expression(1) => Counter(1)");
    expect(result.node_counters[1]).toEqual(c(1));
    expect(CoverageCounters.with_num_bcbs(0).make_sum([])).toBeNull();
});

test("the real dominators, balancing, reduction and transcription run in JIT and Native",()=>{
    const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-priority-"));
    const expected="6,5,4,3,2,1,0;3;2;Counter(0),Counter(1),Expression(0),Counter(2),Expression(1),Counter(0)";
    expect(run()).toBe(expected);
    try{
        for(const file of [name,name+".api",name+"/node_flow",name+"/balanced_flow"]){
            const {causes,log}=auditProbe(dir,join(root,"output/"+file+".ts"));
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"counters-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
