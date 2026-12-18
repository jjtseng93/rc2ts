import {CFG} from "../output/rustc_mir_build/src/builder/cfg.partial";
import {SourceInfo} from "../src/mir-cfg";
import {DUMMY_SP} from "../src/parse-compat";

const cfg=new CFG();
const source=SourceInfo.outermost(DUMMY_SP);
const entry=cfg.start_new_block(),exit=cfg.start_new_block(),cleanup=cfg.start_new_cleanup_block();
cfg.goto(entry,source,exit);
cfg.terminate(exit,source,{tag:"Return"});
cfg.terminate(cleanup,source,{tag:"Unreachable"});
console.log(cfg.assert_terminator(entry).kind.tag,cfg.assert_terminator_mut(exit).kind.tag);
for(const bb of cfg.into_basic_blocks().raw)console.log(bb.terminator.kind.tag,bb.is_cleanup);
