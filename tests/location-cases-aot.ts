import {strictly_dominates} from "../output/rustc_middle/src/mir/tests";
import {SourceInfo,BasicBlockData,Location} from "../output/rustc_middle/src/mir/mod.points";
import {Terminator,TerminatorKind} from "../output/rustc_middle/src/mir/terminator.points";
import {Statement} from "../output/rustc_middle/src/mir/statement.points";
import {StatementKind} from "../output/rustc_middle/src/mir/tests.inputs";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks";
import {IndexVec} from "../output/rustc_middle/src/mir/basic_blocks.graph";
import {DUMMY_SP} from "../src/token-compat";

export function verifyLocations(){
    strictly_dominates();
    const source_info=SourceInfo.outermost(DUMMY_SP);
    const kind=TerminatorKind.goto(0);
    const term=Object.assign(new Terminator(),{source_info,kind});
    if(term.identical_successor()!==0||term.unwind()!==null||term.unwind_mut()!==null)throw Error("unwind");
    term.successors_mut(t=>t+1);
    const iter=term.successors();
    if(kind.as_goto()!==1||iter.next_back()!==1||iter.next()!==null||kind.loop_hint_attrs.length)throw Error("edge");
    const data=BasicBlockData.new(term,false);
    const stmt=Statement.new(source_info,StatementKind.Nop);
    data.statements.push(stmt);
    if(stmt.debuginfos!==null||data.after_last_stmt_debuginfos!==null||data.is_cleanup||stmt.source_info.scope!==0)
        throw Error("source information");
    const blocks=IndexVec.new<BasicBlockData<unknown>>();
    blocks.push(data);
    blocks.push(BasicBlockData.new(term,false));
    const dom=BasicBlocks.new(blocks).dominators();
    const a=Location.START,b=new Location(0,0),c=b.successor_within_block();
    if(!a.dominates(b,dom)||b.strictly_dominates(a,dom)||c.strictly_dominates(b,dom))throw Error("location equality");
    return TerminatorKind.name(kind)+" "+TerminatorKind.name({tag:"SwitchInt"})+" "+c.statement_index;
}
if(import.meta.main)console.log(verifyLocations());
