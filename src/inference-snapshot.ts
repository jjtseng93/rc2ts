// Snapshot ownership spans the undo vector, region state and universe.
// Derive the counter trait call from the registered ena trait, but use
// the converted log for every call that mutates the underlying storage.
import {bind,inside,print,read} from "./choice-head";
import {definition,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {logProtocol} from "./undo-enum";

function ownerInputs(ctx:RecordIndex){
  const s=ctx.scope,owner=definition(s,"InferCtxt","struct","rustc_infer::infer");
  const r=definition(s,"RegionSnapshot","struct",owner.id+"::region_constraints");
  definition(s,"ty::UniverseIndex","struct","rustc_type_ir");
  signature(owner,"pub fn universe(&self)->ty::UniverseIndex{self.universe.get()}");
  signature(owner,"fn type_variables(&mut self)->type_variable::TypeVariableTable<'_,'tcx>");
  signature(owner,"pub fn unwrap_region_constraints(&mut self)->RegionConstraintCollector<'_,'tcx>");
  for(const [k,t] of [["int","ty::IntVid"],["float","ty::FloatVid"],["const","ConstVidKey<'tcx>"]])
    signature(owner,`fn ${k}_unification_table(&mut self)->UnificationTable<'_,'tcx,${t}>`);
  signature(owner.child("type_variable"),"pub(crate) fn num_vars(&self)->usize");
  signature(r,"pub(crate) struct RegionSnapshot{any_unifications:bool,}");
  signature(r,"pub fn num_region_vars(&self)->usize");
  signature(r,"pub(super) fn start_snapshot(&self)->RegionSnapshot");
  signature(r,"pub(super) fn rollback_to(&mut self,snapshot:RegionSnapshot)");
  signature(r,"pub fn region_constraints_added_in_snapshot(&self,mark:&Snapshot<'tcx>)->bool");
  logProtocol(s);
  const log=definition(s,"UndoLog","enum",s.id+"::undo_log");
  definition(s,"Snapshot","struct",log.id);
  const converted=ctx.load(log);
  need(converted?.includes("export class InferCtxtUndoLogs<")&&converted.includes("export function impl<"),"converted undo log");
  const logPath=ctx.relative(log);
  const input=ctx.inputs(s,`import type {InferCtxtInner} from "./@undo_log";
import type {Snapshot} from "${logPath}";
export namespace ty {type UniverseIndex=number}
export interface RegionSnapshot {any_unifications:boolean}
export interface Regions<T>{
    num_region_vars():number;
    start_snapshot():RegionSnapshot;
    rollback_to(snapshot:RegionSnapshot):void;
    region_constraints_added_in_snapshot(mark:Snapshot<T>):boolean;
}
export interface Inner<T> extends InferCtxtInner<T>{
    unwrap_region_constraints():Regions<T>;
    type_variables():{num_vars():number};
    int_unification_table():{len():number};
    float_unification_table():{len():number};
    const_unification_table():{len():number};
}
export interface InferCtxt<T>{
    inner:{borrow_mut():Inner<T>;borrow():Inner<T>};
    universe:{get():ty.UniverseIndex;set(u:ty.UniverseIndex):void};
}
`);
  return {input,logPath};
}

export function inferenceSnapshot(tokens:Row,index:()=>RecordIndex){
  if(!["CombinedSnapshot","RegionSnapshot","VariableLengths","mod","UndoLogs"].every(n=>tokens.includes(n)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,`use rustc_data_structures::undo_log::UndoLogs;
    use rustc_middle::ty;
    use tracing::{debug,instrument};
    use super::InferCtxt;
    use super::region_constraints::RegionSnapshot;`))return;
  const ctx=index(),s=ctx.scope;
  need(s.macro(["instrument"])?.owner.id==="tracing_attributes"&&s.prelude("Result"),"snapshot annotations");
  const {input,logPath}=ownerInputs(ctx),child=s.child("fudge");
  need(child?.local&&child.id===s.id+"::fudge","snapshot child");
  need(ctx.load(child)?.includes("extends TypeFolder<"),"converted snapshot folder");
  const rows=items.flatMap(d=>d.body);
  const h=read(rows,`pub(crate) mod fudge;
    pub(crate) mod undo_log;
    use undo_log::{Snapshot,UndoLog};
    #[must_use=@@reason]
    pub struct CombinedSnapshot<'tcx>{
      pub(super) undo_snapshot:Snapshot<'tcx>,
      region_constraints_snapshot:RegionSnapshot,
      universe:ty::UniverseIndex,
    }
    struct VariableLengths{
      region_constraints_len:usize,
      type_var_len:usize,
      int_var_len:usize,
      float_var_len:usize,
      const_var_len:usize,
    }
    impl<'tcx> InferCtxt<'tcx> @@body`);
  need(stringToken(h.reason[0]),"expected must_use message");
  const open=tokens.indexOf("{",tokens.indexOf("impl"));
  const methods=sections(tokens.slice(open+1,tokens.lastIndexOf("}"))).items;
  need(inside(h.body).length>0,"empty snapshot impl");
  const out=[...header,`import { UndoLogs, usize, bool, debug } from "@rc2ts/snapshot";
import { instrument, Result } from "@rc2ts/host";
import type { ty, InferCtxt, RegionSnapshot } from "${input}";
export * as fudge from "${ctx.relative(child)}";
export * as undo_log from "${logPath}";
import { Snapshot, UndoLog, impl as logs, commit, rollback_to } from "${logPath}";

export interface CombinedSnapshot<tcx> {
    undo_snapshot: Snapshot<tcx>;
    region_constraints_snapshot: RegionSnapshot;
    universe: ty.UniverseIndex;
}
export interface VariableLengths {
    region_constraints_len: usize;
    type_var_len: usize;
    int_var_len: usize;
    float_var_len: usize;
    const_var_len: usize;
}

export function impl<tcx>(self: InferCtxt<tcx>) {
    return {`];
  const notes=items.flatMap((i,n)=>[...i.docs,...(n===items.length-1?[]:i.comments)]);
  function method(pattern:string,code:string){
    const d=methods.shift();
    need(d,"missing snapshot method");
    const a=read(d.body,pattern);
    out.push(...d.docs.map(n=>"        "+n),...d.comments.map(n=>"        "+n),print(a,code));
    return a;
  }
  method(`fn variable_lengths(&self)->VariableLengths{
    let mut @i=self.inner.borrow_mut();
    VariableLengths{
      region_constraints_len:@i.unwrap_region_constraints().num_region_vars(),
      type_var_len:@i.type_variables().num_vars(),
      int_var_len:@i.int_unification_table().len(),
      float_var_len:@i.float_unification_table().len(),
      const_var_len:@i.const_unification_table().len(),
    }
  }`,`        variable_lengths(): VariableLengths {
            let @i = self.inner.borrow_mut();
            return {
                region_constraints_len: @i.unwrap_region_constraints().num_region_vars(),
                type_var_len: @i.type_variables().num_vars(),
                int_var_len: @i.int_unification_table().len(),
                float_var_len: @i.float_unification_table().len(),
                const_var_len: @i.const_unification_table().len(),
            };
        },`);
  for(const [name,ret] of [["in_snapshot","bool"],["num_open_snapshots","usize"]])
    method(`pub fn ${name}(&self)->${ret}{UndoLogs::<UndoLog<'tcx>>::${name}(&self.inner.borrow_mut().undo_log)}`,
      `        ${name}(): ${ret} {
            return UndoLogs.${name}<UndoLog<tcx>>(self.inner.borrow_mut().undo_log)
        },`);
  const a=method(`fn start_snapshot(&self)->CombinedSnapshot<'tcx>{
    debug!("start_snapshot()");
    let mut @i=self.inner.borrow_mut();
    CombinedSnapshot{
      undo_snapshot:@i.undo_log.start_snapshot(),
      region_constraints_snapshot:@i.unwrap_region_constraints().start_snapshot(),
      universe:self.universe(),
    }
  }`,`        start_snapshot(): CombinedSnapshot<tcx> {
            debug("start_snapshot()")?.();
            let @i = self.inner.borrow_mut();
            return {
                undo_snapshot: logs(@i.undo_log).start_snapshot(),
                region_constraints_snapshot: @i.unwrap_region_constraints().start_snapshot(),
                universe: self.universe.get(),
            };
        },`);
  need(a.i[0]!=="logs","shadowed log API");
  verifyEvent(s,"debug",['"start_snapshot()"']);
  const attr='#[instrument(skip(self,@snapshot),level="debug")]';
  method(attr+`fn rollback_to(&self,@snapshot:CombinedSnapshot<'tcx>){
    let CombinedSnapshot{undo_snapshot,region_constraints_snapshot,universe}=@snapshot;
    self.universe.set(universe);
    let mut @i=self.inner.borrow_mut();
    @i.rollback_to(undo_snapshot);
    @i.unwrap_region_constraints().rollback_to(region_constraints_snapshot);
  }`,`        rollback_to(@snapshot: CombinedSnapshot<tcx>) {
            let exit = instrument("rollback_to", {});
            try {
                let { undo_snapshot, region_constraints_snapshot, universe } = @snapshot;
                self.universe.set(universe);
                let @i = self.inner.borrow_mut();
                rollback_to(@i, undo_snapshot);
                @i.unwrap_region_constraints().rollback_to(region_constraints_snapshot);
            } finally { exit(); }
        },`);
  method(attr+`fn commit_from(&self,@snapshot:CombinedSnapshot<'tcx>){
    let CombinedSnapshot{undo_snapshot,region_constraints_snapshot:_,universe:_}=@snapshot;
    self.inner.borrow_mut().commit(undo_snapshot);
  }`,`        commit_from(@snapshot: CombinedSnapshot<tcx>) {
            let exit = instrument("commit_from", {});
            try {
                let { undo_snapshot } = @snapshot;
                commit(self.inner.borrow_mut(), undo_snapshot);
            } finally { exit(); }
        },`);
  const closure='#[instrument(skip(self,@f),level="debug")]';
  const ok=method(closure+`pub fn commit_if_ok<T,E,F>(&self,@f:F)->Result<T,E>
    where F:FnOnce(&CombinedSnapshot<'tcx>)->Result<T,E>,{
      let @s=self.start_snapshot();
      let @r=@f(&@s);
      debug!("commit_if_ok() -- r.is_ok() = {}",@r.is_ok());
      match @r {Ok(_)=>{self.commit_from(@s);} Err(_)=>{self.rollback_to(@s);}}
      @r
    }`,`        commit_if_ok<T,E>(@f: (@s: CombinedSnapshot<tcx>) => Result<T,E>): Result<T,E> {
            let exit = instrument("commit_if_ok", {});
            try {
                let @s = this.start_snapshot();
                let @r = @f(@s);
                debug("commit_if_ok() -- r.is_ok() = {}")?.(@r.ok);
                if (@r.ok) this.commit_from(@s);
                else this.rollback_to(@s);
                return @r
            } finally { exit(); }
        },`);
  verifyEvent(s,"debug",['"commit_if_ok() -- r.is_ok() = {}"',",",ok.r[0],".","is_ok","(",")"]);
  method(closure+`pub fn probe<R,F>(&self,@f:F)->R where F:FnOnce(&CombinedSnapshot<'tcx>)->R,{
    let @s=self.start_snapshot();
    let @r=@f(&@s);
    self.rollback_to(@s);
    @r
  }`,`        probe<R>(@f: (@s: CombinedSnapshot<tcx>) => R): R {
            let exit = instrument("probe", {});
            try {
                let @s = this.start_snapshot();
                let @r = @f(@s);
                this.rollback_to(@s);
                return @r
            } finally { exit(); }
        },`);
  method(`pub fn region_constraints_added_in_snapshot(&self,@s:&CombinedSnapshot<'tcx>)->bool{
    self.inner.borrow_mut().unwrap_region_constraints().region_constraints_added_in_snapshot(&@s.undo_snapshot)
  }`,`        region_constraints_added_in_snapshot(@s: CombinedSnapshot<tcx>): bool {
            return self.inner.borrow_mut().unwrap_region_constraints().region_constraints_added_in_snapshot(@s.undo_snapshot)
        },`);
  method(`pub fn opaque_types_added_in_snapshot(&self,@s:&CombinedSnapshot<'tcx>)->bool{
    self.inner.borrow().undo_log.opaque_types_in_snapshot(&@s.undo_snapshot)
  }`,`        opaque_types_added_in_snapshot(@s: CombinedSnapshot<tcx>): bool {
            return logs(self.inner.borrow().undo_log).opaque_types_in_snapshot(@s.undo_snapshot)
        },`);
  need(!methods.length,"extra context method");
  return [...out,"    };","}",...notes,...footer].join("\n")+"\n";
}
