// Receiver extension for guarded event emission. Match all wrapper edges,
// fields and callback bodies, including the explicit join after a split.
import {groupEnd} from "./rust";
import {bind,inside,print,read,type Captures} from "./choice-head";
import type {Row} from "./item-syntax";
import {pointInputs} from "./point-inputs";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

// Direct and expression-derived point methods may appear any number of
// times and in either order. Keep their own local bindings and payloads.
function guardedPoints(body:Row,tcx:Row){
  const handlers:Captures[]=[];
  let i=0;
  const start=`pub(crate) fn @method(&mut self,@block:BasicBlock,@info:SourceInfo,`;
  const guard=`,){if !self.tcx.sess.instrument_coverage(){return;}`;
  const send=`self.@send(@block,@info,PointKind::@case,@id);}`;
  while(body[i]==="pub"){
    const open=body.indexOf("{",i);
    need(open>=0,"expected method body");
    const end=groupEnd(body,open),part=body.slice(i,end);
    const f=bind(part,start+"@id:HirId"+guard+send,{tcx})??
      bind(part,start+"@expr:&thir::Expr<'@tcx>"+guard+"let @id=self.@recover(@expr);"+send,{tcx});
    if(!f)break;
    for(const [v] of Object.values(f))typeName(v);
    const vars=[f.block,f.info,f.id,f.expr].filter(Boolean).map(r=>r[0]);
    need(new Set(vars).size===vars.length&&!vars.includes("PointKind"),"shadowed point argument");
    handlers.push(f);
    i=end;
  }
  return {handlers,rest:body.slice(i)};
}

function render(f:Captures){
  const arg=f.expr?"@expr: thir.Expr<@tcx>":"@id: HirId";
  const recover=f.expr?"        let @id = this.@recover(@expr);\n":"";
  return print(f,`    @method(
        @block: BasicBlock,
        @info: SourceInfo,
        ${arg},
    ) {
        if (!this.tcx.sess.instrument_coverage()) {
            return;
        }
${recover}        this.@send(@block, @info, PointKind.@case, @id);
    }`);
}

