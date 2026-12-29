import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {flagSource} from "./payload-flag-rules";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const get=(p:string)=>readFileSync(p,"utf8");
const range="rustc_abi/src/wrapping_range",owner=join(compiler,range+".rs");
const abi="rustc_target/src/callconv/riscv",file=join(compiler,abi+".rs");

test("ABI users require the complete integer constructor and the original numeric imports",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-integer-constructor-"));
  try{
    const pkg=flagSource(join(work,"bits"));
    const full=get(join(output,range+".ts")),source=get(file);
    for(const arch of ["arm64","x64"]){
      const out=join(work,arch);
      const db=moduleIndex(compiler,out,hostCfg(arch),undefined,undefined,[pkg]);
      const target=db.target(file);
      const render=(provider:string|undefined)=>translate(source,target,
        db.resolver(file,target,dep=>dep===owner?provider:undefined,true));
      const ts=render(full);
      expect(ts).toBe(render(undefined));
      expect(ts).toBe(render(full.replace("@rc2ts/compat/range","@rc2ts/compat")));
      if(arch==="x64")continue;
      for(const [from,to] of [
        ["public start:u128","public start:i128"],["public end:u128","private end:u128"],
        ["public start:u128,public end:u128","public end:u128,public start:u128"],
        ["public end:u128","public high:u128"],["public end:u128","public end:u128,public extra:u8"],
        ["@rc2ts/compat","other/compat"],["@rc2ts/compat/range","@rc2ts/compat/ranges"],[",u128,i128",",i128 as u128,i128"],
        ["export class WrappingRange","declare class WrappingRange"]
      ]){
        expect(full).toContain(from);
        expect(()=>render(full.replace(from,to)),from).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);
