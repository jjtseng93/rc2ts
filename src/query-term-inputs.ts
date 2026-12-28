import {idMap} from "./default-maps";
import {sameBinding} from "./input-shapes";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {ownerQueries} from "./query-attributes";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Use} from "./use";

// Derive a numeric discriminant from each declaration position, and keep
// match arms in source order. Formatting is a fallible, single writer call.
export function enumWriter(b:RecordBinding){
  const {owner,name}=b,d=owner.source().items.get(name);
  need(b.kind==="enum"&&d&&d.vis==="pub"&&d.row[d.start+2]==="{","unit enum");
  signature(owner,"use std::fmt;");
  const keys=[...variants(d.row.slice(d.start+3,-1)).values()];
  need(keys.every(v=>!v.fields&&!v.tuple&&typeName(v.name)===v.name),"unit variants");
  const [body,...others]=owner.source().implementations.filter(({row})=>
    shape(row.slice(0,row.indexOf("{")),"impl fmt::Debug for "+name));
  need(body&&!others.length,"unique Debug impl");
  const c=new MethodSyntax(body.row);
  c.need("impl","fmt","::","Debug","for",name,"{","fn","fmt","(","&","self",",");
  const f=typeName(c.take());
  c.need(":","&","mut","fmt","::","Formatter","<","'","_",">",")","->","fmt","::","Result","{",
    f,".","write_str","(","match","*","self");
  const remaining=new Set(keys.map(v=>v.name));
  const labels=parts(c.group("{")).map(row=>{
    const text=stringToken(row.at(-1)!);
    need(row.length===5&&row[0]===name&&row[1]==="::"&&remaining.delete(row[2])&&row[3]==="=>"&&text!==undefined,
      "enum string arm");
    return `            [${name}.${row[2]}, ${JSON.stringify(text)}],`;
  });
  c.need(")","}","}");c.done();
  need(!remaining.size&&![name,"self","match_label"].includes(f),"exhaustive Debug declaration");
  const ts=['import {fmt, match_label} from "@rc2ts/compat";',"",
    "export enum "+name+" { "+keys.map(v=>v.name).join(", ")+", }","",
    "export class Debug {",
    `    static fmt(self: ${name}, ${f}: fmt.Formatter): fmt.Result {`,
    `        return ${f}.write_str(match_label(self,`,...labels,"        ));","    }","}",""].join("\n");
  const source="use std::fmt;\n"+d.row.join(" ")+"\n"+body.row.join(" ");
  const report=checkSimilarity(owner.id+"::"+name+" Debug 片段",source,ts);
  return {ts,report,keys:new Set(keys.map(v=>v.name))};
}

