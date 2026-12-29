import {run,Frame,Block,drop,cx} from "./pads-aot";
import {MirPatch} from "../output/rustc_mir_transform/src/patch";
import {BasicBlock,TerminatorKind} from "../output/rustc_mir_transform/src/patch.inputs";
import {RemoveNoopLandingPads} from "../output/rustc_mir_transform/src/remove_noop_landing_pads";

console.log(run());
const first=drop(1,{tag:"Cleanup",data:BasicBlock.new(2)}),last=new Block(TerminatorKind.Return);
first.is_cleanup=last.is_cleanup=false;
const body=new Frame([first,last,new Block(TerminatorKind.UnwindResume)]);
const patch=MirPatch.new<unknown>(body);
if(patch.resume_block()!==2)throw Error("existing resume");
patch.apply(body);
new RemoveNoopLandingPads<unknown>().run_pass(cx,body);
if(body.basic_blocks.len()!==3||first.terminator.unwind_mut()?.value.tag!=="Continue")throw Error("resume reuse");
console.log("reused");
