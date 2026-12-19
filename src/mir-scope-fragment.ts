import {groups} from "./fragment";
import {methods,projection,select,upstream,writeFragments} from "./projection";
import {macroUses} from "./mbe-fragment";

export async function mirScopeFragment(input?:string){
  const file="rustc_mir_build/src/builder/scope",t=await upstream(file,input);
  const impl=groups(t,"impl","Builder").find(imp=>imp.body.includes("new_source_scope"))!;
  const source=macroUses(t,["HirId","region","Span","BlockAnd","BlockAndExtension","Builder"]);
  source.push(select(t,"use rustc_middle::mir::{self,*};").join(" "),impl.head.join(" ")+" {");
  const out=['import { HirId, region, Span, BlockAnd, BuilderBase, BasicBlock, SourceInfo, SourceScope, LintLevel, Local, DropKind, ValueScope, Operand, AssertMessage, bool, TerminatorKind } from "../../../../src/mir-builder";',"",
    "export abstract class Builder<tcx> extends BuilderBase<tcx> {"];
  const method=methods(impl.body,source,out);
  method("push_scope","(region_scope: region.Scope)",["self.scopes.push_scope(region_scope,self.source_scope);"],
    "self.scopes.push_scope(region_scope, self.source_scope);");
  method("pop_scope","(region_scope: region.Scope, block: BasicBlock): BlockAnd<void>",[
    "block=self.leave_top_scope(block);self.scopes.pop_scope(region_scope);block.unit()"
  ],`block = self.leave_top_scope(block);
self.scopes.pop_scope(region_scope);
return BlockAnd.unit(block);`);
  method("new_source_scope","(span: Span, lint_level: LintLevel): SourceScope",[
    "let parent=self.source_scope;",
    "let scope_local_data=SourceScopeLocalData{lint_root:if let LintLevel::Explicit(lint_root)=lint_level{lint_root}else{self.source_scopes[parent].local_data.as_ref().unwrap_crate_local().lint_root},};",
    "self.source_scopes.push(SourceScopeData{span,parent_scope:Some(parent),inlined:None,inlined_parent_scope:None,local_data:ClearCrossCrate::Set(scope_local_data),})"
  ],`let parent = self.source_scope;
let scope_local_data = {
    lint_root: lint_level ?? self.source_scopes.at(parent)!.local_data.lint_root,
};
return self.source_scopes.push({
    span, parent_scope: parent, inlined: null, inlined_parent_scope: null, local_data: scope_local_data,
}) - 1;`);
  method("source_info","(span: Span): SourceInfo",["SourceInfo{span,scope:self.source_scope}"],
    "return { span, scope: self.source_scope };");
  method("local_scope","(): region.Scope | null",["self.scopes.topmost()"],"return self.scopes.topmost();");
  method("schedule_drop_storage","(span: Span, region_scope: region.Scope, local: Local)",[
    "self.schedule_drop(span,region_scope,local,DropKind::Storage);"
  ],"self.schedule_drop(span, region_scope, local, DropKind.Storage);");
  method("schedule_drop_value","(span: Span, region_scope: region.Scope, local: Local)",[
    "self.schedule_drop(span,region_scope,local,DropKind::Value);"
  ],"self.schedule_drop(span, region_scope, local, DropKind.Value);");
  method("assert","(block: BasicBlock, cond: Operand<tcx>, expected: bool, msg: AssertMessage<tcx>, span: Span): BasicBlock",[
    "let source_info=self.source_info(span);let success_block=self.cfg.start_new_block();self.cfg.terminate(block,source_info,TerminatorKind::Assert{cond,expected,msg:Box::new(msg),target:success_block,unwind:UnwindAction::Continue,},);self.diverge_from(block);success_block"
  ],`let source_info = self.source_info(span);
let success_block = self.cfg.start_new_block();
self.cfg.terminate(block, source_info, TerminatorKind.Assert({
    cond, expected, msg, target: success_block, unwind: {tag: "Continue"},
}));
self.diverge_from(block);
return success_block;`);
  source.push("}");
  out.push("}");
  // Only normal exits and value drops. The scalar bridge consumes the
  // ordered locals, with no unwind or coroutine edges in this subset.
  source.push(select(t,"fn record_operands_moved","for local in locals_moved { if scope.drops.iter().any(|drop| drop.local == local && drop.kind == DropKind::Value) { scope.moved_locals.push(local); } } }",
    "fn build_scope_drops","scope: &Scope,","for drop_data in scope.drops.iter().rev() {","let local = drop_data.local; match drop_data.kind { DropKind::Value => {",
    "if scope.moved_locals.contains(&local) { continue; }","place: local.into(),").join(" "));
  out.push("",`export function record_operands_moved<T>(scope: ValueScope<T>, locals_moved: T[]) {
    for (let local of locals_moved) {
        if (scope.drops.some(drop => Object.is(drop.local, local) && drop.kind == DropKind.Value)) {
            scope.moved_locals.add(local);
        }
    }
}

export function build_scope_drops<T>(scope: ValueScope<T>) {
    let result: T[] = [];
    for (let drop_data of scope.drops.toReversed()) {
        let local = drop_data.local;
        if (drop_data.kind === DropKind.Value) {
            if (scope.moved_locals.has(local)) continue;
            result.push(local);
        }
    }
    return result;
}`);
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await mirScopeFragment()]);
