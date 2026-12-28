import {bind,inside,print,read} from "./choice-head";
import {sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {fieldType,fromMacro,logInputs} from "./undo-enum";

function undoCases(row:Row,variants:Map<string,string[]>){
  const h=read(row,`impl<'tcx> Rollback<UndoLog<'tcx>> for InferCtxtInner<'tcx>{
    fn reverse(&mut self,@u:UndoLog<'tcx>){match @u @@cases}
  }`);
  const c=new MethodSyntax(inside(h.cases)),u=typeName(h.u[0]);
  const seen=new Set<string>(),code=[print(h,`export function reverse<tcx>(self: InferCtxtInner<tcx>, @u: UndoLog<tcx>) {
    switch (@u.tag) {`)];
  const types=new Map([
    ["type_variable_storage","type_variable.UndoLog<tcx>"],
    ["const_unification_storage","sv.UndoLog<ut.Delegate<ConstVidKey<tcx>>>"],
    ["int_unification_storage","sv.UndoLog<ut.Delegate<ty.IntVid>>"],
    ["float_unification_storage","sv.UndoLog<ut.Delegate<ty.FloatVid>>"],
    ["region_constraint_storage","region_constraints.UndoLog<tcx>"],
    ["unification_table","sv.UndoLog<ut.Delegate<RegionVidKey<tcx>>>"],
    ["projection_cache","traits.UndoLog<tcx>"],
  ]);
  while(c.peek()){
    c.need("UndoLog","::");
    const k=c.take(),fields=variants.get(k);
    need(fields&&!seen.has(k),"unknown or duplicate rollback arm");
    seen.add(k);
    const vars=c.peek()==="("?parts(c.group("(")).map(a=>typeName(read(a,"@v").v[0])):[];
    need(vars.length===fields.length&&new Set(vars).size===vars.length,"undo pattern arity");
    c.need("=>");
    const block=c.peek()==="{";
    const arm=block?new MethodSyntax(c.group("{")):c;
    const label='        case "'+k+'": ';
    if(arm.peek()==="let"){
      const r=read(arm.rest(),`let @x=self.@stack.pop();assert_matches!(@x,Some(_),@@msg);`);
      need(!vars.length&&stringToken(r.msg[0])&&
        ["type_outlives_constraints","region_assumptions","hir_typeck_potentially_region_dependent_goals"].includes(r.stack[0]),"undo stack");
      code.push(label+"{",print(r,"            let @x = self.@stack.pop();"),
        print(r,"            assert_matches(@x, Some, ")+r.msg[0]+");","            break;","        }");
    }else{
      arm.need("self",".");
      const storage=typeName(arm.take());
      arm.need(".");
      let target=storage,path=storage;
      if(storage==="region_constraint_storage"){
        arm.need("as_mut","(",")",".","unwrap","(",")",".");
        path+=".unwrap()";
        if(arm.accept("unification_table",".")){target="unification_table";path+="."+target;}
      }
      const method=typeName(arm.take()),args=parts(arm.group("("));
      need(args.length===vars.length&&args.every((a,i)=>a.length===1&&a[0]===vars[i]),"undo argument order");
      if(storage==="opaque_type_storage")need(method==="remove"&&fields.join(",")==="OpaqueTypeKey<tcx>,Option<ProvisionalHiddenType<tcx>>"||
        method==="pop_duplicate_entry"&&!fields.length,"opaque log arguments");
      else need(method==="reverse"&&fields.length===1&&types.get(target)===fields[0],"rollback target "+target);
      if(block)arm.done();
      const payload=vars.length===2?[u+".other.first",u+".other.second"]:vars.map(()=>u+".data");
      code.push(label+"return self."+path+"."+method+"("+payload.join(", ")+")");
    }
    if(!c.accept(",")&&!block)need(!c.peek(),"comma after rollback arm");
  }
  need(seen.size===variants.size,"incomplete rollback");
  return [...code,"    }","}"].join("\n");
}

function logMethods(row:Row,variants:Map<string,string[]>){
  const l=read(row,`impl<'tcx> InferCtxtUndoLogs<'tcx>{
    pub(crate) fn start_snapshot(&mut self)->Snapshot<'tcx>{
      self.num_open_snapshots+=1;
      Snapshot{undo_len:self.logs.len(),_marker:PhantomData}
    }
    pub(crate) fn region_constraints_in_snapshot(&self,@s:&Snapshot<'tcx>,)
      ->impl Iterator<Item=&'_ region_constraints::UndoLog<'tcx>> + Clone {
      self.logs[@s.undo_len..].iter().filter_map(|@x|match @x{
        UndoLog::@constraint(@v)=>Some(@v),_=>None,
      })
    }
    pub(crate) fn opaque_types_in_snapshot(&self,@t:&Snapshot<'tcx>)->bool{
      self.logs[@t.undo_len..].iter().any(|@y|matches!(@y,UndoLog::@opaque(..)))
    }
    fn assert_open_snapshot(&self,@m:&Snapshot<'tcx>){
      assert!(self.logs.len()>=@m.undo_len);
      assert!(self.num_open_snapshots>0);
    }
  }`);
  need(variants.get(l.constraint[0])?.join(",")==="region_constraints.UndoLog<tcx>"&&
    variants.get(l.opaque[0])?.length===2,"snapshot queries");
  return print(l,`export function impl<tcx>(self: InferCtxtUndoLogs<tcx>) {
    return {
        start_snapshot(): Snapshot<tcx> {
            self.num_open_snapshots += 1;
            return { undo_len: self.logs.len(), _marker: PhantomData }
        },
        region_constraints_in_snapshot(@s: Snapshot<tcx>) {
            return self.logs.iter_from(@s.undo_len).filter_map(@x => @x.tag === "@constraint" ? @x.data : null)
        },
        opaque_types_in_snapshot(@t: Snapshot<tcx>): bool {
            return self.logs.iter_from(@t.undo_len).any(@y => @y.tag === "@opaque")
        },
        assert_open_snapshot(@m: Snapshot<tcx>) {
            assert(self.logs.len() >= @m.undo_len);
            assert(self.num_open_snapshots > 0);
        },`);
}

function stackOperations(row:Row,s:RecordScope){
  const h=read(row,`impl<'tcx> InferCtxtInner<'tcx>{
    pub fn rollback_to(&mut self,@r:Snapshot<'tcx>){
      debug!(@@undo,@r.undo_len);
      self.undo_log.assert_open_snapshot(&@r);
      while self.undo_log.logs.len()>@r.undo_len{
        let @value=self.undo_log.logs.pop().unwrap();
        self.reverse(@value);
      }
      self.type_variable_storage.finalize_rollback();
      if self.undo_log.num_open_snapshots==1{
        assert!(@r.undo_len==0);
        assert!(self.undo_log.logs.is_empty());
      }
      self.undo_log.num_open_snapshots-=1;
    }
    pub fn commit(&mut self,@c:Snapshot<'tcx>){
      debug!(@@commit,@c.undo_len);
      if self.undo_log.num_open_snapshots==1{
        assert!(@c.undo_len==0);
        self.undo_log.logs.clear();
      }
      self.undo_log.num_open_snapshots-=1;
    }
  }`);
  function trace(msg:Row,v:Row){
    need(stringToken(msg[0]),"snapshot trace");
    verifyEvent(s,"debug",[msg[0],",",v[0],".","undo_len"]);
    return "    debug("+msg[0]+")?.("+v[0]+".undo_len);";
  }
  return print(h,`export function rollback_to<tcx>(self: InferCtxtInner<tcx>, @r: Snapshot<tcx>) {
${trace(h.undo,h.r)}
    const log = self.undo_log;
    impl(log).assert_open_snapshot(@r);
    while (log.logs.len() > @r.undo_len) {
        let @value = log.logs.pop_back();
        reverse(self, @value);
    }
    self.type_variable_storage.finalize_rollback();
    if (self.undo_log.num_open_snapshots === 1) {
        assert(@r.undo_len === 0);
        assert(self.undo_log.logs.len() === 0);
    }
    self.undo_log.num_open_snapshots -= 1;
}

export function commit<tcx>(self: InferCtxtInner<tcx>, @c: Snapshot<tcx>) {
${trace(h.commit,h.c)}
    if (self.undo_log.num_open_snapshots === 1) {
        assert(@c.undo_len === 0);
        self.undo_log.logs.clear();
    }
    self.undo_log.num_open_snapshots -= 1;
}`);
}

export function inferenceLog(tokens:Row,index:()=>RecordIndex){
  if(!["InferCtxtUndoLogs","Rollback","IndexMut","UndoLogs","enum","macro_rules"].every(k=>tokens.includes(k)))return;
  const {imports,items,header,footer}=sections(tokens);
  if(!bind(imports,`use std::assert_matches;
    use std::marker::PhantomData;
    use rustc_data_structures::undo_log::{Rollback,UndoLogs};
    use rustc_data_structures::{snapshot_vec as sv,unify as ut};
    use rustc_middle::ty::{self,OpaqueTypeKey,ProvisionalHiddenType};
    use tracing::debug;
    use crate::infer::unify_key::{ConstVidKey,RegionVidKey};
    use crate::infer::{InferCtxtInner,region_constraints,type_variable};
    use crate::traits;`))return;
  const ctx=index(),{v,types}=logInputs(ctx);
  const out=[...header,'import { assert_matches, PhantomData, Rollback, UndoLogs, usize, SlotVec as Vec, bool, Option, assert, debug, Some, Variant, From } from "@rc2ts/snapshot";',
    'import type { sv, ut, ty, OpaqueTypeKey, ProvisionalHiddenType, ConstVidKey, RegionVidKey, InferCtxtInner, region_constraints, type_variable, traits } from "'+types+'";'];
  function next(){
    const d=items.shift();
    need(d,"missing log item");
    out.push("",...d.docs,...d.comments);
    return d.body;
  }
  read(next(),`pub struct Snapshot<'tcx>{pub(crate) undo_len:usize,_marker:PhantomData<&'tcx ()>,}`);
  out.push(`export interface Snapshot<tcx> {
    undo_len: usize;
    _marker: PhantomData<() => tcx>;
}`);
  const e=read(next(),"#[derive(Clone)]pub(crate) enum UndoLog<'tcx> @@body");
  const variants=new Map<string,string[]>();
  out.push("export type UndoLog<tcx> = Variant<{");
  for(const row of parts(inside(e.body))){
    const name=typeName(row[0]);
    need(!variants.has(name),"duplicate log variant");
    const args=row.length===1?[]:parts(inside(row.slice(1),"(")).map(fieldType);
    variants.set(name,args);
    out.push("    "+name+": ["+args.join(", ")+"];");
  }
  out.push("}>;");
  out.push(fromMacro(next(),next(),variants,v));
  out.push(undoCases(next(),variants));
  read(next(),`#[derive(Clone,Default)]pub(crate) struct InferCtxtUndoLogs<'tcx>{
    logs:Vec<UndoLog<'tcx>>,num_open_snapshots:usize,
  }`);
  const a=read(next(),`impl<'tcx,T> UndoLogs<T> for InferCtxtUndoLogs<'tcx> where UndoLog<'tcx>:From<T>,{
    #[inline]fn num_open_snapshots(&self)->usize{self.num_open_snapshots}
    #[inline]fn push(&mut self,@u:T){if self.in_snapshot(){self.logs.push(@u.into())}}
    fn clear(&mut self){self.logs.clear();self.num_open_snapshots=0;}
    fn extend<J>(&mut self,@us:J)where J:IntoIterator<Item=T>,{
      if self.in_snapshot(){self.logs.extend(@us.into_iter().map(UndoLog::from))}
    }
  }`);
  out.push(print(a,`export class InferCtxtUndoLogs<tcx> {
    logs = Vec.new<UndoLog<tcx>>();
    num_open_snapshots = 0;
    push<T>(@u: T, into: From<T, UndoLog<tcx>>) {
        if (UndoLogs.in_snapshot(this)) this.logs.push(into.from(@u))
    }
    clear() {
        this.logs.clear();
        this.num_open_snapshots = 0;
    }
    extend<T>(@us: Iterable<T>, from: From<T, UndoLog<tcx>>) {
        if (UndoLogs.in_snapshot(this)) this.logs.extend(@us, from)
    }
}`));
  out.push(stackOperations(next(),ctx.scope));
  out.push(logMethods(next(),variants));
  const idx=read(next(),`impl<'tcx> std::ops::Index<usize> for InferCtxtUndoLogs<'tcx>{
    type Output=UndoLog<'tcx>;
    fn index(&self,@k:usize)->&Self::Output{&self.logs[@k]}
  }`);
  out.push(print(idx,`        index(@k: usize): UndoLog<tcx> {
            return self.logs.at(@k)
        },`));
  const mut=read(next(),`impl<'tcx> std::ops::IndexMut<usize> for InferCtxtUndoLogs<'tcx>{
    fn index_mut(&mut self,@k:usize)->&mut Self::Output{&mut self.logs[@k]}
  }`);
  out.push(print(mut,`        index_mut(@k: usize) {
            return self.logs.at_mut(@k)
        },
    }
}`));
  need(!items.length,"trailing snapshot items");
  return [...out,...footer].join("\n")+"\n";
}
