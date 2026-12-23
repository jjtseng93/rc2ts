import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ThinVec,OwnedVec,Option,swap} from "../src/collections";
import {collectionGraph,publishPortions} from "../src/collection-graph";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

test("retain_mut preserves identity, order and the unvisited suffix on a thrown callback",()=>{
  const fail=new Error("stop");
  for(let n=0;n<=7;n++)for(let mask=0;mask<(1<<n);mask++)for(let stop=0;stop<=n;stop++){
    const data=ThinVec.new<{index:number;visited:boolean}>();
    for(let i=0;i<n;i++)data.push({index:i,visited:false});
    const before=data.as_mut_slice(),input=before.slice(),visits:number[]=[];
    let error;
    try{
      data.retain_mut(item=>{
        item.visited=true;
        visits.push(item.index);
        if(item.index===stop)throw fail;
        return (mask&(1<<item.index))!==0;
      });
    }catch(e){error=e;}
    const expected=input.filter(item=>item.index>=stop||!!(mask&(1<<item.index)));
    expect(error).toBe(stop<n?fail:undefined);
    expect(visits).toEqual(input.slice(0,stop+1).map(x=>x.index));
    expect(data.as_slice()).toBe(before);
    expect(before).toEqual(expected);
    expect(before.every((item,i)=>item===expected[i]&&item.visited===(item.index<=stop))).toBe(true);
  }
});

test("owned vectors and optional buffers keep the unvisited suffix on a throwing retain",()=>{
  const failure=Error("stop");
  for(let n=0;n<=6;n++)for(let mask=0;mask<(1<<n);mask++)for(let stop=0;stop<=n;stop++){
    const storage=new Option<ThinVec<number>>();
    for(const data of [OwnedVec.new<number>(),storage.get_or_insert_default()]){
      for(let i=0;i<n;i++)data.push(i);
      const read=()=>"iter" in data?data.iter():data.as_slice();
      const items=read(),expected=items.filter(i=>i>=stop||!!(mask&(1<<i)));
      let error;
      try{
        data.retain(i=>{
          if(i===stop)throw failure;
          return !!(mask&(1<<i));
        });
      }catch(e){error=e;}
      expect(error).toBe(stop<n?failure:undefined);
      expect(read()).toBe(items);
      expect(items).toEqual(expected);
    }
  }
});

test("swapping a vector option transfers the complete allocation",()=>{
  const first=new Option<ThinVec<string>>(),second=new Option<ThinVec<string>>();
  expect(()=>first.unwrap()).toThrow("None");
  const a=first.get_or_insert_default(),b=second.get_or_insert_default();
  expect(first.as_mut().unwrap()).toBe(a);
  a.push("臺灣");b.push("🦀");b.append(a);
  expect(a.is_empty()).toBe(true);
  swap(first,second);
  expect(first.unwrap()).toBe(b);
  expect(second.unwrap()).toBe(a);
  expect(first.get()?.as_slice()).toEqual(["🦀","臺灣"]);
  expect(()=>b.append(b)).toThrow();
  b.extend_from_slice(b.as_slice());
  expect(b.as_mut_slice()).toEqual(["🦀","臺灣","🦀","臺灣"]);
  b.clear();
  expect(b.is_empty()).toBe(true);
});

const loop={field:"basic_blocks",borrow:"as_mut_preserves_cfg",retain:"retain_statements",discriminant:"kind"};
const compiler=join(import.meta.dir,"../compiler"),file=join(compiler,"rustc_mir_transform/src/remove_place_mention.rs");
function context(out:string){
  const index=moduleIndex(compiler,out),entry=index.target(file);
  const ctx=index.resolver(file,entry,()=>undefined,true).recordIndex!();
  return {index,entry,ctx,b:ctx.scope.find(["Body"])!};
}

test("an indexed loop, nested predicate and optional transfers form four independently checked modules",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-retain-")),out=join(dir,"out");
  try{
    const {index,ctx,entry,b}=context(out);
    const graph=collectionGraph(ctx,b,loop,new Set(["source"]));
    expect(graph.portions.length).toBe(4);
    for(const p of graph.portions)expect(similarity(p.source,p.ts),p.scope.id).toBeGreaterThanOrEqual(.6);
    expect(graph.element.defaults.get("debuginfos")?.ops.size).toBe(9);
    expect(graph.element.defaults.get("debuginfos")?.ops.get("retain_locals")?.effect).toBe("retain");
    expect(graph.element.ts).toContain("swap(debuginfos.#_0, this.#_0)");
    expect(graph.record.ts).toContain("this.after_last_stmt_debuginfos.prepend(debuginfos);");
    expect(graph.record.ts).toContain("let retain = f(stmt);");
    expect(graph.api.ts).not.toContain("mono_successors");
    expect(graph.api.source).not.toContain("mono_successors");
    expect(graph.tags.conditions.size).toBe(13);
    publishPortions(ctx,graph.portions);
    const code=readFileSync(join(import.meta.dir,"fixtures/retained-items.ts.txt"),"utf8");
    await Bun.write(entry,code);
    await index.writePaths(new Map([[file,code]]));
    const {probe,causes,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const test=Bun.spawnSync(cmd,{cwd:dir});
      expect(test.exitCode,test.stderr.toString()).toBe(0);
      expect(test.stdout.toString()).toBe("ConstEvalCounter:012\nStorageLive:34\nStorageDead:5\nend:67\nConstEvalCounter:012\nend:34567\ntrue\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("reject invalid fields, mutable filter inputs, swapped targets and nontrivial callback wrappers",()=>{
  const {ctx,b}=context(join(import.meta.dir,"../output"));
  const render=(overrides:Partial<typeof loop>={})=>collectionGraph(ctx,b,{...loop,...overrides},new Set(["source"]));
  for(const p of [{field:"source"},{borrow:"cfg_cache"},{retain:"is_empty_unreachable"},{discriminant:"source_info"}])
    expect(()=>render(p)).toThrow();
  const item=b.owner.find(["Statement"])!.owner;
  const method=b.owner.source().implementations.find(i=>i.row.includes("retain_statements"))!;
  const restore=method.row;
  const marker=restore.indexOf("FnMut",restore.indexOf("retain_statements"));
  method.row=[...restore.slice(0,marker+3),"mut",...restore.slice(marker+3)];
  expect(()=>render()).toThrow();
  method.row=restore;
  const owner=item.source().implementations.find(i=>i.row.includes("prepend"))!;
  const old=owner.row;
  owner.row=old.map(t=>t==="swap"?"replace":t);
  expect(()=>render()).toThrow();
  owner.row=old;
  for(const [from,to] of [["contains","insert"],["AssignRef","InvalidAssign"],["DenseBitSet","Option"]]){
    expect(old).toContain(from);
    owner.row=old.map(t=>t===from?to:t);
    expect(()=>render()).toThrow();
    owner.row=old;
  }
  const hint=item.find(["outline"])!.owner.source().items.get("outline")!;
  hint.row.splice(hint.row.length-1,0,";","f","(",")");
  expect(()=>render()).toThrow("unverified callback wrapper");
},60_000);


test("optional vectors keep matching keys from all tuple positions in JIT and native code",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-retain-members-"));
  try{
    const entry=join(import.meta.dir,"retained-members-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("InvalidAssign 31\nAssignRef 31\n2\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