function localMap(id:RecordBinding,map:RecordBinding){
  const {owner}=id;
  need(owner.id==="rustc_span::def_id"&&map.owner===owner&&map.kind==="type","local ID collection");
  idMap(owner,id.name,map.name);
  signature(owner,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  signature(owner,"pub fn to_def_id(self)->DefId{");
  signature(owner,"pub fn expect_local(self)->LocalDefId{");
  signature(owner,"pub fn as_local(self)->Option<LocalDefId>{");
  const unord=owner.find(["rustc_data_structures","unord","UnordMap"])?.owner;
  signature(unord,"pub struct UnordMap<K:Eq+Hash,V>{inner:FxHashMap<K,V>,}");
  signature(unord,"fn default()->Self{Self{inner:FxHashMap::with_hasher(FxBuildHasher)}}");
  signature(unord,"pub fn insert(&mut self,k:K,v:V)->Option<V>{self.inner.insert(k,v)}");
}

export function termInputs(ctx:RecordIndex,imports:Use[],term:string,parameter:string){
  const {scope}=ctx;
  const names=new Set(["std::fmt","rustc_arena::DroplessArena","rustc_hir::def::DefKind",
    "rustc_hir::def_id::LocalDefId","rustc_hir::def_id::LocalDefIdMap","rustc_middle::ty",
    "rustc_middle::ty::TyCtxt","tracing::debug","self::"+term]);
  for(const u of imports){
    const key=u.path.join("::");
    need(names.delete(key)&&u.glob===(key==="self::"+term),"term import");
    if(u.glob)continue;
    const b=scope.find(u.path);
    need(u.local===u.path.at(-1)&&(key==="tracing::debug"?scope.macro(u.path)?.owner===scope.macro([u.local])?.owner:
      b&&sameBinding(scope.find([u.local]),b)),"term import "+key);
  }
  need(!names.size&&scope.primitive("usize")&&["Vec","vec","assert","Default","Some","write"].every(k=>scope.prelude(k)),"term prelude");
  const {queries,ns}=ownerQueries(scope);
  const id=scope.find(["LocalDefId"]),map=scope.find(["LocalDefIdMap"]),k=scope.find(["DefKind"]);
  const def=k?.owner.source().items.get(k.name),arena=scope.find(["DroplessArena"]);
  const tcx=scope.find(["TyCtxt"])!.owner,variance=scope.find(["ty",parameter]);
  need(id&&map&&k?.owner.id==="rustc_hir::def"&&def&&def.row[def.start]==="enum"&&sameBinding(queries.find(["DefKind"]),k)&&
    arena?.owner.id==="rustc_arena"&&variance?.owner.id==="rustc_type_ir","term input types");
  localMap(id,map);
  signature(arena.owner,"pub fn alloc<T>(&self,object:T)->&mut T{");
  signature(tcx,"pub fn lang_items(self)->&'tcx rustc_attr_ir::lang_items::LanguageItems{");
  const items=tcx.find(["rustc_attr_ir","lang_items","LanguageItems"])?.owner;
  need(items?.id==="rustc_attr_ir::lang_items","language item source");
  signature(items,"pub fn $method(&self)->Option<DefId>{self.items[LangItem::$variant as usize]}");
  const rows=items.source().tokens;
  const index=rows.findIndex((v,i)=>v==="language_item_table"&&rows[i+1]==="!");
  need(index>=0,"language item table");
  const getters=new Set<string>();
  const entries=new MethodSyntax(rows.slice(index+2)).group("{");
  for(let i=0;i<entries.length;i++){
    if(entries[i+1]===","&&entries[i+2]==="Target"&&entries[i+3]==="::")getters.add(entries[i]);
  }
  signature(queries,"query hir_crate_items(_:())->&'tcx rustc_middle::hir::ModuleItems{");
  signature(queries,"query def_kind(def_id:DefId)->DefKind{");
  signature(queries,"query adt_def(key:DefId)->ty::AdtDef<'tcx>{");
  signature(queries,"query generics_of(key:DefId)->&'tcx ty::Generics{");
  signature(ns.find(["Generics"])?.owner,"pub fn count(&self)->usize{self.parent_count+self.own_params.len()}");
  signature(ns.find(["AdtDef"])?.owner,"pub fn variants(self)->&'tcx IndexSlice<VariantIdx,VariantDef>{");
  signature(ns,"pub fn ctor_def_id(&self)->Option<DefId>{");
  signature(scope.find(["rustc_middle","hir"])?.owner.child("hir"),"pub fn definitions(&self)->impl Iterator<Item=LocalDefId>{");
  signature(variance.owner,"pub use "+parameter+"::*;");
  const kinds=variants(def.row.slice(def.row.indexOf("{")+1,-1));
  return {getters,kinds,variance,writer:enumWriter(variance)};
}

export function termContract(path:string,term:string,methods:Set<string>,kinds:Iterable<string>){
  return `export interface DroplessArena {
    alloc(value: import("${path}").${term}): import("${path}").${term};
}
export interface LocalDefId { readonly local_def_index: number; to_def_id(): import("@rc2ts/collections").DefId }
interface DefId { as_local(): LocalDefId | null; expect_local(): LocalDefId }
interface LanguageItems {
${[...methods].map(name=>"    "+name+"(): DefId | null;").join("\n")}
}
export interface TyCtxt {
    lang_items(): LanguageItems;
    hir_crate_items(): { definitions(): Iterable<LocalDefId> };
    generics_of(id: LocalDefId): { count(): number };
    def_kind(id: LocalDefId): ${[...kinds].map(k=>JSON.stringify(k)).join(" | ")};
    adt_def(id: LocalDefId): { variants(): Iterable<{ ctor_def_id(): DefId | null }> };
}
`;
}
