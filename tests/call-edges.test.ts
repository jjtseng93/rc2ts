import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {run,empty} from "./call-edges-aot";
import {Pass,AllCallEdges,CriticalCallEdges} from "../output/rustc_mir_transform/src/add_call_guards";
import {onTrace} from "../src/flow";
import {BasicBlock} from "../output/rustc_mir_transform/src/add_call_guards.api";

test("CFG edge splitting binds the two policies to checked MIR constructors and actual indexed slices",()=>
  verifyPass("add_call_guards",(source,gen)=>{
    const changed=gen(source.replaceAll("AddCallGuards","拆邊").replaceAll("AllCallEdges","全部")
      .replaceAll("pred_count","前驅數").replaceAll("generates_invoke","需展開").replace("Broke","🦀 拆分"));
    for(const part of ["enum 拆邊","全部","前驅數","需展開(","🦀 拆分"])expect(changed).toContain(part);
    for(const [before,after] of [
      ["saturating_add(1)","wrapping_add(1)"],["pred_count[destination] > 1","pred_count[destination] >= 1"],
      ["InlineAsmMacro::Asm","InlineAsmMacro::NakedAsm"],["InlineAsmOperand::Out","InlineAsmOperand::In"],
      ["has_labels ||","has_labels &&"],["TerminatorKind::goto(target)","TerminatorKind::Unreachable"],
      ["basic_blocks.extend(new_blocks);",""],["as_mut()","as_mut_preserves_cfg()"],
      ["UnwindAction::Cleanup(_)","UnwindAction::Continue"],["Some(ref mut destination)","None"],
    ]){
      const invalid=source.replace(before,after);
      expect(invalid).not.toBe(source);
      expect(()=>gen(invalid)).toThrow();
    }
  }),180_000);

test("calls and labelled inline asm split only qualifying edges and retain original targets and cleanup flags",()=>{
  const events:{pattern:string,args:unknown[]}[]=[];
  const stop=onTrace(({pattern,value})=>events.push({pattern,args:[value]}));
  try{
    for(const all of [false,true]){
      const pass=new Pass(all?AllCallEdges:CriticalCallEdges);
      expect(pass.name()).toBe("AddCallGuards");
      expect(pass.profiler_name()).toBe("mir_pass_add_call_guards");
      const graph=run(all,0);
      expect(graph.changes).toBe(1);
      const selected=all?[[0,7],[1,7],[10,7],[11,7]]:[[1,7],[3,7],[3,8],[4,7],[10,7]];
      expect(graph.added).toBe(selected.length);
      const expected=all?[14,15,null,[7,8],[7],[7,8],[7],null,null,[7,8],16,17,13,null]:
        [7,14,null,[15,16],[17],[7,8],[7],null,null,[7,8],18,7,13,null];
      for(let i=0;i<14;i++){
        const {terminator}=graph.nodes[i],k=terminator.kind;
        expect(terminator.reads).toBe(1);
        const targets=k.tag==="Call"&&k.target!==null?Number(k.target):k.tag==="InlineAsm"?[...k.targets.values]:null;
        expect(targets).toEqual(expected[i]);
      }
      for(const [i,[src,dest]] of selected.entries()){
        const from=graph.nodes[src],to=graph.at(BasicBlock.new(i+14));
        expect(to.terminator.kind.tag).toBe("Goto");
        expect(to.terminator.source_info).toBe(from.terminator.source_info);
        expect(to.is_cleanup).toBe(from.is_cleanup);
        expect(to.statements).toEqual([]);
        expect(to.after_last_stmt_debuginfos).toEqual([]);
        expect(graph.nodes[i+14].terminator.successors().map(Number)).toEqual([dest]);
      }
    }
    expect(empty().changes).toBe(0);
    expect(events).toEqual([{pattern:"Broke {} N edges",args:[5]},{pattern:"Broke {} N edges",args:[4]}]);
  }finally{stop();}
  // Nine existing incoming edges plus 247 would wrap to zero in an unchecked u8.
  expect(run(false,247).added).toBe(5);
  expect(run(true,247).added).toBe(251);
});

test("individual and mixed edit passes agree under JIT and Native AOT",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-edges-"));
  try{
    for(const name of ["add_call_guards","add_call_guards.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    const snapshot=[false,true].map(all=>JSON.stringify(run(all,0))).join("\n")+"\n5 251 0";
    for(const [file,want] of [["call-edges-aot.ts",snapshot],["call-edges-mixed-aot.ts","10\n10 7 3\n5 4"]]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe(want);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
