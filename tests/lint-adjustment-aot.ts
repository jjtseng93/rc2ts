import {ImplicitAutorefs} from "../output/rustc_lint/src/autorefs";
import {Adjust,AutoBorrow,BorrowKind,DerefAdjustKind,ExprKind,LintNoImplicitAutorefs,UnOp,
  type Expr,type Adjustment,type LateContext,type ImplicitUnsafeAutorefsDiag} from "../output/rustc_lint/src/autorefs.imports";
import {Mutability,MutabilityImpl} from "../output/rustc_ast_ir/src/lib.partial";
class Span {
  constructor(readonly id:number){}
  shrink_to_lo(){return this;}
  shrink_to_hi(){return this;}
  source_callsite(){return this;}
}
class MutabilityRef {
  constructor(readonly mode:Mutability){}
  ref_prefix_str(){return MutabilityImpl.ref_prefix_str(this.mode);}
}
class BorrowMutability {
  constructor(readonly mutable:boolean){}
  into(){return new MutabilityRef(this.mutable?Mutability.Mut:Mutability.Not);}
}
class Kind<K extends ExprKind,R>{
  borrow=BorrowKind.Raw;
  op=UnOp.Deref;
  node=null;
  base:R;
  receiver:R;
  constructor(readonly tag:K,readonly inner:R){this.base=inner;this.receiver=inner;}
}
class Expression<K extends ExprKind,R>{
  readonly kind:Kind<K,R>;
  constructor(readonly hir_id:number,readonly span:Span,tag:K,child:R){this.kind=new Kind(tag,child);}
}
const span=new Span(0),other=new Span(1);
const ptr=new Expression(1,other,ExprKind.Path,null);
const deref=new Expression(2,span,ExprKind.Unary,ptr);
const field=new Expression(3,span,ExprKind.Field,deref);
const index=new Expression(4,span,ExprKind.Index,field);
const method=new Expression(5,span,ExprKind.MethodCall,index);
const raw=new Expression(6,span,ExprKind.AddrOf,new Expression(7,span,ExprKind.Unary,index));
class Id {
  marked=true;
  reads=0;
  get_attrs(){this.reads++;return this.marked?[{tag:0 as const,v0:LintNoImplicitAutorefs}]:[];}
}
class AdjustmentKind<K extends Adjust,D,B>{
  constructor(readonly tag:K,readonly deref:D,readonly borrow:B){}
}
class Deref<K extends DerefAdjustKind,O>{
  constructor(readonly tag:K,readonly overloaded:O){}
}
const builtin:Adjustment<"_">={kind:new AdjustmentKind(Adjust.Deref,new Deref(DerefAdjustKind.Builtin,null),null)};
const overloaded:Adjustment<"_">={kind:new AdjustmentKind(Adjust.Deref,new Deref(DerefAdjustKind.Overloaded,{mutbl:new MutabilityRef(Mutability.Not),span}),null)};
const borrow:Adjustment<"_">={kind:new AdjustmentKind(Adjust.Borrow,null,{tag:AutoBorrow.Ref as const,mutbl:new BorrowMutability(true)})};
class Cx implements LateContext<"_">{
  tcx=this;
  id=new Id();
  raw=true;
  list=[builtin,borrow];
  typeck_results(){return this;}
  adjustments(){return this;}
  get(_:unknown){return this.list;}
  expr_ty(t:Expr<"_">){if(t!==ptr)throw Error("wrong pointer");return this;}
  expr_ty_adjusted(){return this;}
  is_raw_ptr(){return this.raw;}
  type_dependent_def_id(_:unknown){return this.id;}
  item_name(_:Id){return "更新🦀";}
  def_span(_:Id){return span;}
  emit_span_lint(lint:{name:string},site:unknown,d:ImplicitUnsafeAutorefsDiag){
    console.log(lint.name,site===span,d.raw_ptr_span===other,d.origin.tag,d.method?.method_name??"-",JSON.stringify(d.suggestion.mutbl+d.suggestion.deref));
  }
}
const cx=new Cx(),pass=new ImplicitAutorefs();
pass.check_expr(cx,method);
cx.id.marked=false;
pass.check_expr(cx,method);
pass.check_expr(cx,raw);
cx.list=[overloaded];
pass.check_expr(cx,index);
pass.check_expr(cx,field);
cx.list=[builtin];
pass.check_expr(cx,field);
cx.list=[borrow,builtin];
pass.check_expr(cx,method);
cx.list=[borrow];
cx.raw=false;
pass.check_expr(cx,method);
console.log(cx.id.reads);
