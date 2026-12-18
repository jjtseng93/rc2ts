import type {Expr,Ty} from "../output/rustc_ast/src/ast.partial";
// One closure body for the common FnMut site in parse_seq_to_before_tokens.
type TypeParser={parse_ty():Ty};
type ExprParser={parse_expr():Expr};
export function parseElement(kind:"Param"):(p:TypeParser)=>never;
export function parseElement(kind:"Ty"):(p:TypeParser)=>Ty;
export function parseElement(kind:"Expr"):(p:ExprParser)=>Expr;
export function parseElement(kind:"Ty"|"Param"|"Expr") {
  return (p:TypeParser & ExprParser)=>{
    if(kind==="Expr")return p.parse_expr();
    if(kind==="Ty")return p.parse_ty();
    throw SyntaxError("unsupported declaration syntax");
  };
}
