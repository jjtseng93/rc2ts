import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {castDeps} from "./clif-cast-fixture";
import {Engine,run} from "./clif-conversions-aot";
import {Arch,types,Signedness,ArgumentExtension as Ext,FloatCC} from "../output/rustc_codegen_cranelift/src/cast.api";
import {lib_call_arg_param} from "../output/rustc_codegen_cranelift/src/abi/mod.param";
import {clif_int_or_float_cast as cast} from "../output/rustc_codegen_cranelift/src/cast";
import {fcmp,neg_f16,neg_f128} from "../output/rustc_codegen_cranelift/src/codegen_f16_f128";

const root=resolve(import.meta.dir,".."),prefix="rustc_codegen_cranelift/src/";
const hard="cast",soft="codegen_f16_f128";
test("conversion bodies resolve shared scalar metadata and allow renamed functions",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-lanes-"));
    try{
        const deps=await castDeps(dir);
        for(const name of [hard,soft]){
            await verifyPass({file:prefix+name+".rs"},(src,gen)=>{
                const id=name===hard?"clif_intcast":"f16_to_f64";
                expect(gen(src.replaceAll(id,"轉換"))).toContain("function 轉換");
                for(const [before,after] of [
                    ["use crate::prelude::*;","use crate::prelude::Type;"],
                    ["fx.lib_call(","fx.invalid("],[".ins()",".builder()"],
                    ["Signedness::Signed","Signedness::Unknown"],
                ]){
                    expect(src).toContain(before);
                    expect(()=>gen(src.replace(before,after)),before).toThrow();
                }
            },resolve(root,"../rust/library"),deps);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("NaN handling, signed limits, comparison order and wide sign masks",()=>{
    const fx=new Engine(),g=fx.bcx,s=Signedness.Signed;
    const wide=g.input(types.F128);
    const v=cast(fx,wide,s,types.I8,s);
    expect(g.lane(v)).toEqual(types.I8);
    expect(g.ops).toEqual(["input","__fixtfsi","iconst","iconst","icmp_s.2","icmp_s.4","select","select",
        "ireduce","__eqtf2","iconst","icmp.0","iconst","select"]);
    expect(g.arguments[9]).toEqual([wide,wide]);
    expect(g.immediates).toEqual([4294967168n,127n,4294967168n,127n,0n,0n]);
    const half=g.input(types.F16);
    cast(fx,half,s,types.I128,s);
    expect(g.ops.slice(-6)).toEqual(["__extendhfsf2","__fixsfti","fcmp.2","iconst","iconcat","select"]);
    neg_f16(fx,half);
    neg_f128(fx,wide);
    expect(g.flags).toEqual(Array(4).fill(253<<7));
    expect(g.immediates.slice(-2)).toEqual([32768n,-9223372036854775808n]);
    expect(()=>fcmp(fx,FloatCC.Ordered,wide,wide)).toThrow("Ordered");
    expect(()=>cast(fx,half,s,types.F16,s)).toThrow("types::F16 -> types::F16");
});

test("ABI extensions use the runtime target and preserve failure details",()=>{
    const fx=new Engine(),target=fx.tcx.sess.target;
    const ext=(type=types.I16,s=Signedness.Unsigned)=>lib_call_arg_param(fx.tcx,type,s).extension;
    expect(ext()).toBe(Ext.None);
    target.is_like_darwin=true;
    expect(ext()).toBe(Ext.Uext);
    target.is_like_darwin=false;
    target.arch=Arch.RiscV64;
    expect(ext(types.I32)).toBe(Ext.Sext);
    expect(ext()).toBe(Ext.Uext);
    target.arch=Arch.S390x;
    expect(ext(types.I8,Signedness.Signed)).toBe(Ext.Sext);
    target.arch=Arch.Arm;
    expect(ext(types.I64)).toBe(Ext.None);
    expect(()=>ext()).toThrow("Arm");
    target.arch=Arch.Other("🦀");
    expect(()=>ext()).toThrow("🦀");
});

test("the mutually recursive conversion modules and mixed typed caller compile and execute",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-convert-native-"));
    try{
        for(const name of [hard,soft,hard+".api","common.zero","abi/mod.param"]){
            const {causes,log}=auditProbe(dir,join(root,"output",prefix+name+".ts"));
            expect(causes,log).toBe(0);
        }
        expect(run()).toBe(158);
        const entry=join(import.meta.dir,"clif-conversions-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe("158");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);
