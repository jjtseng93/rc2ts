import {cacheTypes} from "./projection-inputs";
// Tuple enum constructors and the repeated From<T> macro. The emitted
// dictionary is keyed by the destination variant and, for a nested
// conversion, its inner variant. The caller supplies an explicit From
// witness at push/extend, so runtime payloads never need type guessing.
import {inside,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";

function provider(s:RecordScope,path:string,id:string,kind:string){
  const b=s.find(path.split("::"));
  need(b&&b.name===path.split("::").at(-1)&&b.kind===kind&&b.owner.id==="ena::"+id&&
    b.owner.registry==="ena-0.14.4","undo log dependency "+path);
  return b.owner;
}
export function logProtocol(s:RecordScope){
  const log=provider(s,"UndoLogs","undo_log","trait");
  const tokens=log.packageTokens?.();
  for(const pattern of ["pub trait UndoLogs<T>{fn in_snapshot(&self)->bool{self.num_open_snapshots()>0}fn num_open_snapshots(&self)->usize;",
    "fn push(&mut self,undo:T);","fn extend<I>(&mut self,undos:I)","fn clear(&mut self);"]){
    const p=rustTokens(pattern);
    need(tokens?.some((t,i)=>t===p[0]&&p.every((v,j)=>tokens[i+j]===v)),pattern);
  }
}

export function logInputs(ctx:RecordIndex){
  const s=ctx.scope;
  logProtocol(s);
  const rollback=provider(s,"Rollback","undo_log","trait");
  const trait=rustTokens("pub trait Rollback<U>{fn reverse(&mut self,undo:U);}");
  need(rollback.packageTokens?.().some((t,i,a)=>t===trait[0]&&trait.every((v,j)=>a[i+j]===v)),"Rollback::reverse");
  provider(s,"sv::UndoLog","snapshot_vec","enum");
  provider(s,"ut::Delegate","unify::backing_vec","struct");
  need(s.find(["PhantomData"])?.external==="core::marker::PhantomData"&&
    ["Clone","Default","From","Vec","Option","Some","None"].every(n=>s.prelude(n)),"log prelude");
  for(const n of ["IntVid","FloatVid"])definition(s,"ty::"+n,"struct","rustc_type_ir::ty_kind");
  definition(s,"OpaqueTypeKey","type","rustc_middle::ty::opaque_types");
  definition(s,"ProvisionalHiddenType","struct","rustc_middle::ty");
  const owner=definition(s,"InferCtxtInner","struct","rustc_infer::infer");
  for(const name of ["ConstVidKey","RegionVidKey"])definition(s,name,"struct",owner.id+"::unify_key");
  for(const name of ["TyVidEqKey","TyVidSubKey"])definition(s,"type_variable::"+name,"struct",owner.id+"::type_variable");
  definition(s,"region_constraints::UndoLog","enum",owner.id+"::region_constraints");
  const project=definition(s,"traits::UndoLog","type","rustc_infer::traits::project");
  const v=definition(s,"type_variable::UndoLog","enum",owner.id+"::type_variable");
  const fields=owner.source().items.get("InferCtxtInner")!;
  for(const key of ["undo_log","projection_cache","type_variable_storage","const_unification_storage","int_unification_storage",
    "float_unification_storage","region_constraint_storage","opaque_type_storage","type_outlives_constraints",
    "region_assumptions","hir_typeck_potentially_region_dependent_goals"])need(fields.row.includes(key),"inner field "+key);
  const types=ctx.inputs(s,`import type {Rollback,Variant,Option,Vec} from "@rc2ts/snapshot";
import type {InferCtxtUndoLogs} from "${ctx.relative(s)}";
interface Handle<K,T>{readonly rust_type:K;readonly value:T}
export namespace sv {type UndoLog<D>=Handle<"sv::UndoLog",D>}
export namespace ut {type Delegate<K>=Handle<"ut::Delegate",K>}
export namespace ty {type IntVid=Handle<"IntVid",number>;type FloatVid=Handle<"FloatVid",number>}
export type ConstVidKey<T>=Handle<"ConstVidKey",T>;
export type RegionVidKey<T>=Handle<"RegionVidKey",T>;
export type OpaqueTypeKey<T>={readonly def_id:number;readonly args:Handle<"GenericArgs",T>;debug():string};
export type Ty<T>=Handle<"Ty",T>;
export type ProvisionalHiddenType<T>={readonly span:bigint;readonly ty:Ty<T>};
export namespace region_constraints {type UndoLog<T>=Handle<"region_constraints::UndoLog",T>}
${cacheTypes(project)}
export namespace type_variable {
    type TyVidEqKey<T>=Handle<"TyVidEqKey",T>;
    type TyVidSubKey=Handle<"TyVidSubKey",number>;
    type UndoLog<T>=Variant<{EqRelation:[sv.UndoLog<ut.Delegate<TyVidEqKey<T>>>];SubRelation:[sv.UndoLog<ut.Delegate<TyVidSubKey>>]}>;
}
export interface InferCtxtInner<T>{
    undo_log:InferCtxtUndoLogs<T>;
    opaque_type_storage:{pop_duplicate_entry():void;remove(key:OpaqueTypeKey<T>,idx:Option<ProvisionalHiddenType<T>>):void};
    type_variable_storage:Rollback<type_variable.UndoLog<T>>&{finalize_rollback():void};
    const_unification_storage:Rollback<sv.UndoLog<ut.Delegate<ConstVidKey<T>>>>;
    int_unification_storage:Rollback<sv.UndoLog<ut.Delegate<ty.IntVid>>>;
    float_unification_storage:Rollback<sv.UndoLog<ut.Delegate<ty.FloatVid>>>;
    projection_cache:Rollback<traits.UndoLog<T>>;
    region_constraint_storage:{unwrap():Rollback<region_constraints.UndoLog<T>>&{
        unification_table:Rollback<sv.UndoLog<ut.Delegate<RegionVidKey<T>>>>}};
    type_outlives_constraints:Vec<Handle<"TypeOutlivesConstraint",T>>;
    region_assumptions:Vec<Handle<"ArgOutlivesClause",T>>;
    hir_typeck_potentially_region_dependent_goals:Vec<Handle<"PredicateObligation",T>>;
}
`);
  return {v,types};
}

export function intoVariants(v:RecordScope){
  // Inline only a one-step, linear tuple construction. Both the field
  // and the trait input must name the exact same snapshot delegate.
  provider(v,"sv::UndoLog","snapshot_vec","enum");
  provider(v,"ut::Delegate","unify::backing_vec","struct");
  need(v.prelude("From"),"shadowed Into conversion");
  const d=v.source().items.get("UndoLog")!;
  const {body}=read(d.row.slice(d.start),"enum UndoLog<'tcx> @@body");
  const map=new Map<string,string>();
  for(const row of parts(inside(body))){
    const {name:[n],ty}=read(row,"@name(@@@ty)");
    const inner=ty.join(" ");
    signature(v,`impl<'tcx> From<${inner}> for UndoLog<'tcx>{fn from(l:${inner})->Self{UndoLog::${n}(l)}}`);
    const {key:[k]}=read(ty,n==="EqRelation"?"sv::UndoLog<ut::Delegate<@key<'tcx>>>":"sv::UndoLog<ut::Delegate<@key>>");
    need((k==="TyVidEqKey"&&n==="EqRelation"||k==="TyVidSubKey"&&n==="SubRelation")&&
      v.find([k])?.owner.id===v.id,"nested undo variant");
    map.set(ty.map(t=>t===k?"type_variable::"+k:t).join("").replaceAll("'","").replaceAll("::","."),n);
  }
  need(map.size===2,"missing nested variant");
  return map;
}

export function fromMacro(rules:Row,call:Row,variants:Map<string,string[]>,owner:RecordScope){
  const a=read(rules,`macro_rules! @name {
    ($($ctor:ident ($ty:ty),)*) => {
      $(impl<'tcx> From<$ty> for UndoLog<'tcx>{
        fn from(@x:$ty)->Self{UndoLog::$ctor(@x.into())}
      })*
    }
  }`);
  const {args}=read(call,"@name ! @@args",a);
  const nested=intoVariants(owner),seen=new Set<string>(),keys:string[]=[],methods:string[]=[];
  const x=typeName(a.x[0]);
  need(x!=="UndoLog"&&args.at(-2)===",","trailing macro separator");
  for(const row of parts(inside(args))){
    const {ctor:[name],ty}=read(row,"@ctor(@@@ty)");
    const dest=variants.get(name),src=fieldType(ty);
    need(dest?.length===1&&!seen.has(src),"overlapping From or non-unary target");
    seen.add(src);
    const inner=src===dest[0]?"":dest[0]==="type_variable.UndoLog<tcx>"?nested.get(src):undefined;
    need(inner!==undefined,"missing Into conversion");
    const tail=inner?', "'+inner+'"':"";
    const key=name+inner;
    keys.push(key);
    methods.push('        '+key+': From<'+src+'>()("'+name+'"'+tail+'),');
  }
  distinct(keys);
  return "export function "+a.name[0]+"<tcx>() {\n    return {\n"+methods.join("\n")+"\n    }\n}";
}
export function fieldType(row:Row){
  need(!row.includes("tcx")||row.every((v,i)=>v!=="tcx"||row[i-1]==="'"),"undo lifetime");
  return row.join("").replaceAll("'","").replaceAll("::",".");
}