function parse(row:Row){
  const head=read(row,"impl<'@tcx> Builder<'_, '@tcx> @@body");
  const {handlers,rest}=guardedPoints(inside(head.body),head.tcx);
  const a=read(rest,`
    pub(crate) fn @push_coverage_points_for_branch_outcomes(
        &mut self,
        @scrutinee_expr: &thir::Expr<'@tcx>,
        @true_block: BasicBlock,
        @false_block: BasicBlock,
    ) {
        if !self.tcx.sess.instrument_coverage_branch() {
            return;
        }
        let @hir_id = self.@recover_hir_id_for_expr(@scrutinee_expr);
        let @source_info = self.source_info(@scrutinee_expr.span);
        let @pk_branch_outcome = |@outcome: bool| PointKind::BranchOutcome { outcome };
        self.@push_coverage_point_inner(@true_block, @source_info, @pk_branch_outcome(true), @hir_id);
        self.@push_coverage_point_inner(@false_block, @source_info, @pk_branch_outcome(false), @hir_id);
    }
    fn @recover_hir_id_for_expr(&self, @expr: &thir::Expr<'@tcx>) -> HirId {
        HirId { owner: self.hir_id.owner, local_id: @expr.temp_scope_id }
    }
    fn @push_coverage_point_inner(
        &mut self,
        @block: BasicBlock,
        @source_info: SourceInfo,
        @point_kind: PointKind,
        @hir_id: HirId,
    ) {
        assert!(self.tcx.sess.instrument_coverage());
        let @stmt = Statement::new(
            @source_info,
            mir::StatementKind::Coverage(CoverageKind::Point { point_kind, hir_id }),
        );
        self.cfg.push(@block, @stmt);
    }
    pub(crate) fn @visit_coverage_standalone_condition(
        &mut self,
        @expr_id: thir::ExprId,
        @place: mir::Place<'@tcx>,
        @block: &mut BasicBlock,
    ) {
        if !self.tcx.sess.instrument_coverage_condition() {
            return;
        };
        let mut @expr = &self.thir[@expr_id];
        while let thir::ExprKind::ValueExpr { source: @inner }
        | thir::ExprKind::Scope { value: @inner, .. } = @expr.kind
        {
            @expr = &self.thir[@inner];
        }
        if let thir::ExprKind::LogicalOp { .. } = @expr.kind {
            return;
        }
        let @source_info = self.source_info(@expr.span);
        let @true_block = self.cfg.start_new_block();
        let @false_block = self.cfg.start_new_block();
        self.cfg.terminate(
            *@block,
            @source_info,
            mir::TerminatorKind::if_(mir::Operand::Copy(@place), @true_block, @false_block),
        );
        self.@push_coverage_points_for_branch_outcomes(@expr, @true_block, @false_block);
        let @join_block = self.cfg.start_new_block();
        self.cfg.goto(@true_block, @source_info, @join_block);
        self.cfg.goto(@false_block, @source_info, @join_block);
        *@block = @join_block;
    }
`,{tcx:head.tcx});
  for(const id of ["point_kind","hir_id","outcome"])need(a[id][0]===id,"shorthand point field");
  const names=new Set("Builder BuilderState PointKind CoverageKind thir mir assert Statement source_scope cfg constructor prototype".split(" "));
  for(const [k] of Object.values(a)){
    const name=typeName(k);
    need(!names.has(name),"shadowed coverage binding "+name);
    names.add(name);
  }
  for(const f of handlers){
    need(f.send[0]===a.push_coverage_point_inner[0]&&(!f.recover||f.recover[0]===a.recover_hir_id_for_expr[0]),
      "unknown point dispatch");
    need(!names.has(f.method[0]),"duplicate point method");
    names.add(f.method[0]);
  }
  return {a,handlers};
}
export function pointEmitter(tokens:Row,get:()=>RecordIndex){
  if(!["instrument_coverage","CoverageKind","BranchOutcome","temp_scope_id","start_new_block","ValueExpr"]
    .every(k=>tokens.includes(k)))return;
  const {d,emit,notes,handlers}=visitorSource(tokens,parse);
  const path=pointInputs(get(),d,handlers.map(f=>f.case[0]));
  return emit`import { HirId, CoverageKind, PointKind, mir, BasicBlock, SourceInfo, Statement, thir, BuilderState, bool, assert } from ${JSON.stringify(path)};

export abstract class Builder<@tcx> extends BuilderState<@tcx> {
${handlers.map(f=>notes(4,"fn",f.method[0])+render(f)+"\n\n").join("")}${notes(4,"fn","push_coverage_points_for_branch_outcomes")}    @push_coverage_points_for_branch_outcomes(
        @scrutinee_expr: thir.Expr<@tcx>,
        @true_block: BasicBlock,
        @false_block: BasicBlock,
    ) {
        if (!this.tcx.sess.instrument_coverage_branch()) {
            return;
        }

        let @hir_id = this.@recover_hir_id_for_expr(@scrutinee_expr);
        let @source_info = this.source_info(@scrutinee_expr.span);
        let @pk_branch_outcome = (@outcome: bool): PointKind => ({ tag: "BranchOutcome", BranchOutcome: { @outcome } });
        this.@push_coverage_point_inner(@true_block, @source_info, @pk_branch_outcome(true), @hir_id);
        this.@push_coverage_point_inner(@false_block, @source_info, @pk_branch_outcome(false), @hir_id);
    }

${notes(4,"fn","recover_hir_id_for_expr")}    private @recover_hir_id_for_expr(@expr: thir.Expr<@tcx>): HirId {
${notes(8,"HirId","{","owner")}        return { owner: this.hir_id.owner, local_id: @expr.temp_scope_id };
    }

${notes(4,"fn","push_coverage_point_inner")}    private @push_coverage_point_inner(
        @block: BasicBlock,
        @source_info: SourceInfo,
        @point_kind: PointKind,
        @hir_id: HirId,
    ) {
        assert(this.tcx.sess.instrument_coverage());

        let @stmt = Statement.new<@tcx>(
            @source_info,
            mir.StatementKind.Coverage(CoverageKind.Point({ @point_kind, @hir_id })),
        );
        this.cfg.push(@block, @stmt);
    }

${notes(4,"fn","visit_coverage_standalone_condition")}    @visit_coverage_standalone_condition(
        @expr_id: thir.ExprId,
        @place: mir.Place<@tcx>,
${notes(8,"block",":")}        @block: { value: BasicBlock },
    ) {
${notes(8,"if","!")}        if (!this.tcx.sess.instrument_coverage_condition()) {
            return;
        }

${notes(8,"let","mut","expr")}        let @expr = this.thir.at(@expr_id);
        while (@expr.kind.tag === "ValueExpr" || @expr.kind.tag === "Scope") {
            const @inner = @expr.kind.tag === "ValueExpr" ? @expr.kind.source : @expr.kind.value;
            @expr = this.thir.at(@inner);
        }
${notes(8,"if","let")}        if (@expr.kind.tag === "LogicalOp") {
            return;
        }

${notes(8,"let","source_info")}        let @source_info = this.source_info(@expr.span);
        let @true_block = this.cfg.start_new_block();
        let @false_block = this.cfg.start_new_block();
        this.cfg.terminate(
            @block.value,
            @source_info,
            mir.TerminatorKind.if_(mir.Operand.Copy(@place), @true_block, @false_block),
        );

        this.@push_coverage_points_for_branch_outcomes(@expr, @true_block, @false_block);

        let @join_block = this.cfg.start_new_block();
        this.cfg.goto(@true_block, @source_info, @join_block);
        this.cfg.goto(@false_block, @source_info, @join_block);
${notes(8,"*","block")}        @block.value = @join_block;
    }
}
${notes(0)}`;
}
