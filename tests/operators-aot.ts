import {AssocOp,ExprPrecedence,Fixity,Cast,Assign,Binary,AssignOp,Range,contains_exterior_struct_lit,needs_par_as_let_scrutinee} from "../output/rustc_ast/src/util/parser";
import {Token,TokenKind as K, IdentKind} from "../output/rustc_ast/src/token.partial";
import {ExprKind,MatchKind,RangeLimits,BinOpKind,AssignOpKind,type Expr} from "../output/rustc_ast/src/ast.expr";
import {TokenPair} from "../src/token-compat";
const sp={lo:0,hi:1};
const a=Token.new(K.DotDot,sp),b=Token.new(K.DotDotDot,sp),c=Token.new(K.LArrow,sp);
const d=Token.new(new TokenPair(K.Ident,"as",IdentKind.Normal),sp);
const e=Token.new(K.Eq,sp),f=Token.new(K.ShrEq,sp);
const g=Token.new(K.Plus,sp),h=Token.new(K.Semi,sp);
for(const t of [a,b,c,d,e,f,g,h]){
 const o=AssocOp.from_token(t);
 if(o)console.log(o.discriminant,o.op,o.is_comparison(),o.is_assign_like(),o.precedence(),o.fixity());
 else console.log("none");
}
const unit:Expr={kind:{tag:ExprKind.Struct,xs:[]}};
const leaf:Expr={kind:{tag:ExprKind.Lit,xs:[]}};
const pair:Expr={kind:{tag:ExprKind.Binary,xs:[leaf,unit]}};
const unary:Expr={kind:{tag:ExprKind.Unary,xs:[pair]}};
const call:Expr={kind:{tag:ExprKind.MethodCall,xs:[unary]}};
const prefix:Expr={kind:{tag:ExprKind.Match,xs:[call],mode:MatchKind.Prefix}};
const postfix:Expr={kind:{tag:ExprKind.Match,xs:[call],mode:MatchKind.Postfix}};
console.log(contains_exterior_struct_lit(prefix),contains_exterior_struct_lit(postfix));
console.log(needs_par_as_let_scrutinee(ExprPrecedence.LAnd),needs_par_as_let_scrutinee(ExprPrecedence.Compare));
console.log(Cast.fixity()===Fixity.Left,Assign.is_assign_like(),Binary(BinOpKind.Add).is(0),AssignOp(AssignOpKind.AddAssign).is(1),Range(RangeLimits.Closed).op);
