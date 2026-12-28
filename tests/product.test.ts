import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {hostCfg,rustTokens} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {recordDeclarations} from "../src/record-index";
import {scalarProduct} from "../src/receiver-product";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";
import {Reg} from "../output/rustc_abi/src/callconv/reg";
import {Reg as Projected,Size,Align,type TargetDataLayout} from "../output/rustc_abi/src/lib.receivers";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output/rustc_abi/src");
test("standalone factories resolve the same scalar classes as imported factories",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-product-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_abi/src/callconv/reg.rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,hostCfg("arm64"),await deriveRegistration(dir),"../rust/library",[],undefined,undefined,undefined,targets);
    const entry=index.target(file),r=index.resolver(file,entry,()=>undefined,true);
    const ts=translate(source,entry,r);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
    expect(readFileSync(join(out,"callconv/reg.ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const ctx=r.recordIndex!(),orig=ctx.scope,original=orig.source().tokens;
    function changed(from:string,to:string){
      const text=original.join(" ").replaceAll(from,to);
      expect(text).not.toBe(original.join(" "));
      const tokens=rustTokens(text),data=recordDeclarations(tokens);
      const scope:typeof orig={...orig,source:()=>data,find(path){
        const b=orig.find(path);
        return b?.owner===orig?{...b,owner:scope}:b;
      }};
      return scalarProduct(tokens,()=>({...ctx,scope}));
    }
    expect(changed("scratch_align","alignment")).toContain("alignment<C");
    expect(changed("i32_align","i64_align")).toContain("[17, 32, dl.i64_align]");
    for(const [from,to] of [
      ["i64_align","unknown"],["17 .. = 32","16 .. = 32"],["size . bits","size . bytes_usize"],
      ["65 .. = 128","65 .. = 9007199254740992"],["rust_vector_align","obj_size_bound"],
      ["PpcF128 => dl","Float => dl"],["data_layout","invalid"],["derive ( StableHash","derive ( Bogus"],
      ["hint_vector_elem : Primitive :: Int","hint_vector_elem : Primitive :: Float"]
    ])expect(()=>changed(from,to),from).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("macro names, width ranges, fresh constructor results and unsupported widths",()=>{
  const dl={i16_align:Align.FOUR,i32_align:Align.EIGHT,i64_align:Align.MAX,i128_align:Align.FOUR} as TargetDataLayout;
  const cx={data_layout(){return dl;}};
  expect(Reg.i32.name).toBe("i32");
  expect(Reg.i32()).not.toBe(Reg.i32());
  expect(Reg.i32().size).toBeInstanceOf(Size);
  expect(Projected.f16().size).toBeInstanceOf(Size);
  for(const n of [8,16,24,32,40,56,64,72,120,128]){
    const r:Reg={kind:"Integer",size:Size.from_bits(n)};
    expect(Reg.scratch_align(r,cx).bytes()).toBe(n<=8?1n:n<=16?4n:n<=32?8n:n<=64?536870912n:4n);
  }
  for(const n of [0,136])expect(()=>Reg.scratch_align({kind:"Integer",size:Size.from_bits(n)},cx)).toThrow("unsupported integer");
  expect(()=>Reg.scratch_align({kind:"Float",size:Size.from_bits(24)},cx)).toThrow("unsupported float");
});

test("both factory entry points interoperate in JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-product-"));
  try{
    for(const file of ["callconv/reg.ts","lib.scalars.ts","lib.receivers.ts"]){
      const audit=auditProbe(dir,join(out,file));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"product-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("1\n4\n4\n8\n536870912\n1\n1\n8\n536870912\n4\n8\n4\n4\n1\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
