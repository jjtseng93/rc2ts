import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import "../src/compat";
import {buildProbe} from "./native-audit";

test("integer powers accept u32 exponents and keep exact JS integers",()=>{
  expect((2).pow(3)).toBe(8);
  expect((-2).pow(3)).toBe(-8);
  expect((-2).pow(4)).toBe(16);
  expect((0).pow(0)).toBe(1);
  expect((-0).pow(3)).toBe(0);
  expect((-1).pow(0xffff_ffff)).toBe(-1);
  expect((2).pow(52)).toBe(2**52);
  expect(()=>(2).pow(53)).toThrow(RangeError);
  for (const n of [NaN,Infinity,2.5,Number.MAX_SAFE_INTEGER+1])
    expect(()=>n.pow(2)).toThrow(RangeError);
  for (const n of [-1,NaN,1.5,Infinity,0x1_0000_0000])
    expect(()=>(2).pow(n)).toThrow(RangeError);
});

test("float powers distinguish signed integer exponents from floating exponents",()=>{
  expect((2).powi(-2)).toBe(0.25);
  expect((-0).powi(-3)).toBe(-Infinity);
  expect((-0).powi(3)).toBe(-0);
  expect((-1).powi(-0x8000_0000)).toBe(1);
  expect((-1).powi(0x7fff_ffff)).toBe(-1);
  expect(NaN.powi(0)).toBe(1);
  for (const n of [NaN,1.5,Infinity,-0x8000_0001,0x8000_0000])
    expect(()=>(2).powi(n)).toThrow(RangeError);
  expect((9).powf(0.5)).toBe(3);
  expect((-1).powf(0.5)).toBeNaN();
  expect((1).powf(NaN)).toBe(1);
  expect(NaN.powf(0)).toBe(1);
  expect((-1).powf(Infinity)).toBe(1);
  expect((-1).powf(-Infinity)).toBe(1);
});

const compat=resolve(import.meta.dir,"../src/compat.ts");
test("numeric methods are non-enumerable and coexist with host prototypes",()=>{
  for (const key of ["pow","powi","powf"]){
    const desc=Object.getOwnPropertyDescriptor(Number.prototype,key)!;
    expect(desc.enumerable).toBeFalse();
    expect(desc.writable && desc.configurable).toBeTrue();
    expect(()=>desc.value.call("2",3)).toThrow(TypeError);
  }
  // Isolate these two host configurations from the test runner's realm.
  for (const [before,after] of [
    ['Object.defineProperty(Number.prototype,"pow",{value:()=>42});','(2).pow(3)===42 && (2).powi(-2)===0.25'],
    ['Object.freeze(Number.prototype);','!Reflect.has(Number.prototype,"pow")'],
  ]){
    const code=before+'await import('+JSON.stringify(compat)+'); if(!('+after+')) throw Error("prototype changed");';
    const child=Bun.spawnSync([process.execPath,"-e",code]);
    if(child.exitCode!==0)throw Error(child.stderr.toString());
  }
});

test("compat installs the extensions without AOT causes and direct calls run in a compiled executable",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-powers-"));
  try {
    expect(buildProbe(cwd,compat,null).causes).toBe(0);
    const file=join(cwd,"probe.ts");
    await Bun.write(file,'import '+JSON.stringify(compat)+';\n'+
      'console.log("%s %s %s", (2).pow(3), (2).powi(-2), (9).powf(0.5));');
    // Bun can still report dynamic lookup at each prototype call. This
    // probe checks runtime compatibility independently of the output gate.
    const {probe}=buildProbe(cwd,file,null);
    const run=Bun.spawnSync([probe]);
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toBe("8 0.25 3\n");
  } finally {rmSync(cwd,{recursive:true,force:true});}
},30000);
