import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {memoryDeps} from "./clif-memory-fixture";
import {Argument,ObjectCode,run} from "./clif-vtables-aot";
import {run as pointers} from "./clif-address-aot";
import {Pair} from "../src/compat";
import {BackendRepr,Mutability} from "../output/rustc_codegen_cranelift/src/vtable.api";
import {get_ptr_and_method_ref} from "../output/rustc_codegen_cranelift/src/vtable";
import {Pointer} from "../output/rustc_codegen_cranelift/src/pointer";
import {data_id_for_alloc_id} from "../output/rustc_codegen_cranelift/src/constant.vtable";

const root=resolve(import.meta.dir,".."),prefix="rustc_codegen_cranelift/src/",id=prefix+"vtable";
const compiler=join(root,"compiler"),output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");

test("typed table access and load flags use the linked Cranelift instruction generator",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-tables-"));
    try{
        await verifyPass({file:id+".rs"},(src,gen)=>{
            const code=gen(src.replaceAll("vtable_memflags","唯讀").replaceAll("drop_fn_of_obj","釋放").replace('"vtable"','"🦀"'));
            expect(code).toContain("export function 釋放");
            expect(code).toContain("唯讀()");
            expect(code).toContain("🦀");
            for(const [from,to] of [
                ["set_readonly(true)","set_readonly(false)"],["COMMON_VTABLE_ENTRIES_SIZE","UNDECLARED"],
                ["usize_size) as i32","usize_size) as u32"],["load_scalar_pair","load_scalar"],
                ["try_to_ptr","to_ptr"],[".enabled()",".is_some()"],["arg.value_field(fx, idx)","arg.value_field(fx, 0)"],
            ]){
                expect(src).toContain(from);
                expect(()=>gen(src.replace(from,to)),from).toThrow();
            }
        },resolve(root,"../rust/library"),await memoryDeps(dir));
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("slot and allocation projections count their actual inputs",()=>{
    const mid="rustc_middle/src/ty/vtable";
    const slots=read(join(compiler,mid+".rs")).split("\n").filter(x=>x.startsWith("pub const COMMON_VTABLE_ENTRIES_"));
    expect(slots).toHaveLength(3);
    expect(similarity(slots.join("\n"),read(join(output,mid+".entries.ts")))).toBeGreaterThanOrEqual(.6);
    const src=read(join(compiler,prefix+"constant.rs"));
    const uses="use cranelift_module::*; use rustc_middle::mir::interpret::AllocId; use rustc_middle::ty::ExistentialTraitRef; use crate::prelude::*;";
    const struct=src.slice(src.indexOf("pub(crate) struct ConstantCx"),src.indexOf("pub(crate) fn finalize"))+"}";
    const functions=src.slice(src.indexOf("pub(crate) fn data_id_for_alloc_id"),src.indexOf("pub(crate) fn pointer_for_anonymous_str"));
    expect(similarity(uses+struct+functions,read(join(output,prefix+"constant.vtable.ts")))).toBeGreaterThanOrEqual(.6);
});

test("failed declarations are not memoized, repeated IDs are queued and not redefined",()=>{
    const fx=new ObjectCode(),cx=fx.constants_cx,key=0xffffffffffffffffn;
    fx.fail=true;
    expect(()=>data_id_for_alloc_id(cx,fx,key,Mutability.Mut)).toThrow("declaration");
    fx.fail=false;
    expect(data_id_for_alloc_id(cx,fx,key,Mutability.Not)).toBe(1);
    expect(data_id_for_alloc_id(cx,fx,key,Mutability.Mut)).toBe(1);
    expect(fx.declarations).toEqual([true,false]);
    expect(cx.todo.map(it=>it.v0)).toEqual([key,key,key]);
});

test("invalid unsized receiver and absent metadata stop before the load",()=>{
    const fx=new ObjectCode(),arg=new Argument(BackendRepr.Scalar);
    expect(()=>get_ptr_and_method_ref(fx,arg,1n)).toThrow("not exactly one non-1-ZST field");
    arg.backend_repr=BackendRepr.Memory;
    arg.addr=null;
    expect(()=>get_ptr_and_method_ref(fx,arg,1n)).toThrow("unwrap");
    arg.addr=new Pair(Pointer.stack_slot(0),null);
    expect(()=>get_ptr_and_method_ref(fx,arg,1n)).toThrow("unwrap");
    expect(fx.offsets).toEqual([]);
});

test("indirect loads, symbol allocation and pointer operations in JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-table-native-"));
    try{
        for(const name of [id+".ts",id+".api.ts",prefix+"constant.vtable.ts","rustc_middle/src/ty/vtable.entries.ts"]){
            const {causes,log}=auditProbe(dir,join(output,name));expect(causes,log).toBe(0);
        }
        const expected=run();
        expect(expected).toBe("0,8,16,24,-8,0/false,false,true/7=vtable,8=vtable/1152921504606846977,1152921504606846977,1152921504606846978,17");
        for(const mixed of [false,true]){
            const entry=join(import.meta.dir,mixed?"clif-vtables-mixed-aot.ts":"clif-vtables-aot.ts");
            const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
            for(const cmd of [[process.execPath,entry],[probe]]){
                const result=Bun.spawnSync(cmd,{cwd:dir});
                expect(result.exitCode,result.stderr.toString()).toBe(0);
                expect(result.stdout.toString().trim()).toBe(mixed?expected+" "+pointers():expected);
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);
