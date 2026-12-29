import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {memoryDeps} from "./clif-memory-fixture";
import {flags,Memory,run} from "./clif-address-aot";
import {Pointer} from "../output/rustc_codegen_cranelift/src/pointer";
import {Offset32} from "../output/rustc_codegen_cranelift/src/pointer.api";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_cranelift/src/pointer";
const output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");

test("base and displacement methods follow the linked Cranelift declarations on both architectures",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-memory-"));
    try{
        await verifyPass({file:id+".rs"},(src,gen)=>{
            const renamed=gen(src.replaceAll("offset_i64","寬位移").replaceAll("get_addr","取址").replaceAll("PointerBase","基底")
                .replaceAll("not representable","超出範圍🦀"));
            expect(renamed).toContain("export type 基底");
            expect(renamed).toContain("this.寬位移(");
            expect(renamed).toContain("取址(");
            expect(renamed).toContain("超出範圍🦀");
            for(const [from,to] of [
                ["stack_addr","stack_store"],["iadd_imm_s","iadd_imm_u"],["Stack(StackSlot)","Stack(Value)"],
                ["self.offset_i64","self.offset_value"],["checked_add","wrapping_add"],["Align","Size"],
                ["Offset32::new(0)","Offset32::new(1)"],[".store(flags, value"," .store(value, flags"],
            ]){expect(src).toContain(from);expect(()=>gen(src.replace(from,to)),from).toThrow();}
        },resolve(root,"../rust/library"),await memoryDeps(dir));
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("displacements narrow before addition and i64 overflow retains the original error",()=>{
    const fx=new Memory(),p=Pointer.new(7);
    const neg=Offset32.new(-2147483648),pos=Offset32.new(2147483647);
    expect(neg.try_add_i64(2147483648n)).toBeNull();
    expect(pos.try_add_i64(-2147483648n)?.into()).toBe(-1n);
    expect(()=>Offset32.new(2147483648)).toThrow();
    expect(()=>p.offset(fx,pos).offset_i64(fx,9223372036854775807n)).toThrow("self.offset (2147483647) + extra_offset (9223372036854775807) not representable in i64");
    expect(()=>p.offset(fx,neg).offset_i64(fx,-9223372036854775808n)).toThrow("not representable");
    const d=Pointer.dangling({bytes(){return 8n;}});
    expect(()=>d.load(fx,32,flags)).toThrow();
    expect(()=>d.store(fx,0,flags)).toThrow();
    expect(fx.code).toEqual([]);
    expect(similarity(read(join(root,"compiler",id+".rs")),read(join(output,id+".ts")))).toBeGreaterThanOrEqual(.6);
});
test("loads, stores, direct and widened pointer arithmetic agree in JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-memory-native-"));
    try{
        for(const name of [id+".ts",id+".api.ts"]){
            const {causes,log}=auditProbe(dir,join(output,name));expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"clif-address-aot.ts"),expected=run();
        expect(expected).toBe("imm 0 -5;stack 64 17 7;const 64 16;read 64 8 17 7;store 4 0 -5;load 32 0 -5;write 64 6 17 7;add 0 19;imm 8 -5;stack 64 17 7;add 10 20;const 64 16;add 12 21;imm 13 3;imm 0 2147483643;stack 64 17 0;imm 16 2147483654;const 64 16;imm 18 -9223372036854775805");
        const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
