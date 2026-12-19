import {groups} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,projection,select,upstream,writeFragments} from "./projection";

export async function mirBindingsFragment(input?:string){
  const file="rustc_mir_build/src/builder/matches/mod",t=await upstream(file,input);
  const impls=groups(t,"impl","Builder");
  const bindings=impls.find(impl=>impl.body.includes("expr_into_pattern") && impl.body.includes("storage_live_binding"))!;
  const declare=impls.find(impl=>impl.body.includes("for_arm_body") && impl.body.includes("declare_binding"))!;
  const source=macroUses(t,["BindingMode","TempLifetime","Ty","Span","Symbol","OutsideGuard","LintLevel","BlockAnd","BlockAndExtension","Builder"]);
  source.push(select(t,"use rustc_middle::mir::*;","use rustc_middle::thir::{self,*};").join(" "),bindings.head.join(" ")+" {");
  const out=['import { BindingMode, Span, OutsideGuard, LintLevel, BlockAnd, BasicBlock, ExprId, Pat, PatBinding, SourceScope, SourceInfo, Place, Statement, StatementKind, ScheduleDrops, LocalVarId, Mutability, unpack, Operand, if_, LowerIfCondArgs } from "../../../../../src/mir-builder";',
    'import { Builder as Base } from "../expr/stmt.partial";',"","export abstract class Builder<tcx> extends Base<tcx> {"];
  const method=methods(bindings.body,source,out);
  method("lower_if_condition","(block: BasicBlock, expr_id: ExprId, args: LowerIfCondArgs): [BasicBlock, BasicBlock]",[
    "let this=self;let expr=&this.thir[expr_id];let expr_span=expr.span;match expr.kind{",
    "ExprKind::Scope{region_scope,hir_id,value}=>{let source_info=this.source_info(expr_span);this.in_scope((region_scope,source_info),LintLevel::Explicit(hir_id),|this|{this.push_coverage_point_for_expr(block,source_info,hir_id);this.lower_if_condition(block,value,args)})}",
    "_=>{let mut block=block;let temp_scope=args.temp_scope_override.unwrap_or_else(||this.local_scope());let mutability=Mutability::Mut;let place=unpack!(block=this.as_temp(block,TempLifetime{temp_lifetime:Some(temp_scope),backwards_incompatible:None},expr_id,mutability));",
    "let operand=Operand::Move(Place::from(place));let true_block=this.cfg.start_new_block();let false_block=this.cfg.start_new_block();let term=TerminatorKind::if_(operand,true_block,false_block);",
    "let source_info=this.source_info(expr_span);this.cfg.terminate(block,source_info,term);this.break_from_if_then_scope(false_block,source_info);true_block.unit()}}"
  ],`let expr = this.thir.exprs.get(expr_id);
let expr_span = expr.span;
if (expr.kind.tag === "Scope") {
    let {region_scope, hir_id, value} = expr.kind;
    let source_info = this.source_info(expr_span);
    return this.in_condition_scope({region_scope, source_info}, LintLevel.Explicit(hir_id), () => {
        this.push_coverage_point_for_expr(block, source_info, hir_id);
        return this.lower_if_condition(block, value, args);
    });
}
let temp_scope = args.temp_scope_override ?? this.local_scope();
let mutability = Mutability.Mut;
let result = this.as_temp(
    block, {temp_lifetime: temp_scope, backwards_incompatible: null}, expr_id, mutability,
);
block = result.block;
let place = result.value;
let operand = Operand.Move(Place.from(place));
let true_block = this.cfg.start_new_block();
let false_block = this.cfg.start_new_block();
let term = if_(operand, true_block, false_block);
let source_info = this.source_info(expr_span);
this.cfg.terminate(block, source_info, term);
return [true_block, false_block];`);
  method("expr_into_pattern","(block: BasicBlock, irrefutable_pat: Pat<tcx>, initializer_id: ExprId): BlockAnd<void>",[
    "match irrefutable_pat.kind{PatKind::Binding{mode:BindingMode(ByRef::No,_),var,subpattern:None,..}=>{let place=self.storage_live_binding(block,var,irrefutable_pat.span,false,OutsideGuard,ScheduleDrops::Yes,);block=self.expr_into_dest(place,block,initializer_id).into_block();",
    "self.schedule_drop_for_binding(var,irrefutable_pat.span,OutsideGuard);block.unit()}",
    "_=>{let place_builder=unpack!(block=self.lower_scrutinee(block,initializer_id));self.place_into_pattern(block,irrefutable_pat,place_builder,true)}}"
  ],`if (irrefutable_pat.kind instanceof PatBinding) {
    let variable = irrefutable_pat.kind.var;
    let place = self.storage_live_binding(
        block, variable, irrefutable_pat.span, false, OutsideGuard, ScheduleDrops.Yes,
    );
    block = self.expr_into_dest(place, block, initializer_id).block;
    self.schedule_drop_for_binding(variable, irrefutable_pat.span, OutsideGuard);
    return BlockAnd.unit(block);
}
let place_builder = unpack(b => block = b, self.lower_scrutinee(block, initializer_id));
return self.place_into_pattern(block, irrefutable_pat, place_builder, true);`);
  method("declare_bindings","(visibility_scope: SourceScope, scope_span: Span, pattern: Pat<tcx>, guard: null, opt_match_place: [null, Span] | null)",[
    "self.visit_primary_bindings_special(pattern,&ProjectedUserTypesNode::None,&mut |this,name,mode,var,span,ty,user_tys|{let saved_scope=this.source_scope;",
    "let vis_scope=*visibility_scope.get_or_insert_with(||this.new_source_scope(scope_span,LintLevel::Inherited));let source_info=SourceInfo{span,scope:this.source_scope};",
    "this.declare_binding(source_info,vis_scope,name,mode,var,ty,user_tys,ArmHasGuard(guard.is_some()),opt_match_place.map(|(x,y)|(x.cloned(),y)),pattern.span,);this.source_scope=saved_scope;},);","visibility_scope"
  ],`self.visit_primary_bindings_special(pattern, (name, mode, variable, span, ty) => {
    let saved_scope = this.source_scope;
    let vis_scope = visibility_scope ?? this.new_source_scope(scope_span, LintLevel.Inherited);
    let source_info = {span, scope: this.source_scope};
    this.declare_binding(source_info, vis_scope, name, mode, variable, ty, opt_match_place, pattern.span);
    this.source_scope = saved_scope;
});
return visibility_scope;`);
  method("storage_live_binding","(block: BasicBlock, variable: LocalVarId, span: Span, is_shorthand: boolean, for_guard: number, schedule_drop: ScheduleDrops): Place<tcx>",[
    "let local_id=self.var_local_id(var,for_guard);let source_info=self.source_info(span);self.cfg.push(block,Statement::new(source_info,StatementKind::StorageLive(local_id)));",
    "if let Some(region_scope)=self.region_scope_tree.var_scope(var.0.local_id)&&matches!(schedule_drop,ScheduleDrops::Yes){self.schedule_drop_storage(span,region_scope,local_id);}","Place::from(local_id)"
  ],`let local_id = self.var_local_id(variable, for_guard);
let source_info = self.source_info(span);
self.cfg.push(block, Statement.new(source_info, StatementKind.StorageLive(local_id)));
let region_scope = self.variable_scopes.get(variable.local_id.index());
if (region_scope && schedule_drop === ScheduleDrops.Yes) {
    self.schedule_drop_storage(span, region_scope, local_id);
}
return Place.from(local_id);`);
  method("schedule_drop_for_binding","(variable: LocalVarId, span: Span, for_guard: number)",[
    "let local_id=self.var_local_id(var,for_guard);if let Some(region_scope)=self.region_scope_tree.var_scope(var.0.local_id){self.schedule_drop_value(span,region_scope,local_id);}"
  ],`let local_id = self.var_local_id(variable, for_guard);
let region_scope = self.variable_scopes.get(variable.local_id.index());
if (region_scope) {
    self.schedule_drop_value(span, region_scope, local_id);
}`);
  method("visit_primary_bindings","(pattern: Pat<tcx>, f: (node: LocalVarId, span: Span) => void)",[
    "pattern.walk_always(|pat|{if let PatKind::Binding{var,is_primary:true,..}=pat.kind{f(self,var,pat.span);}})"
  ],`if (pattern.kind instanceof PatBinding && pattern.kind.is_primary) {
    f(pattern.kind.var, pattern.span);
}`);
  method("visit_primary_bindings_special","(pattern: Pat<tcx>, f: (name: string, mode: BindingMode, id: LocalVarId, span: Span, ty: string) => void)",[
    "match pattern.kind{PatKind::Binding{name,mode,var,ty,ref subpattern,is_primary,..}=>{if is_primary{f(self,name,mode,var,pattern.span,ty,user_tys);}","}","}"
  ],`if (pattern.kind instanceof PatBinding) {
    let {name, mode, ty, is_primary} = pattern.kind;
    if (is_primary) {
        f(name, mode, pattern.kind.var, pattern.span, ty);
    }
}`);
  source.push("}",declare.head.join(" ")+" {");
  methods(declare.body,source,out)("declare_binding","(source_info: SourceInfo, visibility_scope: SourceScope, name: string, mode: BindingMode, var_id: LocalVarId, var_ty: string, opt_match_place: [null, Span] | null, pat_span: Span)",[
    "let debug_source_info=SourceInfo{span:source_info.span,scope:visibility_scope};",
    "let local=LocalDecl{mutability:mode.1,ty:var_ty,","source_info,","};",
    "let for_arm_body=self.local_decls.push(local);","self.var_debug_info.push(VarDebugInfo{name,source_info:debug_source_info,value:VarDebugInfoContents::Place(for_arm_body.into()),","});",
    "self.var_indices.insert(var_id,locals);"
  ],`let debug_source_info = {span: source_info.span, scope: visibility_scope};
let local = {mutability: mode, ty: var_ty, source_info};
let for_arm_body = self.local_decls.push(local.ty) - 1;
self.var_debug_info.push({
    name, source_info: debug_source_info, value: Place.from(for_arm_body), mode: local.mutability,
});
self.var_indices.set(var_id.local_id.index(), for_arm_body);
self.variable_scopes.set(var_id.local_id.index(), self.scopes.remainder());`);
  source.push("}");
  out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await mirBindingsFragment()]);
