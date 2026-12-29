import {MatchKind} from "../output/rustc_ast/src/ast.expr";
import {FixupContext as Fix} from "../output/rustc_ast_pretty/src/pprust/state/fixup";
import {ExprKind as K,ExprPrecedence as P,type Expr,YieldKind as Y} from "../output/rustc_ast_pretty/src/pprust/state/fixup.api";
import {Delimiter} from "../output/rustc_ast/src/token.partial";
function precedence(this:{level:P}){return this.level}
interface Input extends Expr{level:P}
const out:Input={kind:{tag:K.Struct,xs:[]},level:P.Unambiguous,precedence};
for(const x of [
 out,
 {kind:{tag:K.If,xs:[]},level:P.Unambiguous,precedence},
 {kind:{tag:K.MacCall,xs:[],mac_call:{args:{delim:Delimiter.Brace}}},level:P.Unambiguous,precedence},
 {kind:{tag:K.Yield,xs:[],yield_kind:Y.Prefix},level:P.Unambiguous,precedence},
 {kind:{tag:K.Range,xs:[],start:null},level:P.Range,precedence},
 {kind:{tag:K.Binary,xs:[out,out]},level:P.Product,precedence},
 {kind:{tag:K.Match,xs:[out],mode:MatchKind.Postfix},level:P.Unambiguous,precedence},
 {kind:{tag:K.MethodCall,xs:[out]},level:P.Unambiguous,precedence},
 {kind:{tag:K.Field,xs:[out]},level:P.Unambiguous,precedence},
 {kind:{tag:K.Break,xs:[]},level:P.Jump,precedence}
] satisfies Input[]){
 const a=Fix.new_stmt(),b=Fix.new_match_arm(),c=Fix.new_cond();
 console.log(x.kind.tag,Fix.would_cause_statement_boundary(Fix.leftmost_subexpression(a),x),Fix.would_cause_statement_boundary(Fix.leftmost_subexpression(b),x),
  Fix.needs_par_as_let_scrutinee(c,x),Fix.precedence(a,x),Fix.precedence(Fix.leftmost_subexpression_with_operator(a,true),x),Fix.precedence(Fix.leftmost_subexpression_with_operator(b,false),x),
  Fix.would_cause_statement_boundary(Fix.rightmost_subexpression(Fix.leftmost_subexpression_with_dot(a)),x));
}
