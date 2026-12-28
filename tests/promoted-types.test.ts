import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";

test("a private definition can replace only its own generated type through an unchanged public use",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-promote-"));
  try{
    const src=join(dir,"src"),reader=join(src,"reader/src/lib.rs"),facade=join(src,"data/src/lib.rs");
    const data=join(src,"data/src/inner.rs"),source="pub struct Record { pub id: usize, }";
    const use="use data::Record; pub trait Reader<'tcx> {fn read(&mut self,value: Record);}";
    await Bun.write(join(src,"data/Cargo.toml"),'[package]\nname="data"\nedition="2024"');
    await Bun.write(join(src,"reader/Cargo.toml"),'[package]\nname="reader"\nedition="2024"\n[dependencies]\ndata={path="../data"}');
    await Bun.write(reader,use);
    await Bun.write(data,source);
    await Bun.write(facade,"mod inner;pub use inner::Record;");
    for(const parent of [false,true]){
      const dest=join(dir,"out"+parent),begin=moduleIndex(src,dest);
      const cfg=()=>Bun.file(join(dest,"tsconfig.json")).json();
      const consumer=translate(use,begin.target(reader),begin.resolver(reader,begin.target(reader),()=>undefined,true));
      await Bun.write(begin.target(reader),consumer);
      await begin.writePaths(new Map([[reader,consumer]]));
      const name="data::Record",old="./data/src/inner.types.d.ts";
      expect((await cfg()).compilerOptions.paths[name]).toEqual([old]);
      const index=moduleIndex(src,dest),tree=new Map<string,string>();
      for(const f of parent?[data,facade,reader]:[data]){
        const p=index.target(f),ts=translate(readFileSync(f,"utf8"),p,index.resolver(f,p,key=>tree.get(key),true));
        tree.set(f,ts);
        await Bun.write(p,ts);
      }
      const path=join(dest,old),original=readFileSync(path,"utf8");
      await Bun.write(path,"export interface Record {}");
      await expect(index.writePaths(tree,true)).rejects.toThrow("Rust 路徑衝突");
      expect(readFileSync(path,"utf8")).toBe("export interface Record {}");
      await Bun.write(path,original);
      await index.writePaths(tree,true);
      const result=await cfg();
      expect(result.compilerOptions.paths[name]).toEqual([parent?"./data/src/lib.ts":"./data/src/inner.ts"]);
      expect(result.rc2ts?.typeUsers?.["./reader/src/lib.ts"]).toBeUndefined();
      await moduleIndex(src,dest).writePaths(new Map(),true);
      expect((await cfg()).compilerOptions.paths[name]).toEqual(result.compilerOptions.paths[name]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
