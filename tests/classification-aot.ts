import {expr_trailing_brace,leading_labeled_expr,expr_requires_semi_to_be_stmt} from "../output/rustc_ast/src/util/classify"
import {ast,Delimiter,MatchKind} from "../output/rustc_ast/src/util/classify.cases"
const E=ast.Expression,T=ast.Type
const lit=E.Lit()
const b=E.Block({ident:"🦀"})
const mac={args:{delim:Delimiter.Brace}}
const leaf=T.MacCall(mac)
function path(ret:ast.Ty){return new ast.Path([new ast.Segment({tag:1,output:{tag:1,ret}})])}
const ret=T.Path(path(leaf))
const typ=T.TraitObject([{tag:0,trait_ref:{path:path(ret)}}])
const args=[lit,b,E.Range(b,null),E.Range(null,b),E.Assign(b,lit),E.Match(b,MatchKind.Postfix),E.MacCall(mac),E.Move(b),E.Cast(b,typ),E.Yield({expr(){return b}}),E.MethodCall({receiver:b}),E.Closure({body:b})]
for(const v of args){
 const brace=expr_trailing_brace(v)
 console.log(leading_labeled_expr(v),expr_requires_semi_to_be_stmt(v),brace===null?"none":"Expr" in brace?"expr":"macro")
}
