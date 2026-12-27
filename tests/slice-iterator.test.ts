import {expect,test} from "bun:test";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {hostCfg} from "../src/rust";
import {translationIndex} from "../src/main";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

import {SharedSlice,RecordSlice} from "../src/collections";

test("prefix and tail views never index past the borrowed bounds",()=>{
  const a=new SharedSlice([2,3,4]),b=new RecordSlice([2,3,4]);
  expect(a.prefix(2).at(1)).toBe(3);
  expect(()=>a.prefix(2).at(2)).toThrow();
  expect(()=>a.prefix(-1)).toThrow();
  expect(()=>a.prefix(4)).toThrow();
  const c=b.tail().tail();
  expect(c.first().copied().or(0)).toBe(4);
  expect(c.tail().first().copied().or(0)).toBe(0);
  expect(()=>c.tail().tail()).toThrow();
});

const caller=`
import {UnDerefer} from "./rustc_mir_dataflow/src/un_derefer";
import {SharedSlice as Slice,type Local,type PlaceRef,type PlaceElem} from "./rustc_mir_dataflow/src/un_derefer.imports";
const b=(i:number)=>i as Local;
function p(i:number,...els:PlaceElem<number>[]):PlaceRef<number>{return {local:b(i),projection:new Slice(els)};}
const a=UnDerefer.default<number>();
const e1={} as PlaceElem<number>,e2={} as PlaceElem<number>,e3={} as PlaceElem<number>;
a.insert(b(2),p(1,e1,e2));
a.insert(b(3),p(2,e3));
console.log(a.deref_chain(b(2)).len(),a.deref_chain(b(3)).len());
let cur=a.iter_projections(p(3,e2,e1));
for(let item=cur.next();item;item=cur.next()){
 const [partial,elem]=item;
 console.log(partial.local,partial.projection.len(),elem===e1?1:elem===e2?2:3);
}
let errors=0;
try{a.iter_projections(p(3));}catch{errors++;}
a.insert(b(6),p(5));
try{a.iter_projections(p(6,e1)).next();}catch{errors++;}
if(errors!==2)throw Error("expected assertion and bounds check");
if(cur.next()!==null||a.iter_projections(p(9)).next()!==null)throw Error("extra");
`;

test("projection chains move previous entries and carry the final slice once",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"dataflow-"));
  try{
    const compiler=resolve(import.meta.dir,"../compiler"),file=join(compiler,"rustc_mir_dataflow/src/un_derefer.rs");
    const source=await Bun.file(file).text();
    let previous="";
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=translationIndex(compiler,out,hostCfg(arch));
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(translate(source.replaceAll("iter_projections","steps"),target,r))
        .toContain("public steps(place: ");
      for(const altered of [source.replace("self.places.advance()","self.places.skip()"),
        source.replace(".first().copied()",".last().copied()"),source.replace(".remove(&",".get(&")]){
        expect(altered).not.toBe(source);
        expect(()=>translate(altered,target,r)).toThrow();
      }
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      for(const path of [target,target.replace(/\.ts$/,".imports.ts")]){
        const {causes,log}=auditProbe(dir,path,cfg);
        expect(causes,log).toBe(0);
      }
      const {probe,log,causes}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("0 2\n1 0 1\n1 1 2\n2 0 3\n3 0 2\n3 1 1\n");
      }
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
},150000);
