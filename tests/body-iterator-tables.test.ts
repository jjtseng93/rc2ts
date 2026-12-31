import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {Iter} from "../src/std-iter";
import {auditProbe,buildProbe} from "./native-audit";
import {hashPackage,collectionLibrary} from "./hash-package";

const source=`
use rustc_hash::FxHashMap;
pub fn pull(rows:&[(&'static str, u32, &'static [&'static str])], key:&str, dst:&mut Vec<&'static str>) {
    let table:FxHashMap<&str,(u32,&[&str])>=rows.iter().map(|(k,n,v)| (*k,(*n,*v))).collect();
    if let Some((_,items))=table.get(key) {dst.extend(items.iter().copied());}
}
pub fn after_first(dst:&mut Vec<u32>, src:&[u32]) {
    let mut it=src.iter().copied();
    it.next();
    dst.extend(it);
}
pub fn flat(a:&[u32], b:&[u32])->Vec<u32> {
    [a,b].into_iter().flatten().copied().collect()
}
pub fn labels(a:&[(u32,u32)], b:&[(u32,u32)], n:u32)->Vec<&'static str> {
    let mut out=Vec::new();
    macro_rules! add {
        ($key:expr, $rows:expr) => {
            if $rows.iter().any(|(k,_)| *k==n) {
                out.push($key);
            }
        }
    }
    add!("🦀", a);
    add!("\uE000", b);
    out.sort();
    out
}`;
const entry=`
import {pull,after_first,flat,labels} from "./lib";
const words=["first"];
const rows:[string,number,string[]][]=[["x",1,["another"]],["x",2,["二","三"]],["y",3,[]]];
pull(rows,"x",words);pull(rows,"y",words);pull(rows,"z",words);
if(words.join(",")!=="first,二,三")throw Error("slice of a map value");
const nums=[8];
after_first(nums,[2,3,4]);
if(nums.join(",")!=="8,3,4")throw Error("cursor was restarted");
if(flat([],[1,2]).join(",")!=="1,2"||flat([3,4],[5]).join(",")!=="3,4,5")throw Error("flatten");
if(labels([[1,2]],[[1,0]],1).join(",")!=="\uE000,🦀"||labels([],[[1,2]],2).length)throw Error("labels");
`;
test("flatten keeps a partially consumed row and does not pull the next row early",()=>{
  const seen:number[]=[];
  const rows=new Iter([0,1,2]).map(n=>{seen.push(n);return n===1?[]:[n,n+10];});
  const flat=rows.flatten();
  expect(seen).toEqual([]);
  expect(flat.next()).toBe(0);
  expect(flat.next()).toBe(10);
  expect(seen).toEqual([0]);
  expect(flat.collect()).toEqual([2,12]);
  expect(seen).toEqual([0,1,2]);
});
test("slice collection, borrowed tuple fields and macro closures preserve order in native code",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-table-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/lib.rs"),dep=await hashPackage(dir);
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n[dependencies]\nrustc-hash="2.1.4"\n');
    await Bun.write(file,source);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch,"linux");
      const idx=moduleIndex(base,out,cfg,new Map(),await collectionLibrary(dir),[dep]);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const emit=(s:string)=>bodyModule(rustTokens(s,true),r.recordIndex!(),r);
      const ts=emit(source);
      expect(ts).toContain("Iter.slice(rows).map");
      expect(ts).toContain("Vec.extend(dst, Vec.iter(items).copied())");
      expect(ts).toContain("Iter.extend(");
      for(const bad of [
        source.replace("*k==n","*k==$key"),
        source.replace("out.push($key);","out.push(k);"),
        source.replace("|(k,_)|","|(k,k)|"),
        "pub fn bad(src:&[u32]){src.iter().flatten();}",
        "pub fn bad(src:&mut Vec<u32>){src.extend(src.iter().copied());}",
        "pub fn bad(dst:&mut Vec<String>,src:&[String]){dst.extend(src.iter().copied());}",
      ])expect(()=>emit(bad),bad).toThrow(SyntaxError);
      await Bun.write(target,ts);await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      await Bun.write(main,entry);
      expect(auditProbe(dir,target,config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
