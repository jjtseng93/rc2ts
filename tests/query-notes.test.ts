import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {notePlan} from "../src/query-notes";
import {cmp_str} from "../src/std-utf8";
import {auditProbe,buildProbe} from "./native-audit";

const caller=(tag:number)=>String.raw`
import {inferred_outlives} from "./rustc_hir_analysis/src/outlives/dump";
import type {TyCtxt,ClauseKind} from "./rustc_hir_analysis/src/outlives/@dump";
const tag=${tag};
const span={lo:8,hi:14},notes:string[]=[],trace:string[]=[];
let invalid=false;
class Owner{
  constructor(readonly key:number){}
  get_attrs(cx:TyCtxt){
    if(cx!==tcx)throw Error("context");
    trace.push("attr"+this.key);
    return [{tag:1} as const,{tag:2} as const,{tag:0,v0:{tag}} as const,{tag:0,v0:this.key} as const];
  }
}
const skip=new Owner(tag-1),show=new Owner(tag);
class Payload{
  constructor(readonly s:string){}
  to_string(){trace.push("display"+this.s);return this.s;}
}
class TypePayload{
  constructor(readonly text:string){}
  to_string(){trace.push("display"+this.text);return this.text;}
}
class Kind<T extends ClauseKind["tag"],P,Q>{
  constructor(readonly tag:T,readonly RegionOutlives:P,readonly TypeOutlives:Q,readonly v0:unknown){}
  debug(){return debug();}
}
class Clause{
  constructor(readonly value:ClauseKind){}
  kind(){return this;}
  skip_binder(){return this.value;}
}
const clauses=["🦀","\ue000","a\u0000","a","漢語","a","\u{10000}"];
function debug(){trace.push("debug");return "Clause($&🐞)";}
const tcx:TyCtxt={
  hir_free_items(){return [{owner_id:skip},{owner_id:show}];},
  inferred_outlives_of(owner){
    if(owner!==show)throw Error("filtered");
    return clauses.map((s,i)=>{
      const value:ClauseKind=invalid&&i===1?new Kind("Trait",null,null,{}):
        i%2?new Kind("TypeOutlives",null,new TypePayload(s),null):new Kind("RegionOutlives",new Payload(s),null,null);
      return [new Clause(value),span] as const;
    });
  },
  def_span(owner){if(owner!==show)throw Error("owner");trace.push("span");return span;},
  dcx(){return {
    struct_span_err(s,msg){
      if(s!==span||msg!=="rustc_dump_inferred_outlives")throw Error("diagnostic");
      return {note(s){notes.push(s);},emit(){trace.push("emit");}};
    }
  };}
};
inferred_outlives(tcx);
if(notes.join()!==["a","a","a\u0000","漢語","\ue000","\u{10000}","🦀"].join())throw Error(notes.join());
const head=["attr"+(tag-1),"attr"+tag];
if(trace.join()!==[...head,...clauses.map(s=>"display"+s),"span","emit"].join())throw Error(trace.join());
trace.length=0;
invalid=true;
let error="";
try{inferred_outlives(tcx);}catch(e){error=String(e);}
if(error!=="Error: unexpected clause Clause($&🐞)"||trace.join()!==[...head,"display🦀","debug"].join())throw Error(error+trace.join());
`;

test("attribute queries preserve visitor order, callback dispatch, scalar order and the first unexpected clause",async()=>{
  const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_hir_analysis/src/outlives/dump.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-notes-")),out=join(dir,"output");
  try{
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file);
      const r=index.resolver(file,target,()=>undefined,true),render=(rs:string)=>notePlan(rustTokens(rs,true),r.recordIndex)!;
      const ts=translate(source,target,r),{tag}=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,caller(tag));
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
      expect(render(source.replaceAll("inferred_outlives(","print_all(").replaceAll("preds","bounds")).body)
        .toContain("bounds.sort(cmp_str)");
      for(const [from,to] of [["RustcDumpInferredOutlives","Unknown"],["owner_id","def_id"],
        ["skip_binder","skip"],["RegionOutlives","Trait"],[".to_string()",".debug()"],
        ["rustc_dump_inferred_outlives","unknown_symbol"],[".collect()",".take(2).collect()"]]){
        expect(source).toContain(from);
        expect(()=>render(source.replace(from,to))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("Rust string ordering compares UTF-8 byte sequences including astral planes",()=>{
  const words=["","a","a\0","🦀","🦀a","🦀\0","\u{10000}","\ud7ff","\ue000","\u{10ffff}","é","e\u0301","漢字"];
  for(const a of words)for(const b of words)expect(cmp_str(a,b)).toBe(Math.sign(Buffer.compare(Buffer.from(a),Buffer.from(b))));
});
