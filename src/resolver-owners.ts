import {bind,inside,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {declaration} from "./record-index";
import {defaultFields,resolutionData} from "./resolution-data";
import {resolutionInputs} from "./resolution-inputs";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

const header=`use rustc_ast::node_id::NodeMap;
use rustc_ast::{self as ast, NodeId};
use rustc_attr_ir::{LanguageItems, StrippedCfgItem};
use rustc_data_structures::fx::{FxIndexMap, FxIndexSet};
use rustc_data_structures::steal::Steal;
use rustc_data_structures::unord::{UnordMap, UnordSet};
use rustc_errors::{ErrorGuaranteed, LintBuffer};
use rustc_hir::def::{DefKind, Namespace, PerNS, Res};
use rustc_hir::def_id::{CrateNum, DefId, LocalDefId, LocalDefIdMap, LocalModId, ModId};
use rustc_hir::definitions::PerParentDisambiguatorState;
use rustc_hir::{MissingLifetimeKind, TraitCandidate};
use rustc_macros::{StableHash, TyDecodable, TyEncodable};
use rustc_span::{ExpnId, Ident, ParentlessSpan, Span, Symbol};
use smallvec::SmallVec;
use crate::middle::privacy::EffectiveVisibilities;
use crate::ty::Visibility;`;
const support="u32,usize,Vec,Option,Some,None,expect,Box,bool,Failure";

function methods(name:string,row:Row,fields:Row,known:ReadonlySet<string>){
  // Ignore inline hints, reject any other unhandled method attributes.
  const t:Row=[];
  for(let i=0;i<row.length;i++){
    if(row[i]==="#"&&row.slice(i,i+4).join(" ")==="# [ inline ]"){i+=3;continue;}
    t.push(row[i]);
  }
  if(name==="PartialRes"){
    read(fields,`pub struct PartialRes {
    base_res: Res<NodeId>,
    unresolved_segments: u32,
}`);
    read(t,`impl PartialRes {
    pub fn new(base_res: Res<NodeId>) -> Self {
        PartialRes { base_res, unresolved_segments: 0 }
    }
    pub fn with_unresolved_segments(base_res: Res<NodeId>, mut unresolved_segments: usize) -> Self {
        if base_res == Res::Err {
            unresolved_segments = 0
        }
        let unresolved_segments: u32 =
            unresolved_segments.try_into().expect("Path had 2^32 unresolved segments");
        PartialRes { base_res, unresolved_segments }
    }
    pub fn base_res(&self) -> Res<NodeId> {
        self.base_res
    }
    pub fn unresolved_segments(&self) -> usize {
        self.unresolved_segments as usize
    }
    pub fn full_res(&self) -> Option<Res<NodeId>> {
        (self.unresolved_segments == 0).then_some(self.base_res)
    }
    pub fn expect_full_res(&self) -> Res<NodeId> {
        self.full_res().expect("unexpected unresolved segments")
    }
}`);
    return `export class PartialRes{
    constructor(private readonly base:Res<NodeId>,private readonly segments:u32=0){}
    static new(base_res:Res<NodeId>){
        return new PartialRes(base_res,0)
    }
    static with_unresolved_segments(base_res:Res<NodeId>,unresolved_segments:usize){
        if(base_res instanceof Failure){
            unresolved_segments=0
        }
        unresolved_segments=u32.try_into(unresolved_segments).expect("Path had 2^32 unresolved segments")
        return new PartialRes(base_res,unresolved_segments)
    }
    base_res():Res<NodeId>{return this.base}
    unresolved_segments():usize{return this.segments}
    full_res():Option<Res<NodeId>>{
        return this.segments===0?Some(this.base):None
    }
    expect_full_res():Res<NodeId>{
        return expect(this.full_res(),"unexpected unresolved segments")
    }
}`;
  }
  if(name==="Reexport"){
    read(fields,`pub enum Reexport {
    Single(DefId),
    Glob(DefId),
    ExternCrate(DefId),
    MacroUse,
    MacroExport,
}`);
    read(t,`impl Reexport {
    pub fn id(self) -> Option<DefId> {
        match self {
            Reexport::Single(id) | Reexport::Glob(id) | Reexport::ExternCrate(id) => Some(id),
            Reexport::MacroUse | Reexport::MacroExport => None,
        }
    }
}`);
    return `export const Reexport={
    id(self:Reexport):Option<DefId>{
        switch(self.tag){
            case "Single":case "Glob":case "ExternCrate":return Some(self.value)
            case "MacroUse":case "MacroExport":return None
        }
    }
}`;
  }
  if(name==="PerOwnerResolverData"){
    const a=read(fields,`pub struct PerOwnerResolverData<'tcx> @@body`);
    read(t,`impl<'tcx> PerOwnerResolverData<'tcx> {
    pub fn new(id: NodeId, def_id: LocalDefId) -> PerOwnerResolverData<'tcx> {
        PerOwnerResolverData { id, def_id, .. }
    }
    pub fn get_label_res(&self, id: NodeId) -> Option<NodeId> {
        self.label_res_map.get(&id).copied()
    }
    pub fn get_lifetime_res(&self, id: NodeId) -> Option<LifetimeRes> {
        self.lifetimes_res_map.get(&id).copied()
    }
    pub fn extra_lifetime_params(&self, id: NodeId) -> &[(Ident, NodeId, MissingLifetimeKind)] {
        self.extra_lifetime_params_map.get(&id).map_or(&[], |v| &v[..])
    }
}`);
    return `export class PerOwnerResolverData{
${defaultFields(a.body,known)}
    constructor(public id:NodeId,public def_id:LocalDefId){}
    static new(id:NodeId,def_id:LocalDefId):PerOwnerResolverData{
        return new PerOwnerResolverData(id,def_id)
    }
    get_label_res(id:NodeId):Option<NodeId>{
        return this.label_res_map.get(id)??None
    }
    get_lifetime_res(id:NodeId):Option<LifetimeRes>{
        return this.lifetimes_res_map.get(id)??None
    }
    extra_lifetime_params(id:NodeId):readonly [Ident,NodeId,MissingLifetimeKind][]{
        const v=this.extra_lifetime_params_map.get(id)
        if(v===undefined)return []
        if(Array.isArray(v))return v
        throw TypeError("expected lifetime parameter slice")
    }
}`;
  }
  if(name==="MainDefinition"){
    read(fields,`pub struct MainDefinition {
    pub res: Res<NodeId>,
    pub is_import: bool,
    pub span: Span,
}`);
    read(t,`impl MainDefinition {
    pub fn opt_fn_def_id(self) -> Option<DefId> {
        if let Res::Def(DefKind::Fn, def_id) = self.res { Some(def_id) } else { None }
    }
}`);
    return `export class MainDefinition{
    constructor(public res:Res<NodeId>,public is_import:bool,public span:Span){}
    opt_fn_def_id():Option<DefId>{
        const res=this.res
        return res.tag==="Def"&&res.kind===DefKind.Fn?Some(res.def_id):None
    }
}`;
  }
  throw SyntaxError("unsupported resolver impl "+name);
}

function grammar(t:Row){
  const rows=sections(t),names:Row=[],impls=new Map<string,Row>();
  const types=new Map<string,Row>();
  const defs=rows.items.map(({body})=>{
    const d=declaration(body),t=body.slice(d.start);
    for(const attr of d.attrs)need(bind(attr,"derive@@args")&&inside(attr.slice(1),"(").every(k=>
      ["Clone","Copy","Debug","PartialEq","Eq","Hash","StableHash","TyDecodable","TyEncodable",","].includes(k)),
      "resolver derives");
    if(t[0]==="impl"){
      const p=bind(t,"impl @name @@body")??read(t,"impl<'tcx> @name<'tcx> @@body");
      const id=p.name[0];
      need(!impls.has(id)&&types.has(id),"unique local resolver impl");
      impls.set(id,t);
    }else{
      need(d.vis==="pub","public resolution record");
      names.push(t[1]);types.set(t[1],body.slice(d.start-1));
    }
    return {d,t};
  });
  need(impls.size===4&&types.has("LifetimeRes")&&!rows.imports.length,"complete resolver method set");
  return {a:{},names,defs,impls,types};
}

export function resolverOwners(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["NodeMap","with_unresolved_segments","get_lifetime_res","opt_fn_def_id","Reexport"].every(k=>tokens.includes(k)))return;
  const {d,names,defs,impls,types,notes}=visitorSource(tokens,grammar);
  const expected=visitorSource(rustTokens(header),()=>({a:{}})).d;
  need(!d.modules.length&&d.uses.length===expected.uses.length&&d.uses.every(u=>
    !u.vis&&!u.extern&&!u.glob&&expected.uses.some(v=>v.local===u.local&&v.path.join("::")===u.path.join("::"))),
    "resolver import tree");
  need(defs.some(({d,t})=>t[0]==="enum"&&t[1]==="LifetimeRes"&&d.attrs.some(a=>a.includes("Copy"))),
    "copied lifetime resolution");
  const imports=d.uses.map(u=>u.local).filter(n=>!["StableHash","TyEncodable","TyDecodable"].includes(n));
  imports.push(...support.split(","));
  distinct([...names,...imports]);
  const known=new Set([...names,...imports]);
  const code:Row=[];
  for(const {d,t} of defs){
    const comment=notes(0,t[0],t[1]);
    if(comment)code.push(comment.trimEnd());
    if(t[0]==="impl"){
      const name=t[t[1]==="<"?5:1];
      code.push(methods(name,t,types.get(name)!,known));
    }else if(t[1]==="Reexport"||!impls.has(t[1]))code.push(resolutionData(d,known));
  }
  const api=resolutionInputs(resolve.recordIndex(),d);
  return ['import {'+imports.join(",")+'} from '+JSON.stringify(api),...code,notes(0)].join("\n");
}
