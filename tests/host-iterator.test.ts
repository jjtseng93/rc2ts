import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {FxIndexMap,iter} from "../src/host-api";
import {inputModule} from "../src/input-module";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

test("shared iterators visit each element once and collect into fresh vectors",()=>{
  const seen:string[]=[],values=["α","🚀"];
  Object.defineProperty(values,1,{get(){seen.push("read");return "🚀";}});
  const mapped=iter(values).map(x=>{seen.push(x);return x+x;}).collect();
  expect(mapped).toEqual(["αα","🚀🚀"]);
  expect(seen).toEqual(["α","read","🚀"]);
  const copy=iter(values).collect();
  copy[0]="other";
  expect(values[0]).toBe("α");
});

test("integer records compare by value and occupied entries retain their original order",()=>{
  const table=new FxIndexMap<{x:number;x2:number},string>(),key={x:4,x2:5};
  expect(table.insert(key,"first")).toBeNull();
  key.x=9;
  expect(table.insert({x:5,x2:4},"次")).toBeNull();
  expect(table.insert({x2:5,x:4},"更新 🦀")).toBe("first");
  expect(table.get(key)).toBeNull();
  expect(table.get({x:4,x2:5})).toBe("更新 🦀");
  expect(table.len()).toBe(2);
  expect(Array.from(table)).toEqual([[{x:4,x2:5},"更新 🦀"],[{x:5,x2:4},"次"]]);
  expect(()=>table.insert({x:5,x2:NaN},"bad")).toThrow();
  const one=new FxIndexMap<number,string>();
  expect(one.insert(0,"")).toBeNull();
  expect(one.insert(0,"value")).toBe("");
});

