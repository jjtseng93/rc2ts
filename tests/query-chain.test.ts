import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {chainPlan} from "../src/query-chain";
import {CopySlice,iter} from "../src/collection-chain";
import {auditProbe,buildProbe} from "./native-audit";

const caller=(doc:number,primitive:number)=>String.raw`
import {provide} from "./rustc_passes/src/fake_doc_items";
import type {Attribute,DefId,DocAttribute,Providers,TyCtxt} from "./rustc_passes/src/@fake_doc_items";
import {OwnedVec,CopySlice} from "@rc2ts/collections";

const doc=${doc},primitive=${primitive};
const span={lo:1,hi:3};
type Pair=readonly [string,typeof span]|null;
class Attr<const T extends number,V>{
  constructor(readonly tag:T,readonly v0:V){}
}
class Kind<const T extends number,V,W>{
  constructor(readonly tag:T,readonly Doc:V,readonly RustcDocPrimitive:W){}
}
class RecordId{
  constructor(readonly krate:number,readonly index:number){}
}
function field(keyword:Pair,attribute:Pair):Attribute{
  const v0:DocAttribute={keyword,attribute};
  return new Attr(0,new Kind(doc,v0,null));
}
const rows:Attribute[][]=[
  [new Attr(2,null),new Attr(1,null),new Attr(0,3)],
  [field(null,null)],
  [field(["🦀",span],null)],
  [field(null,["屬性",span])],
  [new Attr(0,new Kind(primitive,null,[span,"bool"] as const))],
  [field(["",span],["",span]),field(null,["duplicate",span])],
];
const trace:string[]=[];
class Id{
  constructor(readonly index:number,readonly attrs:Attribute[]){}
  hir_id(){return this;}
  get_attrs(cx:TyCtxt){if(cx!==tcx)throw Error("context");return this.attrs;}
  expect_owner(){return this;}
  to_def_id(){return new RecordId(0,this.index);}
}
const item_ids=rows.map((r,i)=>new Id(i,r));
// Independent default and installed slots. Use both dynamic branches;
// no local provider is invoked until registration has taken place.
class Table implements Providers{
  private local?:Providers["fake_doc_items"];
  private global?:Providers["all_fake_doc_items"];
  private readonly dispatch:Providers["fake_doc_items"]=(tcx,key)=>{
    if(this.local)return this.local(tcx,key);
    return this.defaults.fake_doc_items(tcx,key);
  };
  constructor(private readonly defaults:Providers){}
  get fake_doc_items(){return this.dispatch;}
  set fake_doc_items(fn:Providers["fake_doc_items"]){this.local=fn;}
  private readonly collect:Providers["all_fake_doc_items"]=(tcx)=>{
    if(this.global)return this.global(tcx);
    return this.defaults.all_fake_doc_items(tcx);
  };
  get all_fake_doc_items(){return this.collect;}
  set all_fake_doc_items(fn:Providers["all_fake_doc_items"]){this.global=fn;}
}
const providers=new Table({
  fake_doc_items(){throw Error("default local");},
  all_fake_doc_items(){throw Error("default global");}
});
let feature="",abort=false;
const tcx:TyCtxt={
  features(){return {enabled_features(){return {contains(key:string){
    trace.push(key);return key===feature;
  }};}};},
  hir_root_module(){trace.push("root");return {item_ids};},
  crates(){return new CopySlice([2,3,5,6]);},
  is_user_visible_dep(n){trace.push("filter"+n);return n%2===1;},
  fake_doc_items(n){
    trace.push("read"+n);
    if(abort)throw Error("stopped");
    if(!n)return providers.fake_doc_items(tcx,{tag:"LocalCrate"});
    const v=OwnedVec.new<DefId>();v.push(new RecordId(n,1));return v;
  }
};
let fallback="";
try{providers.all_fake_doc_items(tcx);}catch(e){fallback=String(e);}
if(fallback!=="Error: default global")throw Error("uninitialized registry");
try{providers.fake_doc_items(tcx,{tag:"LocalCrate"});}catch(e){fallback=String(e);}
if(fallback!=="Error: default local")throw Error("uninitialized local");
provide(providers);
function local(){return providers.fake_doc_items(tcx,{tag:"LocalCrate"}).iter().map(id=>id.index).join();}
if(local()!==""||trace.join()!=="rustc_attrs,rustdoc_internals")throw Error(trace.join());
trace.length=0;
feature="rustc_attrs";
if(local()!=="2,3,4,5"||trace.join()!=="rustc_attrs,root")throw Error(trace.join());
trace.length=0;
feature="rustdoc_internals";
const all=providers.all_fake_doc_items(tcx).iter();
if(JSON.stringify(all)!==JSON.stringify([new RecordId(3,1),new RecordId(5,1),new RecordId(0,2),new RecordId(0,3),new RecordId(0,4),new RecordId(0,5)]))throw Error("query order");
if(trace.join()!=="filter2,filter3,read3,filter5,read5,filter6,read0,rustc_attrs,rustdoc_internals,root")throw Error(trace.join());
trace.length=0;abort=true;
let failure="";
try{providers.all_fake_doc_items(tcx);}catch(e){failure=String(e);}
if(failure!=="Error: stopped"||trace.join()!=="filter2,filter3,read3")throw Error("eager "+trace.join());
`;

test("provider installation, field alternatives and a lazy chain of local and external queries",async()=>{
  const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_passes/src/fake_doc_items.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-chain-")),out=join(dir,"output");
  try{
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file);
      const r=index.resolver(file,target,()=>undefined,true),render=(rs:string)=>chainPlan(rustTokens(rs,true),r.recordIndex)!;
      const ts=translate(source,target,r),{tags}=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller(tags.get("Doc")!,tags.get("RustcDocPrimitive")!));
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
      const changed=render(source.replace("keyword: Some","issue_tracker_base_url: Some").replaceAll("cnum","krate"));
      expect(changed.body).toContain("attr.Doc.issue_tracker_base_url !== null");
      expect(changed.body).toContain(".filter(krate => tcx.is_user_visible_dep(krate))");
      for(const [from,to] of [["Doc(DocAttribute","Unknown(DocAttribute"],["keyword: Some","hidden: Some"],
        ["keyword: Some","keyword: None"],["rustdoc_internals","unknown_symbol"],["is_user_visible_dep","is_private_dep"],
        ["expect_owner","as_owner"],[".chain(",".zip("],["= fake_doc_items;","= all_fake_doc_items;"]]){
        expect(source).toContain(from);
        expect(()=>render(source.replace(from,to))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("iterator predicates stay lazy and once is not replayed",()=>{
  const calls:number[]=[];
  const chain=new CopySlice<number>([1,2,3]).iter().copied().filter(k=>{calls.push(k);return k!==1;}).chain(iter.once(0));
  expect(calls).toEqual([]);
  expect(chain.next().value).toBe(2);
  expect(calls).toEqual([1,2]);
  expect(chain.next().value).toBe(3);
  expect(chain.next().value).toBe(0);
  expect(chain.next().done).toBe(true);
  expect(chain.next().done).toBe(true);
  expect(calls).toEqual([1,2,3]);
});
