import {NoopMethodCall} from "../output/rustc_lint/src/noop_method_call";
import {Adjust, DefKind, DerefAdjustKind, ExprKind, TyKind, sym, type Adjustment, type Diagnostic, type Expr,
  type LateContext, Unnormalized} from "../output/rustc_lint/src/noop_method_call.imports";
import {TypeVisitor, type GenericArgs, type TyCtxt} from "../output/rustc_middle/src/ty/instance.resolve.inputs";
import {Unit} from "../output/rustc_ast_ir/src/visit.unit";
import {ty} from "../output/rustc_type_ir/src/visit.inputs";
import {Err,Ok} from "../src/compat";

class Span {
  constructor(readonly lo:number,readonly end:number,readonly expanded=false){}
  hi(){return this.end;}
  with_lo(n:number){return new Span(n,this.end);}
  shrink_to_lo(){return new Span(this.lo,this.lo);}
  from_expansion(){return this.expanded;}
}
class Adt {
  constructor(public local:boolean){}
  did(){return this;}
  is_local(){return this.local;}
}
class Ty {
  constructor(readonly name:string,readonly def:Adt){}
  peel_refs(){return this;}
  kind(){return {tag:TyKind.Adt as const,def:this.def,args:[]};}
}
type Visitor=TypeVisitor<TyCtxt<void>>;
class Leaf {
  visits=0;
  visit_with(v:Visitor){v.visit_ty(this);}
  super_visit_with(_v:Visitor){this.visits++;}
}
class Args {
  leaf=new Leaf();
  visit_with(v:Visitor){
    for(let i=0;i<20;i++)this.leaf.visit_with(v);
    v.visit_const(this.leaf);
  }
}
class Context {
  declare Ty:Leaf;
  declare Clauses:Leaf;
  declare ErrorGuaranteed:{};
  inner=new Ty("🦀",new Adt(true));
  outer=new Ty("&&🦀",new Adt(false));
  sess={opts:{unstable_opts:{enforce_type_length_limit:true}}};
  args=new Args();
  name:string=sym.noop_method_clone;
  same=true;
  limit=21n;
  queries=0;
  length=0n;
  fail=false;
  adjustments:Adjustment[]=[];
  def_kind(){return {tag:DefKind.AssocFn as const};}
  type_length_limit(){return this;}
  value_within_limit(n:bigint){this.length=n;return n<=this.limit;}
  as_query_input(pair:[{},GenericArgs<void>]){return pair[1];}
  erase_and_anonymize_regions(input:unknown){return input;}
  resolve_instance_raw(input:unknown){
    if(input!==this.args)throw Error("query input");
    this.queries++;
    return this.fail?Err("error"):Ok(this);
  }
  def_id(){return 2;}
  trait_of_assoc(){return 1;}
  get_diagnostic_name(id:{}){return id===1?sym.Clone:this.name;}
  normalize_erasing_regions(_env:unknown,value:Unnormalized<TyCtxt<void>,GenericArgs<void>>){return value.value;}
  def_span(){return new Span(777,999);}
  typeck_results(){return this;}
  type_dependent_def():[DefKind,number]{return [DefKind.AssocFn,0];}
  node_args(){return this.args;}
  expr_ty(expr:Expr<void>){return expr.hir_id===0?this.inner:this.outer;}
  expr_ty_adjusted(){return this.same?this.inner:this.outer;}
  expr_adjustments(){return this.adjustments;}
  typing_env(){return this;}
  get tcx(){return this;}
  emit_span_lint(lint:{name:string},span:Span,diag:Diagnostic){
    if(diag.tag==="NoopMethodCallDiag"){
      console.log(lint.name,span.lo,diag.method,diag.trait_,diag.suggest_derive?.hi()??"-");
    }else console.log(lint.name,diag.tag,diag.ty===this.outer);
  }
}
const c=new Context(),cx:LateContext<void>=c,pass=new NoopMethodCall<void>();
class Kind<K extends ExprKind,R>{
  readonly node=null;
  readonly args=[];
  constructor(readonly tag:K,readonly receiver:R,readonly call_span:Span,readonly call:{ident:string}){}
}
const receiver:Expr<void>={hir_id:0,span:new Span(1,5),kind:new Kind(ExprKind.Path,null,new Span(1,5),{ident:"x"})};
const expr:Expr<void>={hir_id:1,span:new Span(1,13),kind:new Kind(ExprKind.MethodCall,receiver,new Span(5,13),{ident:"克隆🦀"})};
pass.check_expr(cx,receiver);
pass.check_expr(cx,expr);
console.log(c.length.toString(),c.queries,c.args.leaf.visits);
c.limit=20n;
pass.check_expr(cx,expr);
console.log(c.length.toString(),c.queries,c.args.leaf.visits);
c.sess.opts.unstable_opts.enforce_type_length_limit=false;
c.inner.def.local=false;
pass.check_expr(cx,expr);
c.same=false;
pass.check_expr(cx,expr);
c.name=sym.noop_method_deref;
pass.check_expr(cx,expr);
c.name=sym.noop_method_borrow;
pass.check_expr(cx,expr);
c.name=sym.noop_method_clone;
c.adjustments=[{kind:{tag:Adjust.Deref,deref:{tag:DerefAdjustKind.Overloaded,node:1}}}];
pass.check_expr(cx,expr);
c.adjustments=[];
c.fail=true;
pass.check_expr(cx,expr);
console.log(c.queries,c.args.leaf.visits);
class Regions extends TypeVisitor<TyCtxt<void>>{
  count=0;
  visit_error(){this.count++;}
}
const v=new Regions();
v.visit_region({kind(){return {tag:ty.ReError,guar:true} as const;}});
v.visit_binder(c.args.leaf);
v.visit_predicate(c.args.leaf);
v.visit_clauses(c.args.leaf);
console.log(v.count,c.args.leaf.visits,Unit.branch(undefined),Unnormalized.new(2).value,Unnormalized.dummy(3).value);
