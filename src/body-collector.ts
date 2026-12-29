// A query can collect nested HIR bodies by overriding the otherwise
// shallow visitor. Resolve the query and body map in the caller's crate.
import {basename} from "node:path";
import {bind,read,print} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {bodyWalk} from "./hir-body-walk";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function inputs(ctx:RecordIndex,query:string){
  const s=ctx.scope;
  const v=definition(s,"Visitor","trait","rustc_hir::intravisit");
  const hir=definition(s,"hir::BodyId","struct","rustc_hir::hir");
  const local=definition(s,"LocalDefId","struct","rustc_span::def_id");
  signature(local,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  const queries=definition(s,"Providers","struct","rustc_middle::queries");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const list=definition(s,"ty::List","type","rustc_middle::ty::list");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(queries,"query "+query+"(key:LocalDefId)->&'tcx ty::List<LocalDefId>");
  signature(tcx,"pub fn mk_local_def_ids(self,def_ids:&[LocalDefId])->&'tcx List<LocalDefId>");
  const ty=tcx.parent?.(),map=ty?.parent?.()?.child("hir")?.child("map");
  signature(ty?.child("util"),"pub fn typeck_root_def_id_local(self,def_id:LocalDefId)->LocalDefId");
  signature(map,"pub fn hir_body(self,id:BodyId)->&'tcx Body<'tcx>");
  signature(map,"pub fn hir_body_owned_by(self,id:LocalDefId)->&'tcx Body<'tcx>");
  signature(map,"pub fn hir_body_owner_def_id(self,BodyId{hir_id}:BodyId)->LocalDefId");
  need(s.prelude("Vec")&&s.prelude("vec")&&!s.macro(["vec"]),"nested list");
  const walk=bodyWalk(ctx,v,hir);
  ctx.provide(s,"api",`import * as hir from "${walk}";
import {InternedList} from "@rc2ts/host";
export type {Vec} from "@rc2ts/compat";
export {Visitor,type LocalDefId} from "${walk}";
export type {hir};
export namespace ty{
    export type List<T>=InternedList<T>;
}
export function eq(left:hir.LocalDefId,right:hir.LocalDefId){
    return left.local_def_index===right.local_def_index;
}
export interface TyCtxt<T>{
    intravisit:hir.Walk<T>;
    hir_body_owned_by(id:hir.LocalDefId):hir.Body;
    hir_body_owner_def_id(id:hir.BodyId):hir.LocalDefId;
    typeck_root_def_id_local(id:hir.LocalDefId):hir.LocalDefId;
    hir_body(id:hir.BodyId):hir.Body;
    mk_local_def_ids(ids:readonly hir.LocalDefId[]):ty.List<hir.LocalDefId>;
}
export interface Providers{
    ${query}<T>(tcx:TyCtxt<T>,item:hir.LocalDefId):ty.List<hir.LocalDefId>;
}
`);
}
export function bodyCollector(tokens:Row,index?:()=>RecordIndex){
  if(!index||!["Providers","Visitor","visit_nested_body","typeck_root_def_id_local"].every(k=>tokens.includes(k)))return;
  const {imports,header,items,footer}=sections(tokens);
  if(!bind(imports,`use rustc_hir as hir;
    use rustc_hir::def_id::LocalDefId;
    use rustc_hir::intravisit::Visitor;
    use rustc_middle::query::Providers;
    use rustc_middle::ty::{self,TyCtxt};`))return;
  need(items.length===4,"body visitor items");
  let a=read(items[0].body,`fn @query<'@t>(tcx:TyCtxt<'@t>,@item:LocalDefId)->&'@t ty::List<LocalDefId>{
    let @body=tcx.hir_body_owned_by(@item);
    let mut @collector=@class {tcx,@root:@item,@ids:vec![]};
    @collector.visit_body(@body);
    tcx.mk_local_def_ids(&@collector.@ids)
  }`);
  a=read(items[1].body,"struct @class<'@t>{tcx:TyCtxt<'@t>,@root:LocalDefId,@ids:Vec<LocalDefId>,}",a);
  a=read(items[2].body,`impl<'@t> Visitor<'@t> for @class<'@t>{
    fn visit_nested_body(&mut self,@id:hir::BodyId){
      let @owner=self.tcx.hir_body_owner_def_id(@id);
      if self.tcx.typeck_root_def_id_local(@owner)==self.@root{
        let @child=self.tcx.hir_body(@id);
        self.visit_body(@child);
        self.@ids.push(@owner);
      }
    }
  }`,a);
  a=read(items[3].body,`pub(super) fn @register(@table:&mut Providers){
    *@table=Providers{@query,..*@table};
  }`,a);
  const names=["hir","LocalDefId","Visitor","Providers","ty","TyCtxt","Vec","eq","self"];
  distinct([...names,a.query[0],a.class[0],a.register[0],"tcx",a.item[0],a.body[0],a.collector[0]]);
  distinct([...names,a.t[0],a.id[0],a.owner[0],a.child[0]]);
  distinct(["tcx","constructor","maybe_tcx","NestedFilter",a.root[0],a.ids[0]]);
  need(![a.root[0],a.ids[0]].some(id=>id.startsWith("visit_")),"visitor method shadow");
  distinct([a.table[0],a.query[0]]);
  const ctx=index();
  inputs(ctx,a.query[0]);
  const doc=(n:number)=>[...items[n].docs,...items[n].comments];
  return [...header,`import {hir,LocalDefId,Visitor,Providers,ty,TyCtxt,Vec,eq} from "./${basename(ctx.scope.file,".rs")}.api";`,
    ...doc(0),print(a,`function @query<@t>(tcx:TyCtxt<@t>,@item:LocalDefId):ty.List<LocalDefId>{
    let @body=tcx.hir_body_owned_by(@item);
    let @collector=new @class(tcx,@item,[]);
    @collector.visit_body(@body);
    return tcx.mk_local_def_ids(@collector.@ids);
}`),
    ...doc(1),print(a,`class @class<@t> extends Visitor<@t>{
    constructor(readonly tcx:TyCtxt<@t>,readonly @root:LocalDefId,readonly @ids:Vec<LocalDefId>){super()}`),
    ...items[2].docs,print(a,`    visit_nested_body(@id:hir.BodyId){
        let self=this;
        let @owner=self.tcx.hir_body_owner_def_id(@id);
        if(eq(self.tcx.typeck_root_def_id_local(@owner),self.@root)){`),
    ...items[2].comments.map(line=>"            "+line),print(a,`            let @child=self.tcx.hir_body(@id);
            self.visit_body(@child);
            self.@ids.push(@owner);
        }
    }
}`),
    ...doc(3),print(a,`export function @register(@table:Providers){
    @table.@query=@query;
}`),...footer,""].join("\n");
}
