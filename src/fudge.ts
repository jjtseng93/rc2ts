// Capture all origins before rolling back the probe. The type folder
// must run after rollback, when newly allocated variables can survive.
import {print,read} from "./choice-head";
import {sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {origins} from "./snapshot-origins";
import {snapshotFolder} from "./snapshot-vars";
import {need} from "./traversal-model";

function ranges(take:()=>Row,out:string[],max:string){
  const a=read(take(),`fn @vars<'tcx,T>(@table:&UnificationTable<'_,'tcx,T>,@start:usize,)->Range<T>
    where T:UnifyKey,super::UndoLog<'tcx>:From<sv::UndoLog<ut::Delegate<T>>>,{
      T::from_index(@start as u32)..T::from_index(@table.len() as u32)
    }`);
  out.push(print(a,`function @vars<tcx,T extends UnifyKey>(
    @table: UnificationTable<tcx,T>,
    @start: usize,
): Range<T> {
    const T = new IndexKey<T>(${max});
    return new Range(T.from_index(@start >>> 0), T.from_index(@table.len() >>> 0))
}`));
  const f=read(take(),`fn @floats(@inner:&mut InferCtxtInner<'_>,@start:usize,)->(Range<FloatVid>,Vec<FloatVariableOrigin>){
    let @range=@vars(&@inner.float_unification_table(),@start);
    (@range.clone(),@range.map(|@index|@inner.float_origin_origin_storage[@index]).collect())
  }`,{vars:a.vars});
  out.push(print(f,`function @floats<tcx>(
    @inner: InferCtxtInner<tcx>,
    @start: usize,
): [Range<FloatVid>, Vec<FloatVariableOrigin>] {
    let @range = @vars(@inner.float_unification_table(), @start);
    return [@range.clone(), @range.map(@index => @inner.float_origin_origin_storage.at(@index))]
}`));
  const c=read(take(),`fn @consts<'tcx>(@table:&mut UnificationTable<'_,'tcx,ConstVidKey<'tcx>>,@start:usize,)
      ->(Range<ConstVid>,Vec<ConstVariableOrigin>){
    let @range=@vars(@table,@start);
    let @range=@range.start.vid..@range.end.vid;
    (@range.clone(),@range.map(|@index| match @table.probe_value(@index){
      ConstVariableValue::Known{value:_}=>{ConstVariableOrigin{param_def_id:None,span:rustc_span::DUMMY_SP}}
      ConstVariableValue::Unknown{origin,universe:_}=>origin,
    }).collect(),)
  }`,{vars:a.vars});
  out.push(print(c,`function @consts<tcx>(
    @table: Constants<tcx>,
    @start: usize,
): [Range<ConstVid>, Vec<ConstVariableOrigin>] {
    let keys = @vars(@table, @start);
    const vid = new IndexKey<ConstVid>(${max});
    let @range = new Range(vid.from_index(keys.start), vid.from_index(keys.end));
    return [@range.clone(), @range.map(@index => {
        let v = @table.probe_value(@index);
        return v.tag === "Known" ? { param_def_id: null, span: 0n } : v.origin
    })]
}`));
  return {vars:a.vars,floats:f.floats,consts:c.consts};
}

function enter(row:Row){
  const h=read(row,`impl<'tcx> InferCtxt<'tcx>{
    #[instrument(skip(self,@f),level="debug",ret)]
    pub fn @entry<T,E,F>(&self,@f:F)->Result<T,E>
    where F:FnOnce()->Result<T,E>,T:TypeFoldable<TyCtxt<'tcx>>,E:Debug,{
      let @lens=self.variable_lengths();
      let (@vars,@outer)=self.probe(|_|{
        let @value=@f()?;
        let @saved=SnapshotVarData::new(self,@lens);
        Ok((@saved,self.deeply_resolve_ignoring_regions(@value)))
      })?;
      Ok(self.@fold(@vars,@outer))
    }
    fn @fold<T:TypeFoldable<TyCtxt<'tcx>>>(&self,snapshot_vars:SnapshotVarData<'tcx>,@v:T,)->T{
      if snapshot_vars.is_empty(){@v}else{
        @v.fold_with(&mut InferenceFudger{infcx:self,snapshot_vars})
      }
    }
  }`);
  const save=h.saved[0]==="snapshot_vars"?"@saved":"snapshot_vars: @saved";
  const pair=[h.vars[0]==="snapshot_vars"?"@vars":"snapshot_vars: @vars",h.outer[0]==="value"?"@outer":"value: @outer"];
  return print(h,`export function @entry<tcx,T extends TypeFoldable<TyCtxt<tcx>,T>,E extends Debug>(
    self: InferCtxt<tcx>, @f: () => Result<T,E>,
): Result<T,E> {
    return instrument_ret("@entry", {}, () => {
        let @lens = impl(self).variable_lengths();
        let result = impl(self).probe(_ => {
            let @value = @f();
            if (!@value.ok) return @value;
            let @saved = SnapshotVarData.new(self, @lens);
            return new OkValue({ ${save}, value: self.deeply_resolve_ignoring_regions(@value.value) })
        });
        if (!(result instanceof OkValue)) return result;
        let { ${pair.join(", ")} } = result.value;
        return Ok(@fold(self, @vars, @outer))
    })
}

function @fold<tcx,T extends TypeFoldable<TyCtxt<tcx>,T>>(
    self: InferCtxt<tcx>,
    snapshot_vars: SnapshotVarData<tcx>,
    @v: T,
): T {
    if (snapshot_vars.is_empty()) {
        return @v
    } else {
        return @v.fold_with(new InferenceFudger(self, snapshot_vars))
    }
}`);
}

function snapshotData(record:Row,methods:Row,helpers:ReturnType<typeof ranges>){
  const kinds=["region","type","int","float","const"];
  const fields=kinds.map(k=>k+"_vars");
  const types=kinds.map(k=>{
    const name=k[0].toUpperCase()+k.slice(1);
    const vid=(k==="type"?"Ty":name)+"Vid";
    return k==="int"?"Range<IntVid>":"(Range<"+vid+">, Vec<"+name+"VariableOrigin"+(k==="region"?"<'tcx>":"")+">)";
  });
  read(record,"struct SnapshotVarData<'tcx>{"+fields.map((n,i)=>n+":"+types[i]+",").join("")+"}");
  const empty=fields.map((n,i)=>n+(kinds[i]==="int"?"":".0")+".is_empty()").join("&&");
  const a=read(methods,`impl<'tcx> SnapshotVarData<'tcx>{
    fn new(@cx:&InferCtxt<'tcx>,@len:VariableLengths)->SnapshotVarData<'tcx>{
      let mut @i=@cx.inner.borrow_mut();
      let region_vars=@i.unwrap_region_constraints().vars_since_snapshot(@len.region_constraints_len);
      let type_vars=@i.type_variables().vars_since_snapshot(@len.type_var_len);
      let int_vars=@vars(&@i.int_unification_table(),@len.int_var_len);
      let float_vars=@floats(&mut @i,@len.float_var_len);
      let const_vars=@consts(&mut @i.const_unification_table(),@len.const_var_len,);
      SnapshotVarData{${fields.join(",")}}
    }
    fn is_empty(&self)->bool{
      let SnapshotVarData{${fields.join(",")}}=self;
      ${empty}
    }
  }`,helpers);
  const params=types.map((t,i)=>"        readonly "+fields[i]+": "+t.replace("(","[").replace(")","]").replace("'","")+",");
  return print(a,`class SnapshotVarData<tcx> {
    constructor(
${params.join("\n")}
    ) {}
    static new<tcx>(@cx: InferCtxt<tcx>, @len: VariableLengths): SnapshotVarData<tcx> {
        let @i = @cx.inner.borrow_mut();
        let region_vars = @i.unwrap_region_constraints().vars_since_snapshot(@len.region_constraints_len);
        let type_vars = @i.type_variables().vars_since_snapshot(@len.type_var_len);
        let int_vars = @vars(@i.int_unification_table(), @len.int_var_len);
        let float_vars = @floats(@i, @len.float_var_len);
        let const_vars = @consts(@i.const_unification_table(), @len.const_var_len);
        return new SnapshotVarData(${fields.join(", ")})
    }
    is_empty(): bool {
        let { ${fields.join(", ")} } = this;
        return ${empty.replaceAll(".0","[0]").replaceAll("&&","\n            && ")}
    }
}`);
}

export function fudge(tokens:Row,index:()=>RecordIndex,debug:boolean){
  if(!["InferenceFudger","SnapshotVarData","TypeFolder","VariableLengths"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  read(imports,`use std::fmt::Debug;
    use std::ops::Range;
    use rustc_data_structures::{snapshot_vec as sv,unify as ut};
    use rustc_middle::ty::{self,ConstVid,FloatVid,IntVid,RegionVid,Ty,TyCtxt,TyVid,TypeFoldable,TypeFolder,
      TypeSuperFoldable,TypeVisitableExt,};
    use tracing::instrument;
    use ut::UnifyKey;
    use super::VariableLengths;
    use crate::infer::type_variable::{FloatVariableOrigin,TypeVariableOrigin};
    use crate::infer::unify_key::{ConstVariableValue,ConstVidKey};
    use crate::infer::{ConstVariableOrigin,InferCtxt,InferCtxtInner,RegionVariableOrigin,UnificationTable,};`);
  const {types,input,mod,max}=origins(index());
  const out=[...header,`import { IndexKey, OkValue, Debug, Range, usize, bool, Vec } from "@rc2ts/snapshot";
import * as ty from "${types}";
import { Ty, TyCtxt, TypeFoldable, TypeFolder, TypeSuperFoldable, TypeVisitableExt, Result, Ok } from "${types}";
import { instrument_ret } from "@rc2ts/host";
import { VariableLengths, impl } from "${mod}";
import type {
    ConstVid, FloatVid, IntVid, RegionVid, TyVid, UnifyKey, FloatVariableOrigin, TypeVariableOrigin,
    ConstVariableValue, ConstVidKey, ConstVariableOrigin, InferCtxt, InferCtxtInner, RegionVariableOrigin,
    UnificationTable, Constants,
} from "${input}";`];
  function take(){
    const item=items.shift();
    need(item,"missing snapshot folder item");
    out.push("",...item.docs,...item.comments);
    return item.body;
  }
  const helpers=ranges(take,out,max);
  out.push(enter(take()));
  out.push(snapshotData(take(),take(),helpers));
  out.push(snapshotFolder(take(),take(),debug));
  need(!items.length,"extra snapshot folder item");
  return [...out,...footer].join("\n")+"\n";
}
