import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {format,insert,is_digit,str} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),dir="rustc_data_structures/src/thousands/";
const original=(id:string)=>readFileSync(join(root,"compiler",dir+id+".rs"),"utf8");
const result=(id:string)=>readFileSync(join(root,"output",dir+id+".ts"),"utf8");

test("the upstream module and all its tests preserve calls, comments and their raw score",()=>{
  for(const id of ["mod","tests"]){
    const before=original(id),after=result(id);
    expect(similarity(before,after)).toBeGreaterThanOrEqual(.6);
    for(const line of before.match(/^ *\/\/.*$/gm)??[])expect(after).toContain(line.trim());
  }
  const before=original("tests"),after=result("tests");
  expect(after.match(/\bassert_eq\(/g)).toHaveLength(before.match(/assert_eq!/g)!.length);
  for(const declaration of before.matchAll(/#\[test\]\s*fn (\w+)/g)){
    expect(after).toContain("export function "+declaration[1]+"()");
    expect(after).toContain("    "+declaration[1]+"();");
  }
  expect(result("mod")).toContain("while (i > start + 3)");
  expect(result("mod")).toContain("find(is_digit(10), false)");
  expect(after).toContain('from "./mod"');
});

test("UTF-8 offsets are relative to the slice, even with adjacent non-ASCII scalars",()=>{
  const sample="🦀中文e\u0301👩🏽‍💻";
  let index=0;
  for(const ch of sample){
    expect(insert(sample,index,"🫐")).toBe(Buffer.from(sample).subarray(0,index).toString()+"🫐"+str(sample,index).chars().as_str());
    for(let j=1;j<Buffer.byteLength(ch);j++){
      expect(()=>insert(sample,index+j,"x")).toThrow("boundary");
      expect(()=>str(sample,index+j)).toThrow("boundary");
    }
    index+=Buffer.byteLength(ch);
  }
  expect(insert(sample,index,"!")).toBe(sample+"!");
  for(const i of [-1,index+1,1.5,Infinity,NaN])expect(()=>insert(sample,i,"a")).toThrow();
  for(const c of ["","ab","\ud800","🏳️‍🌈"])expect(()=>insert("a",0,c)).toThrow();
  expect(str("📫你🦀7",4).find(is_digit(10))).toBe(7);
  expect(str("123４5").find(is_digit(10),false)).toBe(3);
  expect(str("fF0a").find(is_digit(16),false)).toBeNull();
  expect(str("g0").find(is_digit(16))).toBe(1);
  expect(str("").find(is_digit(1))).toBeNull();
  for(const radix of [1,37])expect(()=>str("A").find(is_digit(radix))).toThrow();
});

test("decimal rounding keeps ties to even, signs, precision and full integer digits",()=>{
  for(let precision=0;precision<=6;precision++){
    const pattern="{n:."+precision+"}";
    for(let k=-63;k<=63;k+=2){
      // These binary fractions are exact decimal half-way cases.
      const n=k/2**(precision+1),numerator=Math.abs(k)*5**precision;
      const even=Math.floor(numerator/2)+Number(numerator%4===3);
      expect(format(pattern,n)).toBe((k<0?"-":"")+(even/10**precision).toFixed(precision));
    }
  }
  expect(format("{price:.2}",1.005)).toBe("1.00");
  expect(format("{price:.1}",1.2500000000000002)).toBe("1.3");
  expect(format("{n:.0}",1.23e26)).toBe(BigInt(1.23e26).toString());
  expect(()=>format("{n}",2**53)).toThrow();
});

test("JIT and AOT execute the original assertions and preserve rounded and UTF-8 output",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-format-"));
  try{
    const entry=join(import.meta.dir,"records-format-aot.ts");
    const {probe,causes,log}=buildProbe(tmp,entry);
    expect(causes,log).toBe(0);
    const rows=["1_000_000 -1_234 -9_876_543🧑🏽‍🔧","1.2 1.25","1.8 1.75","-1.2 -1.25","-0.0 -0.00",
      "0.1 0.12","1.4 1.38","1_000_000_000_000_000_000_000.0 1000000000000000000000.00",
      "NaN NaN","inf inf","-inf -inf","-0.0 -0.00","7 📳🍏a"];
    for(const cmd of [[process.execPath,entry],[probe]]){
      const child=Bun.spawnSync(cmd,{cwd:tmp});
      expect(child.exitCode,child.stderr.toString()).toBe(0);
      expect(child.stdout.toString()).toBe(rows.join("\n")+"\n");
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60_000);

const sample=`
#[cfg(test)] mod checks;
fn decimal(n: f64) -> String { format!("{n:.2}") }
fn unused(n: isize) -> String { format!("{n}") }
`;
const simple=`use super::decimal as show;
#[test]
fn cents() {
    // 中文註解 🪙
    assert_eq!("1.12", show(1.125f64));
    assert_eq!(show(-0.125), "-0.12");
}`;

async function project(child:string,parent=sample,change?:(code:string)=>string){
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-format-unit-"));
  try{
    const root=join(temp,"tree"),out=join(temp,"out"),lib=join(root,"demo/src/lib.rs"),tests=join(root,"demo/src/checks.rs");
    await Bun.write(join(root,"demo/Cargo.toml"),'[package]\nname="demo"\nedition="2024"\n');
    await Bun.write(lib,parent);
    await Bun.write(tests,child);
    const index=moduleIndex(root,out,undefined,undefined,undefined,undefined,undefined,undefined,undefined,{tests:true});
    const provider=index.target(lib),entry=index.target(tests);
    const mod=translate(parent,provider,index.resolver(lib,provider,()=>undefined,true));
    const code=translate(child,entry,index.resolver(tests,entry,f=>f===lib?(change?change(mod):mod):undefined,true));
    return {mod,code};
  }finally{rmSync(temp,{recursive:true,force:true});}
}

test("cfg(test) resolves glob and renamed imports and validates the emitted provider",async()=>{
  const {mod,code}=await project(simple);
  expect(mod).toContain("export function decimal");
  expect(mod).not.toContain("export function unused");
  expect(code).toContain("import { decimal as show }");
  expect(code).toContain("// 中文註解 🪙");
  const glob=simple.replace("decimal as show","*").replaceAll("show(","decimal(");
  expect((await project(glob)).code).toContain("import { decimal }");
  await expect(project(simple,sample,s=>s.replace("export function","function"))).rejects.toThrow();
  await expect(project(simple,sample,s=>s.replace("n: f64","n: usize"))).rejects.toThrow();
  const other=sample.replace("fn decimal",'#[cfg(test)] fn decimal(n:f64) -> String { format!("{n:.0}") } #[cfg(not(test))] fn decimal');
  await expect(project(simple,other)).rejects.toThrow();
  for(const change of ["show(1usize)","show(1)","show(1.25,0.0)","show()","undefined(0.2)"])
    await expect(project(simple.replace("show(1.125f64)",change))).rejects.toThrow();
  for(const attr of ["ignore","should_panic","bench","test"])
    await expect(project(simple.replace("#[test]","#[test]\n#["+attr+"]"))).rejects.toThrow();
  expect(()=>translate(simple)).toThrow();
});

test("an assertion with the wrong result fails only on invocation under JIT and native AOT",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-format-wrong-"));
  try{
    // Keep the unchanged imports. An absolute copy uses the production paths.
    await Bun.write(join(temp,"mod.ts"),result("mod"));
    const bad=join(temp,"wrong.ts"),other=join(temp,"load.ts");
    await Bun.write(bad,result("tests").replace('assert_eq("",','assert_eq("wrong",'));
    await Bun.write(other,'import "./wrong"; console.log("loaded");');
    for(const [entry,exit] of [[bad,1],[other,0]] as const){
      const {probe,causes,log}=buildProbe(temp,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+join(root,"output/tsconfig.json"),entry],[probe]]){
        const proc=Bun.spawnSync(cmd,{cwd:temp});
        expect(proc.exitCode,proc.stderr.toString()).toBe(exit);
        if(exit)expect(proc.stderr.toString()).toContain("assertion failed");
        else expect(proc.stdout.toString()).toBe("loaded\n");
      }
      rmSync(probe);
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},60_000);
