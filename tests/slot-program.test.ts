import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {Slot,i128} from "../src/host-api";
import {wordProgram} from "../src/host-word-program";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_gcc/tests/run/saturating_i128_underaligned";
const source=readFileSync(join(root,"compiler",id+".rs"),"utf8");
test("packed, offset and over-aligned records load all 128 bits from their backing bytes",()=>{
  const Packed=Slot.packed(17,1),Aligned=Slot.aligned(32);
  for(const n of [i128.MIN,i128.MAX,0n,1n,-1n,-(1n<<64n),0x123456789abcdef123456789abcdefn]){
    const p=Packed(255,n),a=Aligned(n),bytes=Slot.to_ne_bytes(n),raw=Slot.zero(18);
    expect(p.data.length).toBe(17);
    expect(p.data[0]).toBe(255);
    expect(p.offset).toBe(1);
    expect(p.alignment).toBe(1);
    expect(a.data.length).toBe(32);
    expect(a.offset).toBe(0);
    expect(a.alignment).toBe(32);
    expect(a.data.slice(0,16)).toEqual(bytes.data);
    expect(p.data.slice(1)).toEqual(bytes.data);
    raw.slice(2).copy_from_slice(bytes);
    expect(raw.as_ptr().add(2).cast(i128).read_unaligned().n).toBe(n);
    expect(a.value.n).toBe(n);
    expect(p.value.n).toBe(n);
    a.data.fill(0);
    p.data.fill(255,1);
    expect(a.value.n).toBe(0n);
    expect(p.value.n).toBe(-1n);
  }
  expect(()=>Slot.aligned(31)).toThrow();
  expect(()=>Slot.zero(16).add(1).read_unaligned()).toThrow();
  expect(()=>Slot.zero(17).copy_from_slice(Slot.zero(16))).toThrow();
});

test("selected widths, loads and typed macro arguments are validated before execution",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-layout-"));
  try{
    const entry="output/"+id+".ts",ts=readFileSync(join(root,entry),"utf8");
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
    const out=join(cwd,"out"),input=join(cwd,"src"),file=join(input,"fields.rs");
    const other=source.replaceAll("value","counter").replaceAll("Packed","BytePrefix")
      .replaceAll("align(32)","align(64)").replaceAll("packed intrinsic","整數 🧮")
      .replaceAll("u8; 17","u8; 18").replace("[0; 17]","[0; 18]").replace("bytes[1..]","bytes[2..]").replaceAll(".add(1)",".add(2)");
    await Bun.write(file,other);
    const cfg=hostCfg(),index=moduleIndex(input,out,cfg,new Map(),undefined,[],new Map(),new Map(),new Map(),{roots:["fields.rs"]});
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const run=(text:string)=>wordProgram(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver.recordIndex!,cfg);
    const otherTs=translate(other,target,resolver);
    for(const text of ["Slot.aligned(64)","BytePrefix(0, counter)","整數 🧮","add(2).cast(i128)"])expect(otherTs).toContain(text);
    for(const [a,b] of [
      ["align(64)","align(48)"],["cast::<i128>","cast::<u128>"],[".add(2)",".add(3)"],
      ["x.counter.saturating_add(rhs)","x as *const _ as usize as i128"],
      ["x.counter.saturating_sub(rhs)","&x.counter as *const i128 as i128"],
      ["x.counter","x._pad"],["_pad: 0","_pad: 256"],["bytes[2..]","bytes[1..]"],
      ["to_packed, add_packed","to_bytes, add_packed"],["intrinsics::saturating_sub","intrinsics::unknown"],
      ["{lhs}.saturating_add","{invalid}.saturating_add"],["i128::MAX, 1","i128::MAX, 1u128"],
      ["0; 18","1; 18"],["u8; 16","u8; 18"],["repr(C, packed)","repr(C)"]
    ]){
      expect(other).toContain(a);
      expect(run(other.replace(a,b)),b).toBeUndefined();
    }
    await Bun.write(target,otherTs);
    await index.writePaths(new Map([[file,otherTs]]));
    for(const [path,config] of [[entry,"output/tsconfig.json"],[target,join(out,"tsconfig.json")]]){
      const {probe,causes,log}=buildProbe(cwd,path,config);
      expect(causes,log).toBe(0);
      for(const argv of [[process.execPath,resolve(root,path)],[probe]]){
        const child=Bun.spawnSync(argv,{cwd});
        expect(child.exitCode,child.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);
