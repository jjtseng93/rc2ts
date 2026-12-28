// Query providers producing a vector of definition IDs. Validate local
// and external keys against the configured query declarations, then keep
// provider installation separate from collection and lazy filtering.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {patternTests} from "./attribute-patterns";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";

export function queryInputs(s:RecordScope,uses:Use[]){
  const names=new Map<string,RecordBinding>();
  let attr=false;
  for(const u of uses){
    need(!u.glob&&u.local===u.path.at(-1)&&!names.has(u.local),"unexpected import");
    if(u.local==="find_attr"){
      need(!attr&&s.macro(u.path)?.owner.id==="rustc_attr_ir"&&s.macro([u.local])?.owner.id==="rustc_attr_ir","attribute import");
      attr=true;continue;
    }
    const b=s.find(u.path);
    need(b&&sameBinding(s.find([u.local]),b),"unresolved "+u.local);
    names.set(u.local,b);
  }
  function take(name:string,owner:string,kind:string){
    const b=names.get(name);
    need(b&&b.name===name&&b.kind===kind&&b.owner.id===owner,"query dependency "+name);
    names.delete(name);
    return b.owner;
  }
  const local=take("LocalCrate","rustc_middle::query::keys","struct");
  const queries=take("Providers","rustc_middle::queries","struct");
  const ty=take("TyCtxt","rustc_middle::ty::context","struct");
  const def=take("DefId","rustc_span::def_id","struct");
  take("LOCAL_CRATE",def.id,"const");
  need(attr&&names.has("sym")&&queries.find(["DefId"])?.owner===def&&queries.find(["CrateNum"])?.owner===def,"attribute query imports");
  signature(def,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  signature(def,"pub struct DefId {pub index:DefIndex,pub krate:CrateNum,}");
  signature(local,"impl QueryKey for CrateNum {type Cache<V>=VecCache<Self,V,DepNodeIndex>;type LocalQueryKey=LocalCrate;");
  signature(queries,"query crates(_:())->&'tcx [CrateNum]{");
  const hir=s.find(["rustc_hir","ItemId"]),id=s.find(["rustc_hir","HirId"]),features=s.find(["rustc_feature","Features"]);
  need(hir?.owner.id==="rustc_hir::hir"&&id?.owner.id==="rustc_hir_id"&&
    features?.owner.id==="rustc_feature::unstable","query values");
  signature(ty,"pub fn features(self)->&'tcx rustc_feature::Features{");
  signature(features.owner,"pub fn enabled_features(&self)->&FxHashSet<Symbol>{");
  signature(s.find(["rustc_middle","ty","util"])?.owner.child("util"),"pub fn is_user_visible_dep(self,key:CrateNum)->bool{");
  return {names,take,queries,ty,def,hir,id};
}

function inputs(s:RecordScope,uses:Use[]){
  const {names,queries,hir,id,ty}=queryInputs(s,uses);
  const record=[...names.values()].find(b=>b.kind==="struct"&&b.owner.id==="rustc_attr_ir::data_structures");
  need(record&&names.size===2&&s.prelude("Vec"),"attribute query imports");
  signature(s.find(["rustc_middle","hir","map"])?.owner.child("map"),"pub fn hir_root_module(self)->&'tcx Mod<'tcx>{");
  signature(hir.owner,"pub item_ids:&'hir [ItemId],");
  signature(hir.owner,"impl ItemId {#[inline] pub fn hir_id(&self)->HirId{");
  signature(id.owner,"pub fn expect_owner(self)->OwnerId{");
  signature(id.owner,"pub fn to_def_id(self)->DefId{");
  signature(ty.parent?.(),"impl<'tcx> rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for hir::HirId {fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]");
  return {record,queries};
}

export function collect(entry:Entry,queries:RecordScope,local:boolean,table="Vec",init="default",g=""){
  const c=new MethodSyntax(entry.d.row);
  c.need("fn");
  const fn=typeName(c.take());c.need("(");
  const cx=typeName(c.take());c.need(":","TyCtxt","<","'","_",">",",");
  if(local)c.need("_",":","LocalCrate");
  else c.need("(",")",":","(",")");
  const output=table==="Vec"?"Vec<DefId>":table;
  c.need(")","->",table);
  if(table==="Vec")c.need("<","DefId",">");
  c.need("{","let","mut");
  const vec=typeName(c.take());
  c.need("=",table,"::",table==="Vec"?"new":init,"(",")",";");
  signature(queries,"query "+fn+"(_:"+(local?"CrateNum":"()")+")->&'tcx "+output+"{"+
    (local?"arena_cache":""));
  if(local){
    const keys=queries.source().tokens,i=keys.findIndex((v,i)=>v===fn&&keys[i-1]==="query");
    const input=new MethodSyntax(keys.slice(keys.indexOf("{",i)));
    need(input.group("{").includes("separate_provide_extern"),"local query key");
  }
  return {fn,cx,vec,c,lines:[
    `function ${fn}${g}(${cx}: TyCtxt${g}${local?", _: LocalCrate":""}): ${output} {`,
    `    let ${vec} = ${table==="Vec"?"Vec.new<DefId>()":init==="default"?"new "+table+"()":table+"."+init+"()"};`]};
}

function localItems(s:RecordScope,entry:Entry,m:ReturnType<typeof inputs>){
  const {fn,cx,vec,c,lines}=collect(entry,m.queries,true);
  c.need("let");
  const features=typeName(c.take());
  c.need("=",cx,".","features","(",")",".","enabled_features","(",")",";","if");
  const tests:Row=[];
  do{
    c.need(features,".","contains","(","&","sym","::");
    const b=s.find(["sym",c.take()]);
    need(b?.symbolValue!==undefined&&b.owner.id==="rustc_span::symbol::sym_generated","feature name");
    c.need(")");
    tests.push(features+".contains("+JSON.stringify(b.symbolValue)+")");
  }while(c.accept("||"));
  c.need("{","for");
  const outer=typeName(c.take());
  c.need("in",cx,".","hir_root_module","(",")",".","item_ids","{","let");
  const id=typeName(c.take());
  c.need("=",outer,".","hir_id","(",")",";","if","find_attr","!");
  const match=patternTests(s,m.record,c.group("("),cx,id);
  const bindings=[cx,vec,features,id,outer===id?outer+"_":outer,"Vec","find_attr","attr",...match.tags.keys()];
  need(new Set(bindings).size===bindings.length,"attribute shadowing");
  c.need("{",vec,".","push","(",id,".","expect_owner","(",")",".","to_def_id","(",")",")",";","}","}","}",vec,"}");
  c.done();
  const key=outer===id?outer+"_":outer;
  lines.push("",`    let ${features} = ${cx}.features().enabled_features();`,
    "    if ("+tests.join(" || ")+") {",
    `        for (let ${key} of ${cx}.hir_root_module().item_ids) {`,
    `            let ${id} = ${key}.hir_id();`,
    `            if (find_attr(${cx}, ${id}, attr => ${match.condition})) {`,
    `                ${vec}.push(${id}.expect_owner().to_def_id());`,
    "            }","        }","    }","",`    return ${vec};`,"}");
  return {fn,match,lines};
}

export function visibleChain(c:MethodSyntax,cx:string,vec:string){
  c.need("for");
  const item=typeName(c.take());
  c.need("in",cx,".","crates","(","(",")",")",".","iter","(",")",".","copied","(",")",".","filter","(","|");
  const arg=typeName(c.take());
  c.need("|",cx,".","is_user_visible_dep","(","*",arg,")",")",".","chain","(","std","::","iter","::","once","(","LOCAL_CRATE",")",")");
  need(new Set([cx,vec,item,"LOCAL_CRATE","iter","Vec"]).size===6&&arg!==cx,"iterator shadowing");
  return {item,arg};
}

function chain(entry:Entry,queries:RecordScope,source:string){
  const {fn,cx,vec,c,lines}=collect(entry,queries,false);
  const {item,arg}=visibleChain(c,cx,vec);
  c.need("{",vec,".","extend_from_slice","(",cx,".",source,"(",item,")",")","}",vec,"}");
  c.done();
  lines.push("",`    for (let ${item} of ${cx}.crates().iter().copied()`,
    `        .filter(${arg} => ${cx}.is_user_visible_dep(${arg}))`,
    "        .chain(iter.once(LOCAL_CRATE))) {",
    `        ${vec}.extend_from_slice(${cx}.${source}(${item}));`,
    "    }","",`    return ${vec};`,"}");
  return {fn,lines};
}

export function chainPlan(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!tokens.includes("Providers")||!tokens.includes("find_attr")||!tokens.includes("extend_from_slice")||!tokens.includes("LocalCrate"))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||plan.items.length!==3)return;
  const ctx=get(),{scope}=ctx,{items:[first,next,provide],notes}=plan;
  const m=inputs(scope,plan.groups.flat()),local=localItems(scope,first,m),all=chain(next,m.queries,local.fn);
  const head=shape(provide.d.row,`pub(crate) fn @name(@table:&mut Providers){
    @table.${local.fn}=${local.fn}; @table.${all.fn}=${all.fn};
  }`);
  need(head&&typeName(head.name)===head.name&&typeName(head.table)===head.table&&
    new Set([head.name,local.fn,all.fn,head.table,"Vec","find_attr","LOCAL_CRATE","iter",...local.match.tags.keys()]).size===8+local.match.tags.size,
    "provider assignments");
  const preamble=notes(first.at),p=head.table;
  const body=["const LOCAL_CRATE = 0;",...[...local.match.tags].map(([key,tag])=>"const "+key+" = "+tag+";"),"",
    ...notes(next.at),...local.lines,"",...notes(provide.at),...all.lines,"",...notes(Infinity),
    `export function ${head.name}(${p}: Providers) {`,
    `    ${p}.${local.fn} = ${local.fn};`,
    `    ${p}.${all.fn} = ${all.fn};`,
    "}",""].join("\n");
  const contract=`type Vec<T> = import("@rc2ts/collections").OwnedVec<T>;
type Span = { readonly lo: number; readonly hi: number };
export type DefId = { readonly krate: number; readonly index: number };
export type LocalCrate = { readonly tag: "LocalCrate" };
${local.match.contract}
interface HirId {
    get_attrs(tcx: TyCtxt): readonly Attribute[];
    expect_owner(): { to_def_id(): DefId };
}
export interface TyCtxt {
    features(): { enabled_features(): { contains(feature: string): boolean } };
    hir_root_module(): { readonly item_ids: readonly { hir_id(): HirId }[] };
    crates(): import("@rc2ts/collections").CopySlice<number>;
    is_user_visible_dep(krate: number): boolean;
    ${local.fn}(krate: number): Vec<DefId>;
}
export interface Providers {
    ${local.fn}(tcx: TyCtxt, key: LocalCrate): Vec<DefId>;
    ${all.fn}(tcx: TyCtxt): Vec<DefId>;
}
`;
  return {ctx,preamble,body,contract,tags:local.match.tags};
}
export function queryChain(tokens:Row,get:(()=>RecordIndex)|undefined,compat:string){
  const plan=chainPlan(tokens,get);
  if(!plan)return;
  const spec=plan.ctx.inputs(plan.ctx.scope,plan.contract);
  return [...plan.preamble,'import { find_data_attr as find_attr } from "'+compat+'";',
    'import type { LocalCrate, Providers, TyCtxt, DefId } from "'+spec+'";',
    'import { OwnedVec as Vec, iter } from "@rc2ts/collections";',"",plan.body].join("\n");
}
