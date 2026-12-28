import {extract_branch_spans} from "../output/rustc_mir_transform/src/coverage/branch";
import type {mir,hir,HirId,Span,TyCtxt,CoverageGraph} from "../output/rustc_mir_transform/src/coverage/branch.api";
import {BasicCoverageBlock} from "../output/rustc_middle/src/mir/coverage";
import type {fmt} from "../output/rustc_middle/src/mir/coverage.api";
import {ScanRows,PeekRows} from "../src/filtered-sequence";

class Location implements Span {
  constructor(readonly lo:number,readonly hi:number){}
  to(end:Span){
    if(!(end instanceof Location))throw Error("expected source range");
    return new Location(Math.min(this.lo,end.lo),Math.max(this.hi,end.hi));
  }
}
class Local {
  constructor(readonly value:number){}
  index(){return this.value;}
}
class Key implements HirId {
  owner:{def_id:{local_def_index:number}};
  local_id:Local;
  constructor(id:number,owner=0){
    this.owner={def_id:{local_def_index:owner}};
    this.local_id=new Local(id);
  }
  debug(f:fmt.Formatter){return f.write_str("🦀");}
}
function input(id:number){return {hir_id:new Key(id),span:new Location(id,id+1)};}
function expr(id:number,kind:hir.ExprKind):hir.Node{
  return {tag:"Expr",Expr:{hir_id:new Key(id),span:new Location(id,id+1),kind}};
}
class Context implements TyCtxt<unknown> {
  hir_node(id:HirId):hir.Node{
    const n=id.local_id.index();
    if(n===6)return {tag:"Item"};
    if(n===7)throw Error("unpaired");
    return expr(n,{tag:"Lit"});
  }
  hir_parent_iter(id:HirId) {
    const n=id.local_id.index(),rows:[HirId,hir.Node][]=[];
    if(n===0&&id.owner.def_id.local_def_index===0){
      rows.push([new Key(10),expr(10,{tag:"Cast",cast_arg:input(0)})]);
      rows.push([new Key(11),expr(11,{tag:"Unary",op:"Not",not_arg:input(10)})]);
      rows.push([new Key(12),expr(12,{tag:"Let",let_expr:{init:input(11)}})]);
      rows.push([new Key(13),expr(13,{tag:"Unary",op:"Not",not_arg:input(12)})]);
    }
    if(n>=1&&n<=4)rows.push([new Key(15),{tag:"LetStmt",LetStmt:{
      pat:{span:new Location(0,1)},init:n===2?null:input(n===3?33:n),els:n===4?null:{}
    }}]);
    if(n===5)rows.push([new Key(16),expr(16,{tag:"Unary",op:"Not",not_arg:input(4)})]);
    return new PeekRows(rows);
  }
  hir_span(id:HirId){
    const lo=100*id.owner.def_id.local_def_index+id.local_id.index();
    return new Location(lo,lo+1);
  }
}
function block(outcome:boolean,duplicate=false){
  const statements=new ScanRows<mir.Statement>();
  statements.push({kind:{tag:"Nop"}});
  statements.push({kind:{tag:"Coverage",Coverage:{tag:"VirtualCounter",VirtualCounter:{bcb:BasicCoverageBlock.ZERO}}}});
  const record=(id:number,owner:number)=>statements.push({kind:{tag:"Coverage",Coverage:{
    tag:"Point",Point:{hir_id:new Key(id,owner),point_kind:{tag:"BranchOutcome",BranchOutcome:{outcome}}}
  }}});
  record(0,0);
  if(!duplicate){
    record(0,1);
    for(let i=1;i<=(outcome?7:6);i++)record(i,0);
  }
  return new Block(statements);
}
class Block { constructor(public statements:ScanRows<mir.Statement>){} }
class Node { constructor(public basic_blocks:number[]){} }
class Graph implements CoverageGraph {
  iter_enumerated(){
    const rows:[BasicCoverageBlock,Node][]=[];
    for(let i=0;i<3;i++)rows.push([BasicCoverageBlock.from_usize(i),new Node([i])]);
    return rows;
  }
}
const graph=new Graph();
const body={basic_blocks:[block(true),block(false),block(true,true)]};
for(const {span,true_bcb,false_bcb} of extract_branch_spans(new Context(),body,graph)){
  if(!(span instanceof Location))throw Error("lost span");
  console.log(span.lo,span.hi,true_bcb,false_bcb);
}