test("map and collect validate borrowed receiver operations independently of the caller",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-map-"));
  try{
    const root=join(dir,"compiler"),crate=join(root,"fruit"),out=join(dir,"out");
    await Bun.write(join(crate,"Cargo.toml"),'[package]\nname="fruit"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(crate,"src/lib.rs"),`pub mod harvest; mod data; pub use data::{Fruit,Code};`);
    await Bun.write(join(crate,"src/data.rs"),`
pub struct Fruit { pub id: Code }
pub struct Code { pub n: u32 }
impl Code {
    pub fn value(&self)->u32 { self.n }
    pub fn consume(self)->u32 { self.n }
    fn secret(&self)->u32 { self.n }
}`);
    const file=join(crate,"src/harvest.rs");
    const source=`use crate::Fruit;
pub fn identification_codes(inventory:&[Fruit])->Vec<u32> {
    inventory.iter().map(|fruit| fruit.id.value()).collect()
}`;
    await Bun.write(file,source);
    const index=moduleIndex(root,out),target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    const run=(rs:string)=>inputModule(rustTokens(rs,true),resolver.recordIndex!);
    const ts=run(source)!;
    expect(ts).toContain("iter(inventory).map(fruit => fruit.id.value()).collect()");
    expect(ts).toContain("ReadonlyArray<Fruit>");
    expect(run(source.replaceAll(/\bfruit\b/g,"梨"))).toContain("梨.id.value()");
    for(const [a,b] of [[".value()",".secret()"],[".id.value()",".value()"],[".value()",".consume()"],
      ["Vec<u32>","Vec<u8>"],["|fruit|","|inventory|"],[".collect()",""],[".iter()",".iter_mut()"]])
      expect(run(source.replace(a,b)),b).toBeUndefined();
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const {causes,log}=auditProbe(dir,target,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

const root=join(import.meta.dir,"../compiler");
const base="rustc_metadata/src/foreign_modules",file=join(root,base+".rs");
test("external iterators check query keys, variants, source contracts and ordered collect on both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-iterator-"));
  try{
    const source=readFileSync(file,"utf8");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=join(out,"tsconfig.json");
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file);
      const resolver=index.resolver(file,target,()=>undefined,true),ctx=resolver.recordIndex!();
      const run=(rs:string)=>inputModule(rustTokens(rs,true),()=>ctx);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("for (const id of tcx.hir_free_items())");
      expect(ts).toContain("if ((tcx.def_kind(id.owner_id) as DefKind).tag");
      expect(ts).toContain("let kind: hir.ItemKind<'_'> = item.kind;");
      expect(ts).toContain("iter(items).map(it => it.owner_id.to_def_id()).collect()");
      expect(ts).toContain("// We need to collect all the");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      const renamed=run(source.replaceAll(/\bmodules\b/g,"store").replaceAll(/\btcx\b/g,"query")
        .replaceAll(/\bit\b/g,"member").replace("fn collect","fn harvest"));
      expect(renamed).toContain("for (const id of query.hir_free_items())");
      expect(renamed).toContain("store.insert(def_id, ");
      expect(renamed).toContain("member => member.owner_id.to_def_id()");
      for(const [a,b] of [
        ["let mut modules","let modules"],["hir_free_items()","hir_free_items(id)"],
        ["def_kind(id.owner_id)","def_kind(id)"],["hir_item(id)","hir_item(id.owner_id)"],
        ["DefKind::ForeignMod","DefKind::Missing"],["hir::ItemKind::ForeignMod","hir::ItemKind::Use"],
        ["{ abi, items }","{ abi }"],["items.iter()","items.into_iter()"],
        ["it.owner_id.to_def_id()","it.owner_id"],["modules.insert(def_id","modules.insert(id"],
        ["{ def_id, abi, foreign_items }","{ abi, foreign_items }"],
      ]){
        expect(source).toContain(a);
        expect(run(source.replace(a,b)),b).toBeUndefined();
      }
      const context=ctx.scope.find(["TyCtxt"])!,query=context.owner.generatedMethod(context.name,"def_kind")!;
      const trait=query.scope.find(["crate","query","IntoQueryKey"])!;
      const convert=trait.owner.source().implementations.find(d=>d.row.join(" ").includes("IntoQueryKey < DefId > for OwnerId"))!;
      const at=convert.row.indexOf("OwnerId");
      convert.row[at]="LocalDefId";
      expect(run(source)).toBeUndefined();
      convert.row[at]="OwnerId";
      expect(run(source)).toBe(ts);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const contract=readFileSync(join(out,"rustc_metadata/src/@foreign_modules.d.ts"),"utf8");
      expect(contract).toContain("hir_free_items(): Iterable<");
      expect(contract).toContain("ItemKind<$tcx>");
      expect(contract).toContain("def_kind(key:");
      const audit=auditProbe(dir,target,cfg);
      expect(audit.causes,audit.log).toBe(0);
      const caller=join(out,"caller.ts");
      await Bun.write(caller,`
import {collect} from "./${base}";
const seen:string[]=[];
function owner(n:number){
  return {id:n,to_def_id(){seen.push("id"+n);return {index:n,krate:7};}};
}
const context={
  hir_free_items(){seen.push("all");return [0,2,3,4,2].map(n=>({owner_id:owner(n)}));},
  def_kind(id:{id:number}){
    seen.push("tag"+id.id);
    return {tag:id.id?"ForeignMod":"Fn"};
  },
  hir_item(id:{owner_id:{id:number}}){
    const n=id.owner_id.id;
    seen.push("item"+n);
    return {kind:{tag:"ForeignMod",abi:"外部💚",items:(n===3?[]:[n*2,n*2+1]).map(i=>({owner_id:owner(i)}))}};
  }
};
const result=collect(context as unknown as Parameters<typeof collect>[0],{} as Parameters<typeof collect>[1]);
const key={krate:7,index:2} as unknown as Parameters<typeof result.get>[0];
console.log(JSON.stringify([result.len(),Array.from(result.iter()),result.get(key),seen]));
`);
      const {probe,causes,log}=buildProbe(dir,caller,cfg);
      expect(causes,log).toBe(0);
      const id=(index:number)=>({index,krate:7});
      const module=(n:number)=>({def_id:id(n),abi:"外部💚",foreign_items:n===3?[]:[id(n*2),id(n*2+1)]});
      const expected=[3,[2,3,4].map(n=>[id(n),module(n)]),module(2),[
        "all","tag0","tag2","id2","item2","id4","id5","tag3","id3","item3",
        "tag4","id4","item4","id8","id9","tag2","id2","item2","id4","id5",
      ]];
      for(const cmd of [[process.execPath,caller],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(JSON.parse(result.stdout.toString())).toEqual(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},150_000);
