import {DisallowedPassByRef,DISALLOWED_PASS_BY_REF} from "../output/rustc_lint/src/disallowed_pass_by_ref";
import {GenericArg,hir,Res,QPath,TyKind,LintPassByValue,type PathSegment,type LateContext,type DisallowedPassByRefDiag} from "../output/rustc_lint/src/disallowed_pass_by_ref.imports";
class Id{
  marked=true;
  get_attrs(){return this.marked?[{tag:0 as const,v0:LintPassByValue}]:[];}
  did(){return this;}
  to_def_id(){return this;}
}
class Name{
  constructor(readonly text:string){}
  to_string(){return this.text;}
}
class Snippet{
  constructor(readonly text:unknown){}
  unwrap_or_else(f:()=>string){return typeof this.text==="string"?this.text:f();}
}
class TypeContext{
  sess=this;
  impl=false;
  adt=new Id();
  source_map(){return this;}
  span_to_snippet(span:unknown){return new Snippet(span);}
  trait_impl_of_assoc(did:Id){return this.impl?did:null;}
  item_ident(_:Id){return new Name("範例");}
  type_of(_:Id){return this;}
  instantiate_identity(){return this;}
  skip_norm_wip(){return this;}
  kind(){return {tag:"Adt" as const,adt:this.adt,args:"🦀"};}
  def_path_str_with_args(did:Id,args:unknown){if(did!==this.adt)throw Error("adt");return "Self<"+args+">";}
}
class Cx implements LateContext<"_">{
  tcx=new TypeContext();
  emit_span_lint(lint:typeof DISALLOWED_PASS_BY_REF,span:unknown,diag:DisallowedPassByRefDiag){
    console.log(lint===DISALLOWED_PASS_BY_REF,span===diag.suggestion,diag.ty);
  }
}
const id=new Id(),hir_id={owner:id},cx=new Cx();
const fun=new DisallowedPassByRef();
console.log(fun.name(),fun.get_lints().length,DISALLOWED_PASS_BY_REF.name,
  DISALLOWED_PASS_BY_REF.report_in_external_macro,DISALLOWED_PASS_BY_REF.is_externally_loaded);
class Segment implements PathSegment<"_">{
  constructor(readonly args:PathSegment<"_">["args"]){}
}
class Args {
  args:NonNullable<PathSegment<"_">["args"]>["args"]=[
  {tag:GenericArg.Lifetime,lt:new Name("'a")},
  {tag:GenericArg.Type,ty:{span:"甲🦀"}},
  {tag:GenericArg.Const,c:{span:undefined}},
  {tag:GenericArg.Infer,node:0}
]
}
const segment=new Segment(new Args());
class Resolution<T extends Res.Def|Res.SelfTyAlias,D,A>{
  is_trait_impl=false;
  constructor(readonly tag:T,readonly def_id:D,readonly alias_to:A){}
}
type Def=Resolution<Res.Def,Id,null>;
type Alias=Resolution<Res.SelfTyAlias,null,Id>;
class Path{
  tag=TyKind.Path as const;
  constructor(readonly qpath:{tag:QPath.Resolved;path:{res:Def|Alias;segments:PathSegment<"_">[]}}){}
}
class Ref{
  tag=TyKind.Ref as const;

  constructor(readonly mutability:number, readonly inner_ty:{hir_id:typeof hir_id;span:number;kind:Path}){}
}
const def=new Resolution(Res.Def,id,null),alias=new Resolution(Res.SelfTyAlias,null,id);
class ResolvedPath{constructor(readonly res:Def|Alias,readonly segments:Segment[]){}}
function reference(res:typeof def|typeof alias,segments:typeof segment[],mutability=hir.Mutability.Not){
  const qpath={tag:QPath.Resolved as const,path:new ResolvedPath(res,segments)};
  const inner_ty={hir_id,span:2,kind:new Path(qpath)};
  return new Ty(new Ref(mutability,inner_ty));
}
class Ty {hir_id=hir_id;span=1;constructor(readonly kind:Ref){}}
const item=reference(def,[new Segment(null),segment]);
fun.check_ty(cx,item);
fun.check_ty(cx,reference(def,[new Segment(null)]));
fun.check_ty(cx,reference(alias,[]));
alias.is_trait_impl=true;
fun.check_ty(cx,reference(alias,[]));
alias.is_trait_impl=false;
cx.tcx.adt.marked=false;
fun.check_ty(cx,reference(alias,[]));
cx.tcx.impl=true;
fun.check_ty(cx,item);
cx.tcx.impl=false;
id.marked=false;
fun.check_ty(cx,item);
id.marked=true;
fun.check_ty(cx,reference(def,[segment],hir.Mutability.Mut));
