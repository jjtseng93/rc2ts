// Resolve and translate a pair of tuple visitors over the same trait ids.
// Raw similarity is checked independently for each declaration and impl.
import {print,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {hirTypeWalk} from "./hir-type-walk";
import {signature,variantTags} from "./lint-handler";
import type {RecordScope,RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";

export function objectVisitors(ctx:RecordIndex,scope:RecordScope){
  const hir=definition(scope,"hir::Ty","struct","rustc_hir::hir");
  const v=definition(scope,"Visitor","trait","rustc_hir::intravisit");
  definition(scope,"walk_ty","fn",v.id);
  for(const [name,type] of [["LifetimeKind","enum"],["Lifetime","struct"],["TyKind","enum"],["AmbigArg","enum"]])
    definition(scope,name,type,hir.id);
  const id=definition(scope,"DefId","struct","rustc_span::def_id");
  signature(id,"pub index:DefIndex,pub krate:CrateNum,");
  definition(scope,"Span","struct","rustc_span::span_encoding");
  const sets=definition(scope,"FxIndexSet","type","rustc_data_structures::fx");
  signature(sets,"pub type FxIndexSet<V>=indexmap::IndexSet<V,FxBuildHasher>;");
  const tv=definition(scope,"TypeVisitor","trait","rustc_type_ir::visit");
  definition(scope,"TypeSuperVisitable","trait",tv.id);
  signature(tv,"fn super_visit_with<V:TypeVisitor<I>>(&self,visitor:&mut V)->V::Result;");
  signature(tv,"fn visit_ty(&mut self,t:I::Ty)->Self::Result");
  const mid=definition(scope,"Ty","struct","rustc_middle::ty");
  definition(scope,"TyCtxt","struct",mid.id+"::context");
  const kind=scope.variant(["ty","Dynamic"])?.owner;
  need(kind?.id==="rustc_type_ir::ty_kind","dynamic predicate");
  signature(kind,"Dynamic(I::BoundExistentialPredicates,Region<I>),");
  signature(mid.child("predicate"),"pub fn principal_def_id(&self)->Option<DefId>");
  need(scope.variant(["TyKind","TraitObject"])?.owner===hir&&scope.variant(["LifetimeKind","ImplicitObjectLifetimeDefault"])?.owner===hir,"implicit object lifetime");
  need(scope.prelude("Some")&&scope.prelude("Vec"),"visitor prelude");
  const {api,walk}=hirTypeWalk(ctx,v,hir);
  const input=scope.source().tokens;
  function pair(name:string){
    const item=scope.source().items.get(name);
    need(item&&!item.attrs.length,"visitor "+name);
    const start=input.findIndex((t,i)=>t==="pub"&&input[i+1]==="struct"&&input[i+2]===name);
    need(start>=0,"visitor declaration");
    const second=itemEnd(input,start);
    need(input[second]==="impl","visitor impl");
    return input.slice(start,itemEnd(input,second));
  }
  const typed=pair("TraitObjectVisitor");
  const a=read(typed,`pub struct TraitObjectVisitor(pub FxIndexSet<DefId>);
    impl<'@tcx> TypeVisitor<TyCtxt<'@tcx>> for TraitObjectVisitor{
      fn visit_ty(&mut self,@t:Ty<'@tcx>){
        match @t.kind(){
          ty::Dynamic(@preds,@re) if @re.is_static()=>{
            if let Some(@def)=@preds.principal_def_id(){self.0.insert(@def);}
          }
          _=>@t.super_visit_with(self),
        }
      }
    }`);
  distinct(["self","ty","k",a.t[0],a.def[0],a.preds[0],a.re[0]]);
  const first=print(a,`export type TraitObjectVisitor=[FxIndexSet<DefId>];
export const TypeVisitor:TypeVisit<TyCtxt,TraitObjectVisitor>={
    visit_ty(self,@t:Ty){
        let k=@t.kind();
        if(k.tag===ty.Dynamic && k.@re.is_static()){
            let @def=k.@preds.principal_def_id();
            if(@def)self[0].insert(@def);
        }else @t.super_visit_with(self);
    }
}`);
  checkSimilarity(scope.id+"::TraitObjectVisitor",typed.join(" "),first);
  const ast=pair("HirTraitObjectVisitor");
  const b=read(ast,`pub struct HirTraitObjectVisitor<'@l>(pub &'@l mut Vec<Span>,pub DefId);
    impl<'@a,'@tcx> Visitor<'@tcx> for HirTraitObjectVisitor<'@a>{
      fn visit_ty(&mut self,@t:&'@tcx hir::Ty<'@tcx,AmbigArg>){
        if let TyKind::TraitObject(@bounds,@lt)=@t.kind
          && let Lifetime{kind:LifetimeKind::ImplicitObjectLifetimeDefault,..}=@lt.pointer(){
            for @ptr in @bounds{
              if Some(self.1)==@ptr.trait_ref.trait_def_id(){self.0.push(@ptr.span);}
            }
          }
        walk_ty(self,@t);
      }
    }`);
  distinct(["self","TyKind","LifetimeKind","same","walk_ty",b.t[0],b.bounds[0],b.lt[0],b.ptr[0]]);
  // The lifetime in the walk_ty input is already the dereferenced TaggedRef.
  distinct(["lifetime",b.bounds[0],b.ptr[0],b.t[0]]);
  const second=print(b,`export type HirTraitObjectVisitor=HirVisitor<Vec<Span>,DefId>;
export class VisitorForHirTraitObjectVisitor<@tcx>{
    visit_ty(self:HirTraitObjectVisitor,@t:hir.Ty<@tcx,AmbigArg>){
        if(@t.kind.tag===TyKind.TraitObject){
            let {bounds:@bounds,lifetime}=@t.kind;
            if("kind" in lifetime&&lifetime.kind===LifetimeKind.ImplicitObjectLifetimeDefault){
                for(let @ptr of @bounds){
                    if(same(self._1,@ptr.trait_ref.trait_def_id())){
                        self._0.push(@ptr.span);
                    }
                }
            }
        }
        walk_ty(self,@t);
    }
}`);
  checkSimilarity(scope.id+"::HirTraitObjectVisitor",ast.join(" "),second);
  const tags=variantTags(kind,"TyKind","ty");
  return ctx.provide(scope,"objects",`import type {Vec,DefIndexSet as FxIndexSet} from "@rc2ts/collections";
import {TyKind,LifetimeKind,VisitTyUnit,Visitor as Base,type Walk,type TraitSpan as Span,type Ty as HirTy,type TraitId as DefId} from "${api}";
import {walk_ty as walk} from "${walk}";
const walk_ty=walk<never>;
export type {DefId,Span as TraitSpan};
${tags}
type Dynamic={${a.re[0]}:{is_static():boolean};${a.preds[0]}:{principal_def_id():DefId|null}};
export type Kind={tag:ty.Dynamic}&Dynamic | {tag:Exclude<ty,ty.Dynamic>};
export interface Ty{kind():Kind;super_visit_with(visitor:TraitObjectVisitor):void}
interface TyCtxt{Ty:Ty}
interface TypeVisit<I extends TyCtxt,V>{visit_ty(self:V,t:I["Ty"]):void}
type AmbigArg=never;
namespace hir{export type Ty<tcx,A>=[A] extends [AmbigArg]?HirTy:never}
type HirVisitor<X,Y>=Base<never>&{readonly _0:X;readonly _1:Y};
function same(a:DefId,b:DefId|null){return b!==null&&a.krate===b.krate&&a.index===b.index}
${first}

${second}

const visitor=new VisitorForHirTraitObjectVisitor<never>();
export const HirTraitObjectVisitor=class extends Base<never> implements HirTraitObjectVisitor{
    readonly _0:Vec<Span>;
    readonly _1:DefId;
    constructor(traits:Vec<Span>,id:DefId,readonly tcx:{intravisit:Walk}){
        super();this._0=traits;this._1=id;
    }
    maybe_tcx(){return this.tcx}
    readonly visits=new VisitTyUnit((t:HirTy)=>visitor.visit_ty(this,t));
}
`);
}
