import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe,auditProbe} from "./native-audit";
import {orderedModule} from "../src/ordered-module";
import {newtype_index,IndexedRows,Indices,iter_enumerated,Range,repeat_n} from "../src/collections";

test("typed vector offsets, checked keys, reverse enumeration and lazy index ranges",()=>{
  const key=newtype_index<number>(4);
  const rows=new IndexedRows([{n:2},{n:0},{n:1}],key);
  let i=0;
  const map=rows.iter().map(d=>{const at=i;i+=d.n;return at;});
  expect(i).toBe(0);
  const vec=map.collect();
  expect(i).toBe(3);
  expect(vec.iter().max().unwrap()).toBe(2);
  expect(vec.get(3).unwrap_or(9)).toBe(9);
  const cursor=iter_enumerated(vec);
  expect(cursor.rfind(([,v])=>v<=2).unwrap()).toEqual([2,2]);
  expect(cursor.rfind(([,v])=>v<=2).unwrap()).toEqual([1,2]);
  expect(()=>cursor.rfind(()=>false).unwrap()).toThrow();
  const v=Indices.with_capacity<number,number>(2,key);
  v.extend(repeat_n(2,2));v.extend(repeat_n(1,1));
  expect([...v.iter_enumerated()]).toEqual([[0,2],[1,2],[2,1]]);
  const range=Range(0,6).map(n=>key.from_usize(n));
  expect(range.next()).toBe(0);
  expect(()=>Array.from(range)).toThrow();
});

const caller=`
import {DenseLocationMap,PointIndex} from "./rustc_mir_dataflow/src/points";
import {PoloniusLocationTable,LocationIndex} from "./rustc_borrowck/src/polonius/legacy/location";
import {BasicBlock,type Body} from "rustc_middle/mir/@Locations";
import {IndexedRows} from "@rc2ts/collections";
import {captureDebug} from "@rc2ts/linked";
const events:{pattern:string;args:unknown[]}[]=[];
captureDebug(events);
const lengths=[2,0,3,1];
function block(n:number){return {statements:{len(){return n;}}};}
const body:Body={basic_blocks:new IndexedRows([block(2),block(0),block(3),block(1)],BasicBlock)};
const map=DenseLocationMap.new(body),table=PoloniusLocationTable.new(body);
let count=0;
for(let b=0;b<lengths.length;b++){
  const block=BasicBlock.new(b);
  if(map.entry_point(block)!==count||map.terminator(block)!==count+lengths[b])throw Error("edges");
  for(let i=0;i<=lengths[b];i++){
    const pt=map.point_from_location({block,statement_index:i}),loc=map.to_location(pt);
    if(pt!==count||loc.block!==block||loc.statement_index!==i||map.to_block_start(pt)!==map.entry_point(block))throw Error("dense");
    if(table.start_index(loc)!==count*2||table.mid_index(loc)!==count*2+1)throw Error("split");
    count++;
  }
}
let total=0;
for(const p of table.all_points()){
  const loc=table.to_location(p),rich=table.to_rich_location(p);
  if(p!==total||map.point_from_location(loc)!==Math.floor(p/2)||rich.tag!==(p%2===0?"Start":"Mid"))throw Error("roundtrip");
  total++;
}
console.log(count,map.num_points(),map.point_in_range(PointIndex.new(count)),total,LocationIndex.ZERO,events.length,events[1].args[0]);
`;

test("public index tables round trip dense points, split points and terminators through the same MIR provider",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-positions-"));
  try{
    // A local macro fixture keeps this test independent of Cargo's cache.
    // Only the checked module_path!() DEBUG expansion is supported.
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const files=["rustc_mir_dataflow/src/points","rustc_borrowck/src/polonius/legacy/location"];
    const prior=new Map<string,string>();
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",[dep],undefined,undefined,undefined,targets);
      const seen=new Map<string,string>();
      for(const name of arch==="arm64"?files:[...files].reverse()){
        const file=join(root,name+".rs"),target=index.target(file),source=readFileSync(file,"utf8");
        const r=index.resolver(file,target,dep=>seen.get(dep),true);
        const ts=translate(source,target,r);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        if(prior.has(name))expect(ts).toBe(prior.get(name)!);
        prior.set(name,ts);seen.set(file,ts);await Bun.write(target,ts);
        const change=(s:string)=>orderedModule(rustTokens(s),r);
        expect(change(source.replaceAll("num_points","total_points"))).toContain("total_points");
        for(const [before,after] of [
          ["statements.len()", "statements.other()"],["#[orderable]",""],["statements_before_block[block]","statements_before_block[statement_index]"],
          ["body.basic_blocks","body.other"],["let Location { block, statement_index }","let Location { block, other }"]
        ]){
          const altered=source.replace(/body\s*\.basic_blocks/,"body.basic_blocks").replace(before,after);
          expect(altered).not.toBe(source);
          expect(change(altered)).toBeUndefined();
        }
      }
      await index.writePaths(seen);
      const cfgPath=join(out,"tsconfig.json");
      for(const f of [...files,"rustc_middle/src/mir/mod.Locations"]){
        const {causes,log}=auditProbe(dir,join(out,f+".ts"),cfgPath);
        expect(causes,log).toBe(0);
      }
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,log,causes}=buildProbe(dir,entry,cfgPath);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("10 10 false 20 0 2 20\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},150000);
