import {test,expect} from "bun:test";
import {mirSyntax,mirBlocks,mirCfg} from "../src/mir-fragment";
import {CFG} from "../output/rustc_mir_build/src/builder/cfg.partial";
import {SourceInfo} from "../src/mir-cfg";
import {DUMMY_SP} from "../src/parse-compat";
import {CallSource} from "../output/rustc_middle/src/mir/syntax.partial";

test("regenerate MIR syntax, block data and CFG from rustc",async()=>{
  for(const generate of [mirSyntax,mirBlocks,mirCfg]){
    const {target,ts}=await generate();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const src=await Bun.file("compiler/rustc_mir_build/src/builder/cfg.rs").text();
  expect((await mirCfg(src.replace("new(), false","new(), true"))).ts).not.toContain("new(), false");
  await expect(mirCfg(src.replace("*is_cleanup,","false,"))).rejects.toThrow();
});

test("a block requires exactly one terminator and preserves its cleanup flag",()=>{
  const cfg=new CFG(),source=SourceInfo.outermost(DUMMY_SP);
  const a=cfg.start_new_block(),b=cfg.start_new_block(),c=cfg.start_new_cleanup_block();
  expect(()=>cfg.assert_terminator(a)).toThrow("unterminated");
  expect(()=>cfg.into_basic_blocks()).toThrow("unterminated");
  const next=cfg.goto(a,source,b);
  expect(()=>cfg.terminate(a,source,{tag:"Return"})).toThrow("already terminated");
  expect(cfg.assert_terminator_mut(a)).toBe(next);
  cfg.terminate(b,source,{tag:"Return"});
  cfg.terminate(c,source,{tag:"Unreachable"});
  const blocks=cfg.into_basic_blocks();
  expect(blocks.get(a).terminator.kind).toEqual({tag:"Goto",target:b,loop_hint_attrs:[]});
  expect(blocks.get(c).is_cleanup).toBe(true);
  expect(blocks.get(b).is_cleanup).toBe(false);
  expect(()=>cfg.assert_terminator(3)).toThrow();
});

test("MIR call retains destination, successor and argument span",()=>{
  const cfg=new CFG(),source=SourceInfo.outermost(DUMMY_SP);
  const a=cfg.start_new_block(),b=cfg.start_new_block();
  const call=cfg.terminate(a,source,{tag:"Call",target:b,call_source:CallSource.Normal,
    func:{tag:"Constant",data:{span:DUMMY_SP,user_ty:null,const_:{ty:"f",value:null}}},
    args:[{node:{tag:"Move",data:{local:1,projection:[]}},span:DUMMY_SP}],
    destination:{local:0,projection:[]},unwind:{tag:"Continue"},fn_span:DUMMY_SP});
  cfg.terminate(b,source,{tag:"Return"});
  expect(cfg.into_basic_blocks().get(a).terminator).toBe(call);
});
