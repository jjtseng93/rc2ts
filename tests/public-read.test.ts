import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {allocationGrammar} from "../src/allocation-read";
import {visitorSource} from "../src/visitor-source";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {Read} from "../src/public-read";
import {buildProbe} from "./native-audit";
import {Layout,setup} from "./machine-aot";
import {TLV} from "../output/rustc_public/src/compiler_interface.TLV";
import {Endian,MachineInfo} from "../output/rustc_public/src/target";
import {AllocId,GlobalAlloc,read_target_int,read_target_uint} from "../output/rustc_public/src/mir/alloc";
import {AllocId as Indexed} from "../output/rustc_public/src/mir/alloc.indices";
import {DefId,Ty} from "../output/rustc_public/src/lib.indices";
import {InstanceDef} from "../output/rustc_public/src/mir/mono.indices";

const root=join(import.meta.dir,"..");
const source=readFileSync(join(root,"compiler/rustc_public/src/mir/alloc.rs"),"utf8");
const code=readFileSync(join(root,"output/rustc_public/src/mir/alloc.ts"),"utf8");

test("checked allocation enum and reader grammar retain operand identities, byte order and both slice bounds",()=>{
    expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
    const parse=(rs:string)=>visitorSource(rustTokens(rs,true),allocationGrammar).readers;
    for(const reader of parse(source))expect(code).toContain(reader.code);
    const changed=parse(source.replaceAll("read_target_int","讀取"));
    expect(changed[1].code).toContain("function 讀取(");
    for(const [before,after] of [
        ["impl From<AllocId>","impl From<Ty>"],["cx.global_alloc(value)","cx.global_alloc(AllocId(0))"],
        ["TypeId { ty: Ty }","TypeId { ty: Ty, id: usize }"],["GlobalAlloc {","GlobalAlloc { Bad,"],
        ["..bytes.len()","..bytes.len()-1"],["16 - bytes.len()","bytes.len()"],["read_exact","read"],
        ["from_be_bytes","from_le_bytes"],["size_of::<i128>","size_of::<i64>"],["buf[16","buf[8"],
    ]){
        expect(source).toContain(before);
        expect(()=>parse(source.replace(before,after))).toThrow();
    }
});

test("all byte widths match unsigned zero-fill and signed 128-bit interpretation",()=>{
    for(const order of [Endian.Little,Endian.Big]){
        TLV.set(setup(new Layout(order,64n)),()=>{
            for(let size=0;size<=16;size++){
                const raw=Uint8Array.from({length:size+2},(_,i)=>255-i);
                const data=raw.subarray(1,size+1),original=data.slice(),input=new Read(data);
                const u=(order===Endian.Little?data.toReversed():data).reduce((a,b)=>a*256n+BigInt(b),0n);
                expect(read_target_uint(input)).toMatchObject({ok:true,value:u});
                expect(read_target_int(input)).toMatchObject({ok:true,value:BigInt.asIntN(128,u)});
                expect(data).toEqual(original);
            }
            for(const f of [read_target_int,read_target_uint])expect(()=>f(new Read(new Uint8Array(17)))).toThrow(RangeError);
            expect(MachineInfo.target_endianness()).toBe(order);
        });
    }
    expect(()=>read_target_uint(new Read(new Uint8Array()))).toThrow();
});

test("query methods share generated indices, release borrows on failure and retain every payload",()=>{
    expect(AllocId).toBe(Indexed);
    const d=new Layout(Endian.Big,32n);
    d.globals.push(
        new GlobalAlloc({kind:"Function",fields:{kind:"Intrinsic",def:InstanceDef.to_val(0)}}),
        new GlobalAlloc({kind:"Static",fields:{_0:DefId.to_val(2)}}),
        new GlobalAlloc({kind:"Memory",fields:{bytes:[0,null],align:8n,provenance:{ptrs:[]},mutability:"Not"}}),
        new GlobalAlloc({kind:"VTable",fields:[Ty.to_val(7),null]}),
    );
    TLV.set(setup(d),()=>{
        expect(()=>GlobalAlloc.from(DefId.to_val(0))).toThrow("invalid id");
        expect(()=>GlobalAlloc.from(AllocId.to_val(50))).toThrow("missing global");
        expect(()=>d.globals[3].vtable_allocation()).toThrow("missing vtable");
        d.vtables.set(7n,new Map([[null,3]]));
        for(let i=0;i<d.globals.length;i++){
            const value=GlobalAlloc.from(Indexed.to_val(i));
            expect(value).toBe(d.globals[i]);
            const index=value.vtable_allocation();
            if(i===3)expect(index&&Indexed.to_index(index)).toBe(i);
            else expect(index).toBeNull();
        }
    });
    expect(()=>GlobalAlloc.from(Indexed.to_val(0))).toThrow();
});

test("mixed allocation, serialization and machine calls run in JIT and native AOT",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-alloc-"));
    try{
        const entry=join(import.meta.dir,"public-read-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toBe("");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
