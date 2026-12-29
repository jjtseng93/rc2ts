import {test,expect} from "bun:test";
import {Projection} from "./mir-projection";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {MaybeTransitiveLiveLocals as Analysis,DefUse,LivenessTransferFunction} from "../output/rustc_mir_dataflow/src/impls/liveness";
import {DenseBitSet,Place,PlaceContext,MutatingUseContext as Mut,NonMutatingUseContext as Read,Location,type Local,type StatementKind} from "../output/rustc_mir_dataflow/src/impls/liveness.api";
import {Place as PointerPlace} from "../output/rustc_mir_transform/src/check_pointers.api";
import type {VariantIdx} from "types/rustc_abi";
import {a,b,c,basic,left,right,Address,assignment,run} from "./liveness-aot";

test("backwards transfer uses delayed definitions and checks both implementations",()=>
  verifyPass({file:"rustc_mir_dataflow/src/impls/liveness.rs"},(source,gen)=>{
    const renamed=gen(source.replaceAll("MaybeLiveLocals","分析").replaceAll("DefUse","讀寫")
      .replaceAll("for_place","分類").replaceAll("return_places","回傳位置"));
    for(const key of ["分析","讀寫","分類","回傳位置"])expect(renamed).toContain(key);
    for(const [from,to] of [
      ["state.kill(local);","state.gen_(local);"],["self.0.gen_(place.local)","self.0.kill(place.local)"],
      ["!destination.is_indirect()","destination.is_indirect()"],["!always_live.contains","always_live.contains"],
      [".is_safe_to_remove()",".is_copy()"],["!state.contains","state.contains"],
      ["DefUse::PartialWrite | DefUse::NonUse","DefUse::Def | DefUse::NonUse"],
      ["CallReturnPlaces::Yield","CallReturnPlaces::Call"],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

test("direct, partial and indirect definitions preserve projected uses",()=>{
    expect(run()).toBe("liveness/transitive liveness");
    expect(Place).toBe(PointerPlace);
    expect(basic.Direction.IS_BACKWARD).toBe(true);
    expect(Analysis.new(DenseBitSet.new_empty<Local>(1),DenseBitSet.new_empty<Local>(1)).Direction).toBe(basic.Direction);
    const field=new Address(a,[new Projection("Index",undefined,c)]),deref=new Address(b,[new Projection("PhantomDeref",undefined,undefined)]);
    const classify=(p:Address,k:Mut)=>DefUse.for_place(p,PlaceContext.MutatingUse(k));
    for(const k of [Mut.Call,Mut.Yield,Mut.AsmOutput,Mut.Store]){
        expect(classify(left,k)).toBe(DefUse.Def);
        expect(classify(field,k)).toBe(DefUse.PartialWrite);
        expect(classify(deref,k)).toBe(DefUse.Use);
    }
    expect(classify(left,Mut.SetDiscriminant)).toBe(DefUse.PartialWrite);
    expect(classify(deref,Mut.SetDiscriminant)).toBe(DefUse.Use);
    for(const k of [Mut.RawBorrow,Mut.Borrow,Mut.Drop])expect(classify(left,k)).toBe(DefUse.Use);
    for(const k of [Read.RawBorrow,Read.Copy,Read.Inspect,Read.Move,Read.PlaceMention,Read.FakeBorrow,Read.SharedBorrow])
        expect(DefUse.for_place(left,PlaceContext.NonMutatingUse(k))).toBe(DefUse.Use);
    expect(()=>classify(left,Mut.Projection)).toThrow();
    expect(()=>DefUse.for_place(left,PlaceContext.NonMutatingUse(Read.Projection))).toThrow();
    const calls:number[]=[];
    const transfer=new LivenessTransferFunction({gen_(i:Local){calls.push(i);},kill(i:Local){calls.push(-i);}});
    transfer.visit_place(right,PlaceContext.MutatingUse(Mut.Store),Location.START);
    transfer.visit_place(deref,PlaceContext.MutatingUse(Mut.Store),Location.START);
    expect(calls).toEqual([-1,1]);
});

test("preserve debug writes, aliased destinations and side effects",()=>{
    const always=DenseBitSet.new_empty<Local>(3),debug=always.clone();
    const removable=(s:StatementKind<unknown>)=>Analysis.can_be_removed_if_dead(s,always,debug);
    const discriminant={kind:"SetDiscriminant" as const,place:left,variant_index:0 as VariantIdx};
    const alloc={kind:"StorageAlloc" as const,StorageAlloc:a};
    expect(removable(discriminant)).toBe(left);
    expect(removable(alloc)?.local).toBe(a);
    expect(removable({kind:"Nop"})).toBeNull();
    expect(removable(assignment(left,right,false).kind)).toBeNull();
    expect(removable(assignment(new Address(a,[new Projection("Deref",undefined,undefined)]),right).kind)).toBeNull();
    debug.insert(a);
    expect(removable(alloc)).toBeNull();
    expect(removable(discriminant)).toBeNull();
    expect(removable(assignment(left,right).kind)).toBeNull();
    expect(removable(assignment(left,right,true,true).kind)).toBe(left);
    always.insert(a);
    expect(removable(assignment(left,right,true,true).kind)).toBeNull();
    basic.apply_call_return_effect(always,Location.START.block,{
        tag:"InlineAsm",InlineAsm:[],for_each(f){for(const operand of this.InlineAsm)if(operand.tag==="Out"&&operand.place)f(operand.place);},
    });
    expect(always.contains(a)).toBe(true);
});

test("ordinary and transitive liveness share the pointer-check place projection",()=>{
    const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-live-"));
    const name="rustc_mir_dataflow/src/impls/liveness";
    try{
        const api=readFileSync(join(root,"output/"+name+".api.ts"),"utf8");
        const key=api.match(/visit\/walk\/([0-9a-f]+)/)?.[1];
        expect(key).toBeDefined();
        for(const file of [name,name+".api","rustc_middle/src/mir/statement.place","rustc_middle/src/mir/visit.walk."+key]){
            const {causes,log}=auditProbe(dir,join(root,"output/"+file+".ts"));
            expect(causes,log).toBe(0);
        }
        for(const mixed of [false,true]){
            const entry=join(import.meta.dir,mixed?"liveness-mixed-aot.ts":"liveness-aot.ts");
            const {probe,causes,log}=buildProbe(dir,entry);
            expect(causes,log).toBe(0);
            for(const cmd of [[process.execPath,entry],[probe]]){
                const result=Bun.spawnSync(cmd,{cwd:dir});
                expect(result.exitCode,result.stderr.toString()).toBe(0);
                expect(result.stdout.toString().trim()).toBe((mixed?"checked\n":"")+"liveness/transitive liveness");
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},140_000);
