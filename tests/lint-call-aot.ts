import {InteriorMutableConsts,CONST_ITEM_INTERIOR_MUTATIONS} from "../output/rustc_lint/src/interior_mutable_consts";
import {ExprKind,ItemKind,NodeTag,Adjust,DefKind,ResTag,LintShouldNotBeCalledOnConstItems,
  type LateContext,type Expr,type ConstItemInteriorMutationsDiag,type Span} from "../output/rustc_lint/src/interior_mutable_consts.imports";
class Id {
  marked=true;
  reads=0;
  get_attrs(){this.reads++;return this.marked?[{tag:0 as const,v0:LintShouldNotBeCalledOnConstItems}]:[];}
}
class Range implements Span {
  allowed=true;
  empty=false;
  constructor(public id:number){}
  can_be_used_for_suggestions(){return this.allowed;}
  find_ancestor_inside(_:Span){return this;}
  is_empty(){return this.empty;}
  between(end:Span){return end;}
}
class Kind<K extends ExprKind,P,R> {
  constructor(readonly tag:K,readonly path:P,readonly receiver:R,readonly qpath:string|null,readonly args:Expr<"_">[]){}
}
class Expression<K> {
  constructor(readonly kind:K,readonly span:Range,readonly hir_id:number){}
}
const span=new Range(1),other=new Range(2),vis=new Range(3);
const receiver=new Expression(new Kind(ExprKind.Path,null,null,"路徑",[]),other,0);
const method=new Expression(new Kind(ExprKind.MethodCall,null,receiver,null,[]),span,1);
const call=new Expression(new Kind(ExprKind.Call,receiver,null,null,[new Expression(new Kind(ExprKind.AddrOf,null,receiver,null,[]),other,2)]),span,3);
class Context implements LateContext<"_"> {
  tcx=this;
  did=new Id();
  id=new Id();
  available=true;
  local=true;
  kind=DefKind.Const;
  adjustments:{kind:{tag:Adjust}}[]=[];
  typeck_results(){return this;}
  type_dependent_def_id(_:unknown){return this.available?this.did:null;}
  qpath_res(_:unknown,_id:unknown){
    return {tag:ResTag.Def as const,kind:this.kind,id:this.id,opt_def_id:()=>this.did};
  }
  expr_adjustments(_:Expr<"_">){return this.adjustments;}
  opt_item_ident(id:Id){return {span:id===this.id?other:span};}
  node_type_opt(_:unknown){return 0;}
  hir_get_if_local(_:Id){
    return this.local?{tag:NodeTag.Item as const,item:{kind:{tag:ItemKind.Const as const,ident:{span}},vis_span:vis,span}}:null;
  }
  emit_span_lint(lint:typeof CONST_ITEM_INTERIOR_MUTATIONS,site:Span,d:ConstItemInteriorMutationsDiag){
    let note=d.sugg_static;
    console.log(lint===CONST_ITEM_INTERIOR_MUTATIONS,site===span,d.receiver_span===other,d.const_ty,
      note===null?"none":note.tag===0?"static"+note.before+"🦀":"help");
  }
}
const cx=new Context(),visitor=new InteriorMutableConsts();
visitor.check_expr(cx,method);
vis.empty=true;
cx.kind=DefKind.AssocConst;
visitor.check_expr(cx,call);
span.allowed=false;
visitor.check_expr(cx,call);
cx.local=false;
visitor.check_expr(cx,method);
cx.kind=DefKind.Fn;
visitor.check_expr(cx,method);
cx.kind=DefKind.Const;
cx.adjustments.push({kind:{tag:Adjust.Deref}});
visitor.check_expr(cx,call);
cx.adjustments.length=0;
cx.did.marked=false;
visitor.check_expr(cx,method);
cx.available=false;
visitor.check_expr(cx,method);
visitor.check_expr(cx,new Expression(new Kind(ExprKind.Call,receiver,null,null,[]),span,4));
visitor.check_expr(cx,new Expression(new Kind(ExprKind.Call,receiver,null,null,[receiver]),span,5));
console.log(cx.did.reads);
