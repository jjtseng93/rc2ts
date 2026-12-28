import {expect,test} from "bun:test";
import {dlopen,FFIType} from "bun:ffi";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {CMP_RESULT_TY,register_functions_for_jit} from "../output/rustc_codegen_cranelift/src/compiler_builtins";
import {JITBuilder,type LinkedSymbol} from "../src/host-jit";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),path="rustc_codegen_cranelift/src/compiler_builtins";
const rust=readFileSync(join(root,"compiler",path+".rs"),"utf8");
const ts=readFileSync(join(root,"output",path+".ts"),"utf8");
// For these Unix cfgs every declaration in the upstream invocation is active.
const list=Array.from(rust.slice(rust.lastIndexOf("register_functions_for_jit;"))
  .matchAll(/^\s*fn (\w+)\(([^)]*)\) -> ([^;]+);/gm),([,name,args,result],i):LinkedSymbol=>({
    name,abi:"C",address:BigInt(i+1),
    signature:("("+args+")->"+result).replaceAll("size_t","usize").replaceAll("CmpResult",CMP_RESULT_TY.code===0x76?"i32":"isize"),
  }));

function mathLibrary(){
  const defs={sin:{args:[FFIType.f64],returns:FFIType.f64}} as const;
  for(const path of ["libm.so.6","libm.so","/usr/lib/libSystem.B.dylib"]){
    try{return dlopen(path,defs);}catch{}
  }
  throw Error("missing libm");
}

test("link every C symbol in declaration order, including a live process-local libm address",()=>{
  expect(similarity(rust,ts)).toBeGreaterThanOrEqual(.6);
  expect([0x76,0x77]).toContain(CMP_RESULT_TY.code);
  expect(list.length).toBe(98);
  const lib=mathLibrary();
  try{
    const ptr=Reflect.get(lib.symbols.sin,"ptr");
    if(typeof ptr!=="number")throw Error("missing C address");
    expect(Number.isSafeInteger(ptr)).toBeTrue();
    const symbols=list.toReversed().map(s=>s.name==="sin"?{...s,address:BigInt(ptr)}:s);
    const builder=new JITBuilder(symbols);
    register_functions_for_jit(builder);
    expect(builder.names()).toEqual(list.map(s=>s.name));
    expect(builder.address("sin")).toBe(BigInt(ptr));
    expect(lib.symbols.sin(0)).toBe(0);
    expect(builder.symbol("sin",1n)).toBe(builder);
    expect(builder.address("sin")).toBe(1n);
  }finally{lib.close();}
});

test("unavailable or incompatible definitions do not install a partial table",()=>{
  for(const abi of ["Rust","system","C-unwind"])
    expect(()=>new JITBuilder([{...list[0],abi}])).toThrow("invalid C symbol");
  for(const address of [0n,-1n,1n<<64n])
    expect(()=>new JITBuilder([{...list[0],address}])).toThrow("invalid C symbol");
  expect(()=>new JITBuilder([...list,list[0]])).toThrow("duplicate");
  const missing=new JITBuilder(list.slice(0,-1));
  expect(()=>register_functions_for_jit(missing)).toThrow("missing C symbol");
  expect(missing.names()).toEqual([]);
  const wrong=[
    ["__muloti4","(oflow:&mut i32,n:i128,d:i128)->i128"],
    ["__muloti4","(n:i128,d:i128,oflow:*const i32)->i128"],
    ["__muloti4","(n:i128,n:i128,oflow:&mut i32)->i128"],
    ["sin","(f:f64)"],["sin","(f:f64)->f80"],["sin","(f:f64)->u64"],
    ["sin","(f:f64,)->f64"],["malloc","(size:usize)->c_void"],
    ["malloc","(size:usize)->** c_void"],["free","(p:*mut c_void)->() trailing"],
  ];
  for(const [name,signature] of wrong){
    const builder=new JITBuilder(list.map(s=>s.name===name?{...s,signature}:s));
    expect(()=>register_functions_for_jit(builder),signature).toThrow();
    expect(builder.names()).toEqual([]);
  }
});

test("JIT and native register the same full 64-bit symbol table, or fail before registration",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-jit-"));
  try{
    const entry="tests/jit-builtins-aot.ts",built=buildProbe(tmp,entry);
    expect(built.causes,built.log.slice(-1200)).toBe(0);
    const args=list.map(s=>s.name+s.signature);
    const expected=[CMP_RESULT_TY.code,...list.map(({name},i)=>name+"="+(0xf000_0000_0000_0000n+BigInt(i)))].join("\n")+"\n";
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[built.probe]]){
      const ok=Bun.spawnSync([...cmd,...args],{cwd:root});
      expect(ok.exitCode,ok.stderr.toString()).toBe(0);
      expect(ok.stdout.toString()).toBe(expected);
      for(const bad of [args.slice(0,-1),args.map(a=>a.replace("->f64","->i64"))]){
        const run=Bun.spawnSync([...cmd,...bad],{cwd:root});
        expect(run.exitCode).not.toBe(0);
        expect(run.stdout.toString()).toBe("");
      }
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60000);
