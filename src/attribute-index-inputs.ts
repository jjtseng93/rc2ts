// Bind both forms of HasAttrs and expand each call through the real macro
// before exposing the two requested parsed payloads to the lookup helper.
import {inside,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {attributePatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

function verify(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const names=new Set(["EiiDecl","EiiImpl","EiiImplResolution","find_attr","FxIndexMap","DefId","LocalCrate","TyCtxt","bug"]);
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"attribute index imports");
    if(u.local==="bug"||u.local==="find_attr"){
      const mac=s.macro(u.path);
      need(mac&&mac.owner===s.macro([u.local])?.owner&&mac.name===u.local,"unresolved attribute macro");
    }else same(s,u.path.join("::"),find(s,u.local));
  }
  need(!names.size&&!d.modules.length&&s.prelude("Some")&&s.prelude("Default")&&s.prelude("Vec")&&
    s.macro(["bug"])?.owner.id==="rustc_span::macros","attribute index prelude");
  signature(binding(s,"FxIndexMap","type").owner,"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  signature(binding(s,"LocalCrate","struct").owner,"pub struct LocalCrate;");
  const decl=binding(s,"EiiDecl","struct"),impl=binding(s,"EiiImpl","struct"),res=binding(s,"EiiImplResolution","enum");
  same(decl.owner,"DefId",binding(s,"DefId","struct"));
  same(impl.owner,"EiiImplResolution",res);
  same(res.owner,"DefId",binding(s,"DefId","struct"));
  for(const b of [decl,impl,res]){
    need(b.owner.source().items.get(b.name)?.attrs.some(r=>r[0]==="derive"&&r.includes("Copy")),"expected Copy attribute payload");
  }
  signature(decl.owner,"pub struct EiiDecl{pub foreign_item:DefId,pub impl_unsafe:bool,pub name:Ident,}");
  signature(impl.owner,`pub struct EiiImpl{pub resolution:EiiImplResolution,pub impl_unsafe_span:Option<Span>,
    pub span:Span,pub inner_span:Span,pub is_default:bool,}`);
  signature(res.owner,"pub enum EiiImplResolution{Macro(DefId),Known(DefId),Error(ErrorGuaranteed),}");
  const ids=find(s,"DefId").owner,cx=find(s,"TyCtxt").owner,ty=cx.parent?.(),root=ty?.parent?.();
  signature(ids,"impl From<LocalDefId>for DefId{fn from(local:LocalDefId)->DefId{local.to_def_id()}}");
  signature(ids,"pub struct DefId{pub index:DefIndex,pub krate:CrateNum,}");
  signature(ids,"impl fmt::Debug for DefId{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{(*DEF_ID_DEBUG)(*self,f)}}");
  signature(root?.child("queries"),"query hir_crate_items(_:())->&'tcx rustc_middle::hir::ModuleItems{");
  signature(root?.child("hir"),"pub fn eiis(&self)->impl Iterator<Item=LocalDefId>{self.eiis.iter().copied()}");
  for(const key of ["LocalDefId","DefId"])signature(ty,`impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>>for ${key}{
    fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx[rustc_attr_ir::Attribute]{`);
  signature(cx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(find(cx,"DiagCtxtHandle").owner,
    "pub fn span_delayed_bug(self,sp:impl Into<MultiSpan>,msg:impl Into<Cow<'static,str>>,)->ErrorGuaranteed{");
}

export function attributeIndexInputs(ctx:RecordIndex,d:Directives,a:Captures){
  verify(ctx,d);
  const s=ctx.scope;
  function lookup(args:string[],id:string,kind:string,copy:boolean){
    const row=inside(args,"(");
    const p=read(row,"@cx,@arg,@variant(@x)=>"+(copy?"*":"")+"@x",{cx:a.cx,arg:a[id],variant:[kind]});
    const x=p.x[0];
    const variants=attributePatterns(s,"find_attr",row,p.cx[0],p.arg[0],kind+"("+x+")",(copy?"*":"")+x);
    const fields=variants.get(kind)?.tuple;
    need(fields?.length===1&&fields[0].join("")===(copy?"EiiDecl":"Box<EiiImpl>"),"parsed attribute payload");
    return [...variants.keys()].indexOf(kind);
  }
  const dec=lookup(a.select,"key","EiiDeclaration",true);
  const impl=lookup(a.impl,"id","EiiImpl",false);
  need(lookup(a.declCall,"id","EiiDeclaration",true)===dec&&lookup(a.fromMacro,"mid","EiiDeclaration",true)===dec,"attribute tag");
  const spec=ctx.inputs(s,`import type {CopiedRows} from "@rc2ts/host";
export type DefId={readonly krate:number;readonly index:number};
export type LocalCrate=undefined;
type Span={readonly lo:number;readonly hi:number};
type Ident={readonly span:Span;readonly name:string};
export interface EiiDecl{
    readonly foreign_item:DefId;
    readonly impl_unsafe:boolean;
    readonly name:Ident;
}
type Attr={tag:1|2}|{tag:0;v0:number|{tag:number}|{tag:${dec};v0:EiiDecl}|{tag:${impl};v0:EiiImpl}};
export interface HasAttrs{get_attrs(tcx:TyCtxt<unknown>):readonly Attr[]}
export interface LocalDefId extends HasAttrs{
    readonly local_def_index:number;
    into():DefId;
}
export type EiiImplResolution={tag:"Macro";id:DefId&HasAttrs}|{tag:"Known";id:DefId}|{tag:"Error";error:unknown};
export interface EiiImpl{
    readonly resolution:EiiImplResolution;
    readonly impl_unsafe_span:Span|null;
    readonly span:Span;
    readonly inner_span:Span;
    readonly is_default:boolean;
}
export interface TyCtxt<L>{
    hir_crate_items():{eiis():CopiedRows<LocalDefId>};
    dcx():{span_delayed_bug(span:Span,message:string):unknown};
    DEF_ID_DEBUG(id:DefId):string;
}
`);
  const attrs=ctx.provide(s,"attrs",`import type {TyCtxt,HasAttrs,EiiDecl,EiiImpl as Impl} from ${JSON.stringify(spec)};
export type {EiiDecl};
export type {EiiImplResolution} from ${JSON.stringify(spec)};
export type EiiImpl=Impl;
export const EiiDeclaration=${dec},EiiImpl=${impl};
export function find_attr(tcx:TyCtxt<unknown>,id:HasAttrs,kind:typeof EiiDeclaration):EiiDecl|null;
export function find_attr(tcx:TyCtxt<unknown>,id:HasAttrs,kind:typeof EiiImpl):EiiImpl|null;
export function find_attr(tcx:TyCtxt<unknown>,id:HasAttrs,kind:number){
    for(const i of id.get_attrs(tcx)){
        if(!("v0" in i)||i.tag!==0)continue;
        const value=i.v0;
        if(typeof value==="object"&&value.tag===kind&&"v0" in value)return value.v0;
    }
    return null;
}
`);
  return {spec,attrs};
}
