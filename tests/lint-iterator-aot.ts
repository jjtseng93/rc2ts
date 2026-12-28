import {ShadowedIntoIter} from "../output/rustc_lint/src/shadowed_into_iter";
import {ExprTag,NodeTag,SourceTag,LangItem,ty,type LateContext,type ShadowedIntoIterDiag} from "../output/rustc_lint/src/shadowed_into_iter.imports";
class Span {
  visible=true;
  constructor(readonly lo:number,readonly hi:number){}
  shrink_to_lo(){return new Span(this.lo,this.lo);}
  shrink_to_hi(){return new Span(this.hi,this.hi);}
  to(end:Span){return new Span(this.lo,end.hi);}
  find_ancestor_in_same_ctxt(_:Span){return this.visible?this:null;}
}
class TypeKind<K extends ty,P> {
  constructor(readonly tag:K,readonly pointee_ty:P,readonly node:T){}
}
class T {
  constructor(readonly tag:ty.Array|ty.Slice|ty.Ref|ty.Adt|ty.Bool,readonly target:T|null=null){}
  is_array(){return this.tag===ty.Array;}
  is_slice(){return this.tag===ty.Slice;}
  boxed_ty(){return this.tag===ty.Adt?this.target:null;}
  kind(){
    if(this.tag!==ty.Ref)return new TypeKind(this.tag,null,this);
    if(!this.target)throw Error("missing pointee");
    return new TypeKind(ty.Ref,this.target,this);
  }
}
class Expr<K>{
  hir_id=0;
  constructor(readonly span:Span,readonly kind:K){}
}
const span=new Span(2,30),point=new Span(10,20);
class Kind<K extends ExprTag,R,P,A>{
  call={ident:{span:point}};
  source=SourceTag.ForLoopDesugar;
  arms=[0];
  args:Expr<Kind<ExprTag.MethodCall,typeof receiver,null,null>>[]=[];
  constructor(readonly tag:K,readonly receiver:R,readonly path:P,readonly arg:A,readonly qpath:string){}
}
const receiver=new Expr(new Span(2,8),new Kind(ExprTag.Path,null,null,null,"items"));
const method=new Expr(span,new Kind(ExprTag.MethodCall,receiver,null,null,""));
const path=new Expr(span,new Kind(ExprTag.Path,null,null,null,"into_iter"));
const arg=new Expr(span,new Kind(ExprTag.Call,null,path,null,""));
arg.kind.args.push(method);
const parent=new Expr(span,new Kind(ExprTag.Match,null,null,arg,""));
const array=new T(ty.Array),ref=new T(ty.Ref,array),box=new T(ty.Adt,new T(ty.Slice)),boxed=new T(ty.Ref,box);
class Cx implements LateContext<"_"> {
  tcx=this;
  desugar=false;
  method=true;
  ty=array;
  adjustments=[{target:ref}];
  typeck_results(){return this;}
  type_dependent_def_id(){return 0;}
  is_lang_item(id:unknown,item:LangItem){return this.method&&id===0&&item===LangItem.IntoIterIntoIter;}
  expr_ty(){return this.ty;}
  expr_adjustments(){return this.adjustments;}
  hir_parent_iter(){return this;}
  nth(i:number){return i===1&&this.desugar?[1,{tag:NodeTag.Expr,expr:parent}] as const:null;}
  qpath_is_lang_item(qpath:unknown,item:LangItem){return qpath==="into_iter"&&item===LangItem.IntoIterIntoIter;}
  emit_span_lint(lint:{name:string},s:unknown,d:ShadowedIntoIterDiag){
    console.log(lint.name,s===point,d.suggestion===s,d.target,d.edition,d.sub?.tag??-1);
  }
}
const cx=new Cx(),pass=new ShadowedIntoIter();
pass.check_expr(cx,method);
cx.ty=box;
cx.adjustments=[{target:boxed}];
pass.check_expr(cx,method);
cx.desugar=true;
pass.check_expr(cx,method);
arg.kind.args.length=0;
pass.check_expr(cx,method);
cx.ty=new T(ty.Bool);
cx.adjustments=[{target:array},{target:ref}];
pass.check_expr(cx,method);
cx.ty=ref;
pass.check_expr(cx,method);
cx.ty=array;
cx.adjustments=[{target:ref}];
receiver.span.visible=false;
pass.check_expr(cx,method);
cx.method=false;
pass.check_expr(cx,method);
