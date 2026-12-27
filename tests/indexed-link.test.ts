import {expect,test} from "bun:test";
import {join,resolve} from "node:path";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";

const root=join(import.meta.dir,".."),src=join(root,"compiler");
const consumer=join(src,"rustc_middle/src/mir/basic_blocks.rs");
const provider="rustc_data_structures/src/graph/dominators/mod";
const full=readFileSync(join(root,"output",provider+".ts"),"utf8");

test("MIR type imports resolve the complete class only with its verified index bound",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-index-bound-"));
  try{
    for(const arch of ["arm64","x64"] as const){
      const dir=join(temp,arch);
      const index=moduleIndex(src,dir,hostCfg(arch),undefined,undefined,[],undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const dest=index.target(consumer),owner=join(src,provider+".rs");
      const link=(text:string)=>{
        const ctx=index.resolver(consumer,dest,file=>file===owner?text:undefined,true).recordIndex!();
        return ctx.typeImport(ctx.scope,["rustc_data_structures","graph","dominators","Dominators"],true);
      };
      expect(()=>link(full.replace("Node extends Idx> {\n    constructor","Node> {\n    constructor"))).toThrow();
      expect(()=>link(full.replace("Index as Idx","SomethingElse as Idx"))).toThrow();
      expect(()=>link(full.replace("export class Dominators","class Dominators"))).toThrow();
      const spec=link(full);
      expect(spec).toBe("types/rustc_data_structures/graph/dominators");
      const out='import type { Dominators } from "'+spec+'";\n';
      await Bun.write(dest,out);
      await Bun.write(index.target(owner),full);
      await index.writePaths(new Map([[consumer,out],[owner,full]]),true);
      const paths=(await Bun.file(join(dir,"tsconfig.json")).json()).compilerOptions.paths;
      const key="rustc_data_structures::graph::dominators::Dominators";
      expect(resolve(dir,paths[key][0])).toBe(index.target(owner));
      expect(readFileSync(join(dir,paths[spec][0]),"utf8")).toContain('export type { Dominators } from "'+key+'"');
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},120_000);
