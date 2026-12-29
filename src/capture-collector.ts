import {basename} from "node:path";
import {bind,print,read} from "./choice-head";
import {includes} from "./clock-inputs";
import {definition,distinct,sections} from "./expansion-bridge";
import {patternWalk} from "./hir-pattern-walk";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function inputs(ctx:RecordIndex,query:string){
  const s=ctx.scope;
  const v=definition(s,"Visitor","trait","rustc_hir::intravisit");
  definition(s,"intravisit::Visitor","trait",v.id);
  const hir=definition(s,"hir::Pat","struct","rustc_hir::hir");
  definition(s,"hir::Expr","struct",hir.id);
  definition(s,"hir::Upvar","struct",hir.id);
  signature(hir,"pub struct Upvar{pub span:Span,}");
  const res=definition(s,"Res","enum","rustc_hir::def");
  const id=definition(s,"HirId","struct","rustc_hir_id");
  signature(id,"pub struct HirId{pub owner:OwnerId,pub local_id:ItemLocalId,}");
  definition(s,"Span","struct","rustc_span::span_encoding");
  const queries=definition(s,"Providers","struct","rustc_middle::queries");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const ty=tcx.parent?.(),map=ty?.parent?.()?.child("hir")?.child("map");
  const def=definition(queries,"DefId","struct","rustc_span::def_id");
  signature(queries,"query "+query+"(def_id:DefId)->Option<&'tcx FxIndexMap<hir::HirId,hir::Upvar>>");
  signature(def,"pub fn expect_local(self)->LocalDefId");
  signature(ty?.child("util"),"pub fn is_closure_like(self,def_id:DefId)->bool{matches!(self.def_kind(def_id),DefKind::Closure)}");
  signature(map,"pub fn hir_maybe_body_owned_by(self,id:LocalDefId)->Option<&'tcx Body<'tcx>>");
  signature(tcx,"pub arena:&'tcx WorkerLocal<Arena<'tcx>>,");
  const fx=definition(s,"FxIndexMap","type","rustc_data_structures::fx");
  signature(fx,"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  const set=s.find(["FxHashSet"]);
  need(set?.hashSet&&set.name==="FxHashSet"&&set.owner.id==="rustc_hash"&&includes(set.owner.packageTokens?.()??[],
    "pub type FxHashSet<V>=HashSet<V,FxBuildHasher>;"),"HIR set");
  const {base,file}=patternWalk(ctx,v,hir,res);
  const collections=ctx.provide(fx,"hir",'export {HirIdSet as FxHashSet,HirIdMap as FxIndexMap} from "@rc2ts/collections";\n');
  ctx.provide(s,"api",`import {Visitor as PatternVisitor,type HirId,type Span} from "${file}";
import type {Body,LocalDefId,Walk} from "${base}";
import type {FxIndexMap} from "${collections}";
import * as hir from "${file}";
export {hir};
export {Res,type HirId,type Span} from "${file}";
export {Some,None} from "@rc2ts/compat";
export interface DefId{expect_local():LocalDefId}
export type Upvars=FxIndexMap<HirId,{span:Span}>;
export interface TyCtxt{
    intravisit:Walk<unknown>;
    is_closure_like(id:DefId):boolean;
    hir_maybe_body_owned_by(id:LocalDefId):Body|null;
    ${query}(id:LocalDefId):Upvars|null;
    arena:{alloc(values:Upvars):Upvars};
}
export interface Providers{${query}(tcx:TyCtxt,id:DefId):Upvars|null}
// A single walker carries the same collector through nested visits.
// Separate override sets keep virtual dispatch at the trait boundary.
class Walker extends PatternVisitor<unknown>{
    constructor(readonly owner:VisitPat|VisitExpr){super()}
    get tcx(){return this.owner.tcx}
    visit_expr(x:hir.Expr){
        if(!(x instanceof hir.Expr))throw TypeError("expected hir.Expr");
        if(this.owner instanceof VisitExpr)this.owner.visit_expr(x);
        else hir.walk_expr(this,x);
    }
    visit_pat(p:hir.Pat){
        if(this.owner instanceof VisitPat)this.owner.visit_pat(p);
        else hir.walk_pat(this,p);
    }
    visit_path(x:hir.Path,id:HirId){
        if(this.owner instanceof VisitExpr)this.owner.visit_path(x,id);
        else hir.walk_path(this,x);
    }
}
export abstract class VisitPat{
    constructor(readonly tcx:TyCtxt){}
    readonly inner=new Walker(this);
    visit_body(b:Body){this.inner.visit_body(b)}
    abstract visit_pat(p:hir.Pat):void;
}
export abstract class VisitExpr{
    constructor(readonly tcx:TyCtxt){}
    readonly inner=new Walker(this);
    visit_body(b:Body){this.inner.visit_body(b)}
    abstract visit_path(p:hir.Path,id:HirId):void;
    abstract visit_expr(x:hir.Expr):void;
}
export const intravisit={
    walk_expr(v:VisitExpr,x:hir.Expr){hir.walk_expr(v.inner,x)},
    walk_pat(v:VisitPat,x:hir.Pat){hir.walk_pat(v.inner,x)},
    walk_path(v:VisitExpr,x:hir.Path){hir.walk_path(v.inner,x)},
};
`);
  return collections;
}

// Collect pattern bindings before scanning resolved local paths. Nested
// closures use the query result at the closure expression, in HIR order.
export function captureCollector(tokens:Row,index?:()=>RecordIndex){
  if(!index||!["Providers","Res","Visitor","visit_local_use","visit_pat","visit_expr"].every(t=>tokens.includes(t)))return;
  const {header,items,imports,footer}=sections(tokens);
  if(!bind(imports,`use rustc_data_structures::fx::{FxHashSet,FxIndexMap};
    use rustc_hir as hir;
    use rustc_hir::def::Res;
    use rustc_hir::intravisit::{self,Visitor};
    use rustc_hir::{self,HirId};
    use rustc_middle::query::Providers;
    use rustc_middle::ty::TyCtxt;
    use rustc_span::Span;`))return;
  need(items.length===6,"capture collector declarations");
  let a=read(items[0].body,`pub(crate) fn @provide(@providers:&mut Providers){
    @providers.@query=|tcx,@def|{
        if !tcx.is_closure_like(@def){return None;}
        let @local=@def.expect_local();
        let @body=tcx.hir_maybe_body_owned_by(@local)?;
        let mut @bindings=@Locals::default();
        @bindings.visit_body(&@body);
        let mut @uses=@Captures{tcx,@locals:&@bindings.@locals,@upvars:FxIndexMap::default(),};
        @uses.visit_body(&@body);
        if !@uses.@upvars.is_empty(){Some(tcx.arena.alloc(@uses.@upvars))}else{None}
    };
  }`);
  a=read(items[1].body,"#[derive(Default)] struct @Locals{@locals:FxHashSet<HirId>,}",a);
  a=read(items[2].body,`impl<'@t> Visitor<'@t> for @Locals{
    fn visit_pat(&mut self,@pat:&'@t hir::Pat<'@t>){
      if let hir::PatKind::Binding(_,@id,..)=@pat.kind{self.@locals.insert(@id);}
      intravisit::walk_pat(self,@pat);
    }
  }`,a);
  a=read(items[3].body,`struct @Captures<'@life,'@t>{
    tcx:TyCtxt<'@t>,@locals:&'@life FxHashSet<HirId>,@upvars:FxIndexMap<HirId,hir::Upvar>,}`,a);
  a=read(items[4].body,`impl @Captures<'_,'_>{
    fn visit_local_use(&mut self,@var:HirId,span:Span){
      if !self.@locals.contains(&@var){self.@upvars.entry(@var).or_insert(hir::Upvar{span});}
    }
  }`,a);
  a=read(items[5].body,`impl<'@t> Visitor<'@t> for @Captures<'_,'@t>{
    fn visit_path(&mut self,@path:&hir::Path<'@t>,_:HirId){
      if let Res::Local(@var)=@path.res{self.visit_local_use(@var,@path.span);}
      intravisit::walk_path(self,@path);
    }
    fn visit_expr(&mut self,@expr:&'@t hir::Expr<'@t>){
      if let hir::ExprKind::Closure(@closure)=@expr.kind
        &&let Some(@upvars)=self.tcx.@query(@closure.def_id){
        for (&@var,@value) in @upvars{self.visit_local_use(@var,@value.span);}
      }
      intravisit::walk_expr(self,@expr);
    }
  }`,a);
  const importsTS="hir,Res,intravisit,VisitPat,VisitExpr,HirId,Providers,TyCtxt,Span,Some,None";
  const reserved=[...importsTS.split(","),"FxHashSet","FxIndexMap","self"];
  distinct([...reserved,a.provide[0],a.Locals[0],a.Captures[0],a.providers[0],"tcx",a.def[0],a.local[0],a.body[0],a.bindings[0],a.uses[0]]);
  distinct([...reserved,a.expr[0],a.closure[0],a.upvars[0],a.value[0],a.var[0]]);
  distinct([a.path[0],a.var[0],"Res","intravisit","span"]);
  distinct(["hir","intravisit",a.pat[0],a.id[0]]);
  distinct(["constructor","tcx","inner","NestedFilter","maybe_tcx",a.upvars[0],a.locals[0]]);
  need(![a.upvars[0],a.locals[0]].some(s=>s.startsWith("visit_")),"visitor method shadow");
  const ctx=index(),fx=inputs(ctx,a.query[0]);
  const body=print(a,`~0export function @provide(@providers:Providers) {
    @providers.@query = (tcx, @def) => {
        if (!tcx.is_closure_like(@def)) {
            return None;
        }
        let @local = @def.expect_local();
        let @body = tcx.hir_maybe_body_owned_by(@local);
        if (!@body) return None;

        let @bindings = @Locals.default(tcx);
        @bindings.visit_body(@body);
        let @uses = new @Captures(
            tcx,
            @bindings.@locals,
            FxIndexMap.default(),
        );
        @uses.visit_body(@body);
        if (!@uses.@upvars.is_empty()) {
            return Some(tcx.arena.alloc(@uses.@upvars))
        } else {
            return None
        }
    };
}

~1class @Locals extends VisitPat {
    @locals = new FxHashSet<HirId>();
    static default(tcx:TyCtxt){return new @Locals(tcx)}
~2    visit_pat(@pat:hir.Pat) {
        if (@pat.kind.tag === hir.PatKind.Binding) {
            let {hir_id:@id}=@pat.kind;
            this.@locals.insert(@id);
        }
        intravisit.walk_pat(this, @pat);
    }
}

~3class @Captures extends VisitExpr {
    constructor(tcx:TyCtxt, readonly @locals:FxHashSet<HirId>, readonly @upvars:FxIndexMap<HirId,hir.Upvar>) { super(tcx); }
~4    visit_local_use(@var:HirId,span:Span) {
        if (!this.@locals.contains(@var)) {
            this.@upvars.entry(@var).or_insert({span});
        }
    }
~5    visit_path(@path:hir.Path, _:HirId) {
        if (@path.res.tag===Res.Local) {
            let {var_id:@var}=@path.res;
            this.visit_local_use(@var, @path.span)
        }
        intravisit.walk_path(this, @path);
    }
    visit_expr(@expr:hir.Expr) {
        if (@expr instanceof hir.Expr && @expr.kind.tag === hir.ExprKind.Closure) {
            let @closure = @expr.kind;
            let @upvars=this.tcx.@query(@closure.def_id);
            if (@upvars) {
~6                for (let {key:@var,value:@value} of @upvars.iter()) {
                    this.visit_local_use(@var,@value.span);
                }
            }
        }
        intravisit.walk_expr(this,@expr);
    }
}`).replace(/\b(hir_id|var_id):\1\b/g,"$1");
  const notes=items.map((item,i)=>{
    const pad=[2,4,5].includes(i)?"    ":"";
    const comments=i===5?item.docs:[...item.docs,...item.comments];
    return comments.map(t=>pad+t+"\n").join("");
  });
  notes.push(items[5].comments.map(t=>"                "+t+"\n").join(""));
  return [...header,`import {FxHashSet,FxIndexMap} from "${fx}";`,
    `import {${importsTS}} from "./${basename(ctx.scope.file,".rs")}.api";`,
    "",body.replace(/~(\d)/g,(_,n)=>notes[Number(n)]),...footer,""].join("\n");
}
