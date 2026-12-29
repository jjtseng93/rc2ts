import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {patchQueue} from "../src/patch-queue";
import {hostCfg,rustTokens} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {BasicBlock, BasicBlockData, Local, SourceInfo, Statement, StatementKind, TerminatorKind,
  type Body,type Place,type Rvalue} from "../output/rustc_mir_transform/src/patch.inputs";
import {MirPatch} from "../output/rustc_mir_transform/src/patch";
import {span,ty,region} from "./mir-handles";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const file=join(compiler,"rustc_mir_transform/src/patch.rs"),source=readFileSync(file,"utf8");

test("delayed edits verify the queue, flags and mutation order against the selected MIR definitions",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-queue-"));
  try{
    const options=sourceOptions(["--compiler-targets"]),vec=join(dir,"thin-vec-0.2.21");
    const [tracing,hash,attr]=await passSources(dir);
    const macros=join(tracing,"src/macros.rs");
    await Bun.write(macros,readFileSync(macros,"utf8")+`
#[macro_export]
macro_rules! debug {
    ($($arg:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($arg)*) };
}
`);
    await Bun.write(join(vec,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"\n');
    await Bun.write(join(vec,"src/lib.rs"),"pub struct ThinVec<T>(Vec<T>);");
    options.crateSources=[tracing,hash,attr,vec];
    for(const arch of ["arm64","x64"]){
      const index=translationIndex(compiler,join(root,"output"),hostCfg(arch,"linux"),options);
      const target=index.target(file);
      const r=index.resolver(file,target,dep=>{
        const path=index.target(dep);
        if(existsSync(path))return readFileSync(path,"utf8");
      },true);
      const ts=translate(source,target,r);
      expect(readFileSync(target,"utf8")).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      for(const note of source.match(/\/\/[^\n]+/g)!)expect(ts).toContain(note);
      const emit=(s:string,debug=true)=>patchQueue(rustTokens(s,true),r.recordIndex!,debug);
      expect(emit(source,false)).not.toContain("debug_assert_eq");
      const renamed=emit(source.replaceAll("MirPatch","Queue").replaceAll("term_patch_map","replacements")
        .replaceAll("new_block(","reserve_block(").replaceAll("add_statement(","enqueue(")
        .replaceAll("resume_block","cached_resume").replace("patching block","套用🦀"));
      expect(renamed).toContain("export class Queue");
      expect(renamed).toContain("this.replacements.get(bb)");
      expect(renamed).toContain("self.reserve_block(");
      expect(renamed).toContain("this.enqueue(");
      expect(renamed).toContain("套用🦀");
      for(const [from,to] of [
        ["&& block.statements.is_empty()","|| block.statements.is_empty()"],
        ["rustc_index::Idx","other::Idx"],["rustc_middle::mir::*","other::mir::*"],
        ["reason == cached_reason","reason != cached_reason"],
        ["self.next_block + self.new_blocks.len()","self.next_local + self.new_blocks.len()"],
        ["sort_by_key","sort_unstable_by_key"],[".drain(i..)",".drain(..i)"],
        ["make_nop(true)","make_nop(false)"],[".as_mut_preserves_cfg()",".as_mut()"],
        ["let mut zi = 0","let mut zi = 1"],[".clone());",");"],["&mut bbs[src]","&mut bbs[block]"]
      ]){
        const changed=source.replace(from,to);
        expect(changed).not.toBe(source);
        expect(()=>{if(!emit(changed))throw SyntaxError("not a queue");}).toThrow(SyntaxError);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("merged and single edits agree under JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-edits-"));
  try{
    for(const id of ["patch","patch.inputs"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+id+".ts"));
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"mir-patch-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

function fixture(length:number){
  const start=BasicBlock.new(0),end=SourceInfo.outermost(span);
  const block=BasicBlockData.new<unknown>({source_info:end,kind:TerminatorKind.Return},false);
  const live=(n:number):StatementKind<unknown>=>({kind:"StorageLive",StorageLive:Local.new(n)});
  for(let i=0;i<length;i++)block.statements.push(Statement.new(SourceInfo.outermost(span),live(i)));
  const blocks=[block];
  const body:Body<unknown>={
    span,local_decls:[],
    basic_blocks:{
      len(){return blocks.length;},
      at(bb){return blocks[bb];},
      iter_enumerated(){return blocks.map((b,i)=>({bb:BasicBlock.new(i),block:b}));},
      as_mut(){return blocks;},
      as_mut_preserves_cfg(){return blocks;},
    },
    clone_kind(kind){return structuredClone(kind);},
  };
  const loc=(statement_index:number)=>({block:start,statement_index});
  return {body,start,loc,live,block,end,patch:MirPatch.new(body)};
}

test("single insertions, empty blocks and repeated locations keep original spans and FIFO order",()=>{
  for(let size=0;size<=8;size++)for(let count=0;count<12;count++){
    const {patch,block,body,live,loc,end}=fixture(size);
    const before=block.statements.slice();
    const slots=Array.from({length:size+1},()=>new Array<number>());
    for(let j=0;j<count;j++){
      const i=(j*j*7+3*j+count)%(size+1);
      slots[i].push(32+j);
      patch.add_statement(loc(i),live(32+j));
    }
    const place:Place<unknown>={local:Local.new(1),projection:[]};
    const rv:Rvalue<unknown>={kind:"CopyForDeref",CopyForDeref:place};
    if(count>1)patch.add_assign(loc(size),place,rv);
    expect(block.statements).toEqual(before);
    patch.apply(body);
    let j=0;
    for(let i=0;i<slots.length;i++){
      for(const n of slots[i]){
        const entry=block.statements[j++];
        expect(entry.kind).toEqual(live(n));
        expect(entry.source_info).toBe(before[i]?.source_info??end);
      }
      if(i<size)expect(block.statements[j++]).toBe(before[i]);
    }
    if(count>1){
      const {kind,source_info}=block.statements[j++];
      expect(source_info).toBe(end);
      if(kind.kind!=="Assign")throw Error("assignment expected");
      expect(kind.Assign.lhs).toBe(place);
      expect(kind.Assign.rvalue).toBe(rv);
    }
    expect(block.statements).toHaveLength(j);
  }
});

test("local edits guard the initial body, reject duplicate patches and do not wrap JS indices",()=>{
  const {patch,body,start,block,loc,live,end}=fixture(1);
  patch.patch_terminator(start,TerminatorKind.Unreachable);
  expect(()=>patch.patch_terminator(start,TerminatorKind.Return)).toThrow();
  patch.mutate_terminator(body,start,slot=>{slot.value=TerminatorKind.UnwindResume;});
  patch.apply(body);
  expect(block.terminator.kind).toBe(TerminatorKind.UnwindResume);
  expect(block.statements.length).toBe(1);
  const p=MirPatch.new(body);
  expect(()=>p.block(body,BasicBlock.new(1))).toThrow(RangeError);
  expect(p.source_info_for_location(body,loc(2**32))).toBe(end);
  expect(()=>p.local_ty(Local.new(0))).toThrow();
  p.new_temp(ty,span);
  p.apply(body);
  const later=MirPatch.new(body);
  expect(later.new_temp(ty,span)).toBe(Local.new(1));
  expect(()=>later.local_ty(Local.new(0))).toThrow(RangeError);
  for(const index of [-1,2,2**32,0.25]){
    const bad=MirPatch.new(body);
    bad.add_statement(loc(index),live(5));
    expect(()=>bad.apply(body)).toThrow(RangeError);
    const badNop=MirPatch.new(body);
    badNop.nop_statement(loc(index));
    expect(()=>badNop.apply(body)).toThrow(RangeError);
  }
});

test("a queued nop also reaches statements in freshly appended blocks",()=>{
  const {patch,body,block,live,end}=fixture(1);
  const extra=BasicBlockData.new<unknown>({source_info:end,kind:TerminatorKind.Return},true);
  const statement=Statement.new(end,live(9));
  extra.statements.push(statement);
  const bb=patch.new_block(extra);
  patch.nop_statement({block:bb,statement_index:0});
  patch.apply(body);
  expect(body.basic_blocks.at(bb)).toBe(extra);
  expect(extra.statements[0]).toBe(statement);
  expect(statement.kind).toBe(StatementKind.Nop);
  expect(block.statements[0].kind).toEqual(live(0));
});

test("make_nop retains AssignRef only when requested and a second nop is harmless",()=>{
  const place:Place<unknown>={local:Local.new(0),projection:[]};
  const from:Place<unknown>={local:Local.new(1),projection:[]};
  const borrow:Rvalue<unknown>={kind:"Ref",Ref:[region,{tag:"Shared"},from]};
  const source=SourceInfo.outermost(span);
  const stmt=Statement.new(source,StatementKind.Assign({lhs:place,rvalue:borrow}));
  stmt.make_nop(false);
  stmt.make_nop(false);
  expect(stmt.kind).toBe(StatementKind.Nop);
  expect(stmt.debuginfos).toEqual([{kind:"AssignRef",AssignRef:[place.local,from]}]);
  const noDebug=Statement.new(source,StatementKind.Assign({lhs:place,rvalue:borrow}));
  noDebug.make_nop(true);
  expect(noDebug.debuginfos).toHaveLength(0);
  const other=Statement.new<unknown>(source,{kind:"Nop"});
  other.make_nop(false);
  expect(other.debuginfos).toHaveLength(0);
  const missing=Statement.new<unknown>(source,{kind:"StorageLive",StorageLive:from.local});
  expect(()=>missing.make_nop(false)).toThrow("debuginfo is not yet supported.");
  expect(missing.kind).toBe(StatementKind.Nop);
});
