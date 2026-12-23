import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {byteScan} from "../src/byte-scans";
import {threadString} from "../src/thread-strings";
import {ProjectionImports} from "../src/projection-imports";
import {as_bytes,thread_local,std,RefCell,FxHashMap,Entry,str} from "../src/flow";
import {buildProbe} from "./native-audit";

test("borrowed byte splits retain original UTF-8 bytes, including a leading BOM",()=>{
  for(const s of ["","A","\uFEFFa","測試","🦀🧑‍🌾","e\u0301","a😀🧑‍🌾b"]){
    const bytes=as_bytes(s);
    expect(bytes.len()).toBe(Buffer.byteLength(s));
    expect(std.str.from_utf8(bytes)).toBe(s);
    const splits=new Set([0]);
    let length=0;
    for(const c of s){length+=Buffer.byteLength(c);splits.add(length);}
    for(let i=0;i<=bytes.len();i++){
      const [a,b]=bytes.split_at(i),l=std.str.from_utf8(a),r=std.str.from_utf8(b);
      expect(a.data===b.data&&a.data===bytes.data).toBe(true);
      if(splits.has(i))expect(l!+r!).toBe(s);
      else expect([l,r]).toEqual([null,null]);
      if(b.len())expect(b.at(0)).toBe(Buffer.from(s)[i]);
    }
    for(const n of [-1,0.1,NaN,bytes.len()+1]){
      expect(()=>bytes.split_at(n)).toThrow();
      expect(()=>bytes.at(n)).toThrow();
    }
    expect(()=>bytes.at(bytes.len())).toThrow();
  }
});

test("a local map initializes once and reuses stored strings across calls",()=>{
  let inits=0;
  const slot=thread_local(()=>{inits++;return RefCell.new(FxHashMap.default<string,string>());});
  expect(inits).toBe(0);
  slot.with(cell=>{
    const e=cell.borrow_mut().entry("🐣");
    expect(e.tag).toBe(Entry.Vacant);
    expect(()=>e.get()).toThrow();
    e.insert("臺灣");
  });
  slot.with(cell=>{
    const e=cell.borrow_mut().entry("🐣");
    expect(e.tag).toBe(Entry.Occupied);
    expect(e.get()).toBe("臺灣");
  });
  expect(inits).toBe(1);
  const it=str("🦀中").chars();
  expect(it.flat_map(c=>[c,c]).collect()).toBe("🦀🦀中中");
  expect(it.next()).toBeNull();
});

const root=join(import.meta.dir,"../compiler");
const file=join(root,"rustc_mir_transform/src/pass_manager.rs");
async function fixture(dir:string){
  const out=join(dir,"out"),hash=join(dir,"hash");
  await Bun.write(join(hash,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
  await Bun.write(join(hash,"src/lib.rs"),"pub type FxHashMap<K,V> = std::collections::HashMap<K,V,FxBuildHasher>; pub struct FxBuildHasher;");
  const index=moduleIndex(root,out,undefined,undefined,undefined,[hash]);
  const entry=index.target(file),ctx=index.resolver(file,entry,()=>undefined,true).recordIndex!();
  const scope=ctx.scope,simple=scope.find(["simplify_pass_type_name"])!,format=scope.find(["to_profiler_name"])!;
  const render=()=>{
    const imports=new ProjectionImports(ctx,scope);
    const cached=threadString(format,imports),scan=byteScan(simple,imports);
    const {lines,code}=imports.render();
    return {
      source:[...lines,cached.storage.source,cached.source,scan.source].join("\n"),
      ts:[...code,cached.storage.ts,cached.ts,scan.ts].join("\n\n"),
    };
  };
  return {scope,index,out,entry,render,simple,format};
}

test("worker-local string transformations preserve case, Unicode and byte scan order",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-static-"));
  try{
    const {index,out,entry,render}=await fixture(dir);
    const {source,ts}=render();
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("Entry.Occupied");
    expect(ts).toContain("str(type_name).chars().flat_map(");
    const text=ts+`
class Original { readonly type_name="app::Original"; }
for(const s of ["Baz","fn::foo::FooBaz<'a, 'b>","🌏測試-AßΙ","xyz::🍎🌼AB","FooBaz","",std.any.type_name(new Original())]){
  const name=simplify_pass_type_name(s);
  console.log(to_profiler_name(name));
}
`;
    await Bun.write(entry,text);
    await index.writePaths(new Map([[file,text]]));
    const config=join(out,"tsconfig.json");
    const {probe,causes,log}=buildProbe(dir,entry,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("mir_pass_baz\nmir_pass_foo_baz\nmir_pass🌏測試__aßΙ\nmir_pass🍎🌼_a_b\nmir_pass_foo_baz\nmir_pass\nmir_pass_original\n");
    }
    // The index snapshots the previous tsconfig at the start of a run.
    await Bun.write(entry,"export {};");
    await moduleIndex(root,out).writePaths(new Map([[file,"export {};"]]),true);
    expect((await Bun.file(config).json()).compilerOptions.paths["@rc2ts/flow"]).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("unverified imports, map mutations, invalid split offsets and unexpected wrappers fail closed",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-static-reject-"));
  try{
    const {scope,render,simple,format}=await fixture(dir);
    const change=(row:string[],before:string,after:string)=>{
      const i=row.indexOf(before);
      expect(i).toBeGreaterThan(-1);
      row[i]=after;
      try{expect(()=>render()).toThrow();}finally{row[i]=before;}
    };
    const scan=scope.source().items.get(simple.name)!.row,cache=scope.source().items.get(format.name)!.row;
    change(scan,"1","2");
    change(scan,"split_at","split_at_unchecked");
    change(cache,"borrow_mut","borrow");
    change(cache,"insert","remove");
    change(cache,"is_ascii_uppercase","is_uppercase");
    change(cache,'"mir_pass{}"','"{}{}"');
    const original=scope.find;
    for(const name of ["FxHashMap","RefCell","Entry","from_utf8"]){
      scope.find=path=>path.at(-1)===name?simple:original(path);
      expect(()=>render()).toThrow();
    }
    scope.find=original;
    expect(render().ts).toContain("return matchOk");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
