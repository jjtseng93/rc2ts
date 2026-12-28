// Resolve the concrete aliases used by a canonical-record lookup. These are
// external inputs, not translations of the type checker or interner.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {generatedQuery} from "./generated-queries";
import {variantTags,signature} from "./lint-handler";
import {shape} from "./record-repetitions";
import {variants} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {decl,formals,members,ty} from "./receiver-types";
import {checkSimilarity} from "./similarity";

function find(s:RecordScope,path:string){
  const b=s.find(path.split("::"));
  ensure(b?.owner.local,"unresolved type "+path);
  return b;
}
function same(s:RecordScope,path:string,b:RecordBinding){
  ensure(sameBinding(s.find(path.split("::")),b),"unmatched type "+path);
}
function operation(b:RecordBinding,owner:RecordScope,params:string,text:string){
  same(owner,b.name,b);
  const hit=owner.source().implementations.some(({row,start})=>{
    const i=row.indexOf("{",start);
    if(!shape(row.slice(start,i),"impl"+params+b.name+params))return false;
    return [...members(row,i)].some(d=>d.vis==="pub"&&shape(d.row.slice(d.start,d.row.indexOf("{",d.start)),text));
  });
  ensure(hit,"missing input operation "+text);
}
function entries(b:RecordBinding){
  const {row}=decl(b);
  ensure(b.kind==="enum","expected input enum");
  return variants(row.slice(formals(b).end+1,-1));
}
export function optionInput(ctx:RecordIndex){
  const s=ctx.scope,results=find(s,"ty::TypeckResults"),typeck=results.owner;
  const hir=find(s,"hir::HirId"),cx=find(s,"TyCtxt"),defKind=find(s,"DefKind"),id=find(typeck,"DefId");
  const user=find(s,"CanonicalUserType"),canonical=find(typeck,"Canonical"),ir=find(canonical.owner,"ir::Canonical");
  same(typeck,"HirId",hir);same(typeck,user.name,user);same(canonical.owner,cx.name,cx);
  signature(typeck,"pub type CanonicalUserType<'tcx>=Canonical<'tcx,UserType<'tcx>>;");
  signature(canonical.owner,"pub type Canonical<'tcx,V>=ir::Canonical<TyCtxt<'tcx>,V>;");
  signature(ir.owner,"pub struct Canonical<I:Interner,V>{pub value:V,pub max_universe:UniverseIndex,pub var_kinds:I::CanonicalVarKinds,}");
  ensure(decl(ir).attrs.some(a=>shape(a,"derive_where(Copy;I:Interner,V:Copy)")),"non-copy canonical");
  signature(typeck,"pub struct UserType<'tcx>{pub kind:UserTypeKind<'tcx>,pub bounds:ty::Clauses<'tcx>,}");
  const record=find(typeck,"UserType"),userKind=find(typeck,"UserTypeKind");
  same(s,"ty::UserTypeKind",userKind);
  for(const b of [record,userKind,id])ensure(decl(b).attrs.some(a=>a[0]==="derive"&&a.includes("Copy")),"non-copy record "+b.name);
  signature(typeck,"pub enum UserTypeKind<'tcx>{Ty(Ty<'tcx>),TypeOf(DefId,UserArgs<'tcx>),}");
  ensure(find(typeck,"UserArgs").kind==="struct","unresolved user arguments");
  const args="<'tcx>";
  operation(results,typeck,args,"fn user_provided_types(&self)->LocalTableInContext<'_,CanonicalUserType<'tcx>>");
  operation(results,typeck,args,"fn node_type(&self,id:HirId)->Ty<'tcx>");
  operation(find(typeck,"LocalTableInContext"),typeck,"<'a,V>","fn get(&self,id:HirId)->Option<&'a V>");
  const kind=find(s,"ty::TyKind"),concrete=find(kind.owner,"ir::TyKind"),adt=find(s,"ty::AdtDef");
  same(kind.owner,"TyCtxt",cx);same(adt.owner,"DefId",id);
  signature(kind.owner,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  operation(find(typeck,"Ty"),kind.owner,args,"fn kind(self)->TyKind<'tcx>");
  const interner=cx.owner.child("impl_interner");ensure(interner,"missing interner");
  same(interner,"ty::AdtDef",adt);same(interner,"TyCtxt",cx);
  signature(interner,"type AdtDef=ty::AdtDef<'tcx>;");
  operation(adt,adt.owner,args,"fn did(self)->DefId");
  const lookup=generatedQuery(ty(cx.name,[ty("$tcx")],cx),"def_kind",ty(id.name,[],id));
  ensure(sameBinding(lookup.result.binding,defKind),"unexpected query type");
  const tag=variantTags(defKind.owner,defKind.name)+"\n";
  checkSimilarity(defKind.owner.id+"::"+defKind.name,decl(defKind).row.join(" "),tag);
  const kinds=entries(concrete),users=entries(userKind);
  const variantsOf=(set:ReturnType<typeof entries>,signature:string)=>{
    const names=[...set.values()].filter(v=>v.tuple?.length===2&&v.tuple[0]?.join("")===signature);
    ensure(names.length===1,"ambiguous tuple field "+signature);return names[0].name;
  };
  const input=variantsOf(kinds,"I::AdtDef"),write=variantsOf(users,id.name);
  const type=(values:Map<string,unknown>,name:string,payload:string)=>{
    const other=[...values.keys()].filter(k=>k!==name).map(k=>JSON.stringify(k));
    ensure(other.length,"expected alternate variants");
    return '{ tag: '+JSON.stringify(name)+'; v0: '+payload+' } | { tag: '+other.join(" | ")+'; v0:null }';
  };
  const types=(spec:string)=>`import type { DefKind } from "${spec}";
declare const $rust: unique symbol;
type Opaque<N extends string,L=never> = { readonly [$rust]: readonly [N,L] };
export type DefId = Opaque<"DefId">;
export namespace hir { type HirId = Opaque<"HirId">; }
export interface TyCtxt<$tcx> { def_kind(id: DefId): DefKind; }
export interface AdtDef<$tcx> { did(): DefId; }
export interface Ty<$tcx> { kind(): ${type(kinds,input,"AdtDef<$tcx>")}; }
export type UserArgs<$tcx> = Opaque<"UserArgs",$tcx>;
export interface CanonicalUserType<$tcx> {
    value: { kind: { tag: "TypeOf"; v0: DefId; readonly v1: UserArgs<$tcx> } | { tag: "Ty"; readonly v0: Ty<$tcx>; readonly v1:null }; readonly bounds: Opaque<"Clauses",$tcx> };
    readonly max_universe: number;
    readonly var_kinds: Opaque<"CanonicalVarKinds",$tcx>;
}
export namespace ty {
    interface TypeckResults<$tcx> {
        user_provided_types(): { get(id: hir.HirId): CanonicalUserType<$tcx> | null };
        node_type(id: hir.HirId): Ty<$tcx>;
    }
}
`;
  return {input,write,def:entries(defKind),tuple(name:string){
    const item=s.variant(["ty",name]);
    return item?.owner===concrete.owner&&item.name===concrete.name&&item.variant===name&&kinds.get(name)?.tuple?.length;
  },publish(){
    const spec=ctx.provide(defKind.owner,defKind.name,tag);
    return {spec,inputs:ctx.inputs(s,types(spec))};
  }};
}
