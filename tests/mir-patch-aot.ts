import {MirPatch} from "../output/rustc_mir_transform/src/patch";
import {BasicBlock, BasicBlockData, Local, LocalInfo, SourceInfo, Statement, TerminatorKind, UnwindTerminateReason,
  type Body,type Location,type Place,StatementKind} from "../output/rustc_mir_transform/src/patch.inputs";
import {span,ty} from "./mir-handles";

function check(ok:boolean,why:string){if(!ok)throw Error(why);}

type Block=BasicBlockData<unknown>;
const source=SourceInfo.outermost(span);
function block(kind:TerminatorKind<unknown>,cleanup=false):Block{
  return BasicBlockData.new<unknown>({source_info:source,kind},cleanup);
}
function at(index:number,statement_index=0):Location{
  return {block:BasicBlock.new(index),statement_index};
}
function live(n:number):StatementKind<unknown>{return {kind:"StorageLive",StorageLive:Local.new(n)};}
class Blocks {
  changes=0;
  preserves=0;
  constructor(readonly values:Block[]){}
  at(bb:BasicBlock){
    const a=this.values,i=bb>>>0;
    if(i>=a.length)throw RangeError("block");
    return a[i];
  }
  len(){return this.values.length;}
  iter_enumerated(){
    const pairs:[BasicBlock,Block][]=[];
    for(let i=0;i<this.values.length;i++)pairs.push([BasicBlock.new(i),this.values[i]]);
    return pairs;
  }
  as_mut(){this.changes++;return this.values;}
  as_mut_preserves_cfg(){this.preserves++;return this.values;}
}

export function exercise(){
  const start=BasicBlock.new(0),next=BasicBlock.new(1);
  const blocks=new Blocks([]);
  blocks.values.push(block(TerminatorKind.Goto(next, [])));
  blocks.values.push(block(TerminatorKind.Unreachable,true));
  blocks.values.push(block(TerminatorKind.UnwindResume,true));
  blocks.values.push(block(TerminatorKind.UnwindTerminate(UnwindTerminateReason.InCleanup),true));
  blocks.values.push(block(TerminatorKind.Unreachable,false));
  blocks.values.push(block(TerminatorKind.UnwindResume,true));
  let copies=0;
  const body:Body<unknown>={
    span,local_decls:[],basic_blocks:blocks,
    clone_kind(kind){
      copies++;
      if(kind.tag==="Goto")return TerminatorKind.Goto(kind.target, kind.loop_hint_attrs.slice());
      throw Error("unexpected clone");
    }
  };
  const first=SourceInfo.outermost(span),second=SourceInfo.outermost(span);
  const old=blocks.at(start).statements;
  old.push(Statement.new(first,live(8)),Statement.new(second,live(9)));
  blocks.at(BasicBlock.new(5)).statements.push(Statement.new(source,live(6)));
  const patch=MirPatch.new(body);
  check(patch.resume_block()===2&&patch.unreachable_cleanup_block()===1,"reuse empty blocks");
  check(patch.unreachable_no_cleanup_block()===4,"cleanup distinction");
  check(patch.terminate_block(UnwindTerminateReason.InCleanup)===3,"cached reason");
  check(patch.terminate_block(UnwindTerminateReason.Abi)===6&&patch.terminate_block(UnwindTerminateReason.Abi)===6,"new reason");
  const created=patch.new_block(block(TerminatorKind.Return));
  check(created===7&&patch.block(body,created).terminator.kind.tag==="Return","pending block");
  check(patch.source_info_for_location(body,at(0))===first&&patch.source_info_for_location(body,at(7))===source,"source lookup");
  check(patch.new_local_with_info(ty,span,{tag:"DerefTemp"})===0&&patch.new_temp(ty,span)===1,"fresh locals");
  check(patch.local_ty(Local.new(1))===ty&&body.local_decls.length===0,"delayed local");
  patch.nop_statement(at(0,1));
  const place:Place<unknown>={local:Local.new(0),projection:[]};
  patch.add_assign(at(0,2),place,{kind:"CopyForDeref",CopyForDeref:place});
  patch.add_statement(at(0,1),live(2));
  patch.add_statement(at(7),live(4));
  patch.add_statement(at(0,0),live(1));
  patch.add_statement(at(0,1),live(3));
  for(let n=0;n<2;n++)patch.mutate_terminator(body,start,k=>{
    if(n===0){
    if(k.value.tag!=="Goto")throw Error("goto expected");
    k.value.target=created;
  }else{
    check(k.value.tag==="Goto"&&k.value.target===created,"repeat mutation");
  }
  });
  const original=blocks.at(start).terminator.kind;
  check(original.tag==="Goto"&&original.target===next&&copies===1&&patch.is_term_patched(start),"copy on first mutation");
  patch.patch_terminator(BasicBlock.new(5),TerminatorKind.Unreachable);
  patch.add_statement(at(5),live(2));
  check(blocks.len()===6&&old.length===2&&blocks.changes===0,"deferred edits");
  patch.apply(body);
  check(blocks.changes===1&&blocks.preserves===0&&blocks.len()===8,"invalidate once");
  check(body.local_decls.length===2&&body.local_decls[0].is_deref_temp()&&
        body.local_decls[1].local_info.as_mut().unwrap_crate_local().value===LocalInfo.Boring,"local info");
  check(blocks.at(BasicBlock.new(5)).statements.length===0&&blocks.at(BasicBlock.new(7)).statements[0].source_info===source,"unreachable and single insert");
  const data=blocks.at(start),entries=data.statements;
  check(data.terminator.kind.tag==="Goto"&&data.terminator.kind.target===created,"patched terminator");
  check(entries[4].kind===StatementKind.Nop&&entries[1]===old[0]&&entries[4]===old[1],"nop and identity");
  const expected=[live(1),live(8),live(2),live(3),StatementKind.Nop,StatementKind.Assign([place,{kind:"CopyForDeref",CopyForDeref:place}])];
  check(JSON.stringify(entries.map(e=>e.kind))===JSON.stringify(expected),"stable merge and assignment");
  check(entries[0].source_info===first&&entries[3].source_info===second&&entries[5].source_info===source,"old indices");
  const inline=MirPatch.new(body);
  inline.add_statement(at(0,3),live(10));
  inline.apply(body);
  check(blocks.changes===1&&blocks.preserves===1&&entries.length===7&&entries[3].source_info===second,"preserve cfg");
  const empty=new Blocks([]);
  body.basic_blocks=empty;
  const fresh=MirPatch.new(body);
  check(fresh.resume_block()===0&&fresh.unreachable_cleanup_block()===1&&fresh.unreachable_no_cleanup_block()===2,"empty caches");
  check(fresh.resume_block()===0&&fresh.terminate_block(UnwindTerminateReason.InCleanup)===3,"zero is Some");
  fresh.apply(body);
  check(empty.len()===4&&empty.values[1].is_cleanup&&!empty.values[2].is_cleanup,"new cache cleanup");
}
exercise();
