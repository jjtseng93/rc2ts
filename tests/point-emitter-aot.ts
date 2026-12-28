import {Builder} from "../output/rustc_mir_build/src/builder/coverageinfo";
import {type CFG,type HirId,type Session,type SourceInfo,type Statement,thir} from "../output/rustc_mir_build/src/builder/coverageinfo.api";
import type {TerminatorKind} from "../output/rustc_middle/src/mir/syntax.partial";
import {ItemLocalId} from "../src/hir-id";

class Options implements Session{
  enabled=false;
  branch=false;
  condition=false;
  instrument_coverage(){return this.enabled;}
  instrument_coverage_branch(){return this.branch;}
  instrument_coverage_condition(){return this.condition;}
}
class Expressions{
  reads=0;
  private readonly expressions=new Map<number,thir.Expr<null>>();
  constructor(values:thir.Expr<null>[]){for(const e of values)this.expressions.set(this.expressions.size,e);}
  at(id:number){
    this.reads++;
    const e=this.expressions.get(id);
    if(!e)throw RangeError("no expression");
    return e;
  }
}
function expr(id:number,kind:thir.Expr<null>["kind"]):thir.Expr<null>{
  return {span:{lo:id,hi:id+1},temp_scope_id:new ItemLocalId(id+20),kind};
}
function key(index:number):HirId{
  return {owner:{def_id:{local_def_index:5}},local_id:new ItemLocalId(index)};
}
class Block{
  statements:Statement<null>[]=[];
  terminator:TerminatorKind<null>|null=null;
  jump=-1;
  span=-1;
}
class Blocks implements CFG<null>{
  rows=new Map([[0,new Block()]]);
  row(id:number){
    const row=this.rows.get(id);
    if(id<0||!(row instanceof Block))throw RangeError("missing block");
    return row;
  }
  push(block:number,statement:Statement<null>){
    if(statement.debuginfos!==null)throw Error("new statement with debug infos");
    this.row(block).statements.push(statement);
  }
  start_new_block(){const id=this.rows.size;this.rows.set(id,new Block());return id;}
  terminate(block:number,source_info:SourceInfo,kind:TerminatorKind<null>){
    const row=this.row(block);
    row.terminator=kind;
    row.span=source_info.span.lo;
  }
  goto(block:number,source_info:SourceInfo,target:number){
    const row=this.row(block);
    row.jump=target;
    row.span=source_info.span.lo;
  }
}
class Context extends Builder<null>{
  readonly tcx={sess:new Options()};
  readonly cfg=new Blocks();
  readonly hir_id=key(0);
  readonly thir=new Expressions([
    expr(0,thir.ExprKind.ValueExpr(1)),expr(1,thir.ExprKind.Scope(2)),expr(2,thir.ExprKind.other("Literal")),
    expr(3,thir.ExprKind.ValueExpr(4)),expr(4,thir.ExprKind.other("LogicalOp")),
  ]);
  source_info(span:SourceInfo["span"]){return {span,scope:1};}
}
const b=new Context(),opts=b.tcx.sess,cfg=b.cfg;
const source=b.source_info({lo:9,hi:10}),block={value:0},place={local:7,projection:[]};
b.push_coverage_point_for_expr(0,source,key(5));
b.visit_coverage_standalone_condition(999,place,block);
console.log(cfg.rows.size,cfg.row(0).statements.length,b.thir.reads,block.value);
opts.enabled=true;
b.push_coverage_point_for_expr(0,source,key(5));
b.push_coverage_point_for_implicit_else(0,source,expr(6,thir.ExprKind.other("If")));
b.push_coverage_point_for_fn_end(0,source,key(7));
b.push_coverage_points_for_branch_outcomes(expr(4,thir.ExprKind.other("LogicalOp")),0,0);
opts.branch=opts.condition=true;
b.visit_coverage_standalone_condition(3,place,block);
console.log(cfg.rows.size,cfg.row(0).statements.length,b.thir.reads,block.value);
b.visit_coverage_standalone_condition(0,place,block);
console.log(cfg.rows.size,cfg.row(0).statements.length,b.thir.reads,block.value);
const split=cfg.row(0).terminator;
if(split?.tag!=="SwitchInt"||split.discr.tag!=="Copy"||split.discr.data!==place)throw Error("condition");
console.log(split.targets.target_for_value(0n),split.targets.target_for_value(1n),cfg.row(0).span);
for(const id of [0,1,2]){
  const row=cfg.row(id);
  for(const statement of row.statements){
    if(statement.kind.tag!=="Coverage")throw Error("unexpected storage statement");
    const {point_kind:p,hir_id}=statement.kind.Coverage.Point;
    console.log(id,p.tag,p.tag==="BranchOutcome"?String(p.BranchOutcome.outcome):"-",
      hir_id.owner.def_id.local_def_index,hir_id.local_id.index(),statement.source_info.span.lo);
  }
}
console.log(cfg.row(1).jump,cfg.row(2).jump,cfg.row(1).span,cfg.row(2).span);
