import type {Context,Span,TyCtxt} from "../output/rustc_ty_walk/src/@lib";
import type {TypeVisitable,TypeVisitor} from "../output/rustc_type_ir/src/visit.visitor";
import {DefKind} from "../output/rustc_hir/src/def.DefKind";

type V=TypeVisitor<Context<void>>;
export type Node=TypeVisitable<Context<void>>;
export const item={local_def_index:12};
class ByteSpan{constructor(readonly lo:number,readonly hi:number){}}
function span(lo:number){return new ByteSpan(lo,lo+1);}
class Unnormalized<T>{
  constructor(private value:T){}
  skip_norm_wip(){return this.value;}
  instantiate_identity(){return this;}
}
class Ty{
  constructor(readonly text:string){}
  visit_with(v:V){v.visit_ty(this);}
  super_visit_with(_v:V){}
  map_bound(map:(v:Ty)=>Ty){return map(this);}
  as_slice(){return this;}
  len(){return this.values.length;}
  values=["Self","T🦀"];
  slice(start:number){return new Ty(this.values.slice(start).join(","));}
  kind(){return new Adt(this);}
}
class Adt {
  readonly tag="Adt" as const;
  constructor(readonly args:Ty){}
  debug(){return "Adt";}
  def=new Def();
}
class Def {
  all_fields(){return [new Field()];}
}
class Field {
  did={krate:0,index:5};
  ty(){return new Ty("field");}
}
export let inferred=false,anon=false,stopped=0,aliasReads=0;
export function configure(suggestable:boolean,nonType:boolean){
  inferred=suggestable;
  anon=nonType;
}
function hir(lo:number){return {span:span(lo),is_suggestable_infer_ty(){return inferred;}};}
function bound():[Unnormalized<Ty>,Span]{return [new Unnormalized(new Ty("clause")),span(42)];}
export class Query implements TyCtxt<void>{
  constructor(readonly tag:DefKind){}
  def_kind(): ReturnType<TyCtxt<void>["def_kind"]>{
    const tag=this.tag;
    const debug=()=>String(tag);
    if(tag===DefKind.Impl)return {tag,of_trait:true,debug};
    return {tag,debug};
  }
  hir_node_by_def_id(){return new Hir();}
  type_of(){aliasReads++;return new Unnormalized(new Ty("type"));}
  explicit_clauses_of(){return new Clauses();}
  fn_sig(){return new Signature();}
  anon_const_kind(){return anon?"NonTypeSystemInline" as const:"MCG" as const;}
  explicit_item_bounds(){return new Bounds();}
  def_ident_span(){return new Ident();}
  def_span(){return span(41);}
  impl_trait_ref(){return new Impl();}
}
class Impl {
  args=new Ty("Self");
  instantiate_identity(){return this;}
  skip_norm_wip(){return this;}
}
class Clauses {
  instantiate_identity(){return [bound()];}
}
class Predicate {
  skip_norm_wip():[Ty,Span]{return [new Ty("bound"),span(30)];}
}
class Bounds {
  iter_identity_copied(){return [new Predicate()];}
}
class Ident {
  is_some(){return true;}
  unwrap(){return span(40);}
}
class Hir {
  ty(){return hir(7);}
  fn_decl(){return new Fn();}
  expect_item(){return this;}
  expect_impl(){return this;}
  of_trait=new Trait();
}
class Trait {
  is_some(){return true;}
  unwrap(){return {trait_ref:{path:{span:span(20)}}};}
}
class Fn {
  is_some(){return true;}
  unwrap(){return this;}
  output=new Output();
  inputs=[hir(12),hir(13)];
}
class Output {
  span(){return span(10);}
  is_suggestable_infer_ty(){return this;}
  is_some(){return inferred;}
  unwrap(){if(!inferred)throw Error();return hir(11);}
}
class Signature {
  instantiate_identity(){return this;}
  skip_norm_wip(){return this;}
  output(){return new Ty("out");}
  inputs(){return this;}
  iter(){return new Inputs();}
}
class Inputs {
  n=0;
  next():IteratorResult<Ty>{
    stopped++;
    return {done:false,value:new Ty("input"+this.n++)};
  }
}
export const lines:string[]=[];
export function track(where:Span,value:Node){
  if(!(value instanceof Ty))throw Error("unexpected type");
  lines.push(where.lo+"="+value.text);
}
