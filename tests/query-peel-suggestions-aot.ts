import {ImplicitProvenanceCasts} from "../output/rustc_lint/src/implicit_provenance_casts";
import {ExprPrecedence} from "../output/rustc_ast/src/util/parser.ExprPrecedence";
import type {ImplicitProvenanceCastsPtr2Int,ImplicitProvenanceCastsInt2Ptr} from "../output/rustc_lint/src/@implicit_provenance_casts";
import type {Lint} from "../output/rustc_lint_defs/src/lib.Lint.pass";
import {NoStd} from "../output/rustc_lint/src/utils.imports";
class Span{
 constructor(readonly lo:number,readonly hi:number,readonly usable=true){}
 shrink_to_lo(){if(!this.usable)throw Error("unexpected read");return new Span(this.lo,this.lo)}
 shrink_to_hi(){return new Span(this.hi,this.hi)}
 to(s:Span){return new Span(this.lo,s.hi)}
 can_be_used_for_suggestions(){return this.usable}
}
class Ty{
 constructor(readonly name:string){}
 is_raw_ptr(){return this.name==="ptr"}
 is_integral(){return this.name==="i32"||this.name==="usize"}
 is_usize(){return this.name==="usize"}
}
class Expr{
 kind:{Cast:{expr:Expr;ty:{span:Span}}|null}={Cast:null};
 constructor(readonly hir_id:number,readonly span:Span,readonly ty:Ty,readonly prec:number){}
}
class Ctx{
 tcx=this;
 hir_krate_attrs(){return [{tag:0 as const,v0:NoStd}]}
 typeck_results(){return this}
 expr_ty(e:Expr){return e.ty}
 precedence(e:Expr){if(!e.span.usable)throw Error("evaluated unusable span");return e.prec}
 emit_node_span_lint(l:Lint,id:unknown,s:Span,d:ImplicitProvenanceCastsPtr2Int|ImplicitProvenanceCastsInt2Ptr){
   console.log(d.krate,id,l.feature_gate,d.sugg===null?"none":"tag" in d.sugg?d.sugg.tag:"reverse")
 }
}
const pass=new ImplicitProvenanceCasts(),cx=new Ctx();
function demo(from:string,to:string,prec:number,usable:boolean){
 const base=new Expr(1,new Span(9,13,usable),new Ty(from),prec);
 const cast=new Expr(2,new Span(9,24,usable),new Ty(to),ExprPrecedence.Cast);
 cast.kind.Cast={expr:base,ty:{span:new Span(17,24)}};
 pass.check_expr(cx,cast);
}
demo("ptr","i32",ExprPrecedence.Sum,true);
demo("ptr","i32",ExprPrecedence.Unambiguous,true);
demo("ptr","usize",ExprPrecedence.Sum,true);
demo("ptr","usize",ExprPrecedence.Unambiguous,true);
demo("ptr","usize",ExprPrecedence.Unambiguous,false);
demo("usize","ptr",ExprPrecedence.Cast,true);
demo("usize","ptr",ExprPrecedence.Cast,false);
demo("ptr","ptr",ExprPrecedence.Sum,true);
