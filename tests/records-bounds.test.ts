import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {rustTokens} from "../src/rust";
import {receiverModule} from "../src/receiver-module";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

// Exercise the actual accessor traits and ABI parameter signatures with a
// shorter implementation body. Use a crate scope importing both traits.
const src=resolve("compiler"),base=join(src,"rustc_target/src/callconv");
const seed=readFileSync(join(base,"m68k.rs"),"utf8");
const start=seed.indexOf("fn classify_ret"),end=seed.indexOf("fn classify_arg");
const required="HasDataLayout + HasTargetSpec";
const sample=("use crate::spec::HasTargetSpec;\n"+seed.slice(0,start)+seed.slice(end)+
  "\n// 後置函式 🌱\n"+seed.slice(start,end)).replace("CanonAbi,","CanonAbi, HasDataLayout,")
  .replaceAll("+ Copy,","+ Copy,\n    C: "+required+",").replaceAll("M64KCallConv","ExampleConv");

test("move no free functions across impl and check every extra where predicate",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-receiver-bounds-")),out=join(dir,"output");
  try{
    const index=moduleIndex(src,out),file=join(base,"arm.rs"),dest=index.target(file);
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(rs:string)=>receiverModule(rustTokens(rs,true),resolver.recordIndex!)!;
    const ts=run(sample);
    expect(similarity(sample,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("C extends HasDataLayout & HasTargetSpec");
    expect(ts.indexOf("function classify_arg")).toBeLessThan(ts.indexOf("class ExampleConv"));
    expect(ts.indexOf("function classify_ret")).toBeGreaterThan(ts.indexOf("class ExampleConv"));
    expect(ts).toContain("// 後置函式 🌱\nfunction classify_ret");
    await Bun.write(dest,ts);
    await index.writePaths(new Map([[file,ts]]));
    const settings=join(out,"tsconfig.json");
    const paths=JSON.parse(readFileSync(settings,"utf8")).compilerOptions.paths;
    // The trait now shares its source module with the projected Target.
    const spec="@/rustc_target/spec";
    expect(ts).toContain('import { HasTargetSpec } from "'+spec+'";');
    const layout=readFileSync(join(out,paths[spec][0]),"utf8");
    expect(layout).toContain("export interface HasTargetSpec {");
    expect(layout).toContain("target_spec(this: this): Target;");
    const entry=join(out,"probe.ts");
    await Bun.write(entry,`
import {ExampleConv} from "./rustc_target/src/callconv/arm";
import type {CanonAbi} from "types/rustc_abi/canon_abi";
import type {ArgAbi} from "./rustc_target/src/callconv";
const cx={data_layout():never {throw Error("unused");},target_spec():never {throw Error("unused");}};
const unit=ExampleConv.new<unknown,never,typeof cx>(cx,{} as CanonAbi,false);
const events:string[]=[];
const arg={
    layout:{
        is_aggregate(){events.push("a");return false;},
        is_sized(){return true;},
        pass_indirectly_in_non_rustic_abis(){return false;}
    },
    extend_integer_width_to(bits:bigint){events.push(String(bits));}
};
const value=arg as unknown as ArgAbi<unknown,never>;
unit.compute_ret_abi(cx,value);
unit.compute_arg_abi(cx,value,false);
console.log(events.join(","));
`);
    const {probe,causes,log}=buildProbe(dir,entry,settings);
    expect(causes,log).toBe(0);
    for(const args of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(args);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString()).toBe("a,32,a,32\n");
    }
    // A helper may need a subset of the caller's requirements.
    expect(run(sample.replace(required,"HasTargetSpec"))).toContain("C extends HasTargetSpec");
    expect(run(sample.replace(required,"HasTargetSpec + HasDataLayout"))).toContain("C extends HasTargetSpec & HasDataLayout");
    const i=sample.lastIndexOf(required);
    for(const missing of ["HasDataLayout","HasTargetSpec","HasTargetSpec + HasTargetSpec","Unknown","CanonAbi"]){
      expect(()=>run(sample.slice(0,i)+sample.slice(i).replace(required,missing))).toThrow();
    }
    expect(()=>run(sample.replaceAll(" + Copy",""))).toThrow();
    expect(()=>run(sample.replace(" + Copy"," + Copy + Copy"))).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
