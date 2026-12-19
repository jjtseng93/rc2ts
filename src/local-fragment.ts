import {item,top} from "./fragment";
import {select} from "./projection";
import {groupEnd} from "./rust";

// For this non-recovering parser, type errors and absent semicolons stop
// parsing. Do not retry a failed type annotation as an initializer.
export function localMethods(impl:string[],source:string[],expression:(t:string[])=>string){
  const out:string[]=[];
  function method(name:string,signature:string,body:string[],code:string[]){
    source.push(item(impl,"fn",name).head.join(" ")+" { "+body.join(" ")+" }");
    out.push("    "+name+signature+" {","        let self = this;",...code.map(s=>"        "+s),"    }");
  }
  const b=item(impl,"fn","parse_local").body;
  const head=select(b,"let lo=super_.unwrap_or(self.prev_token.span);",
    "let (pat,colon) = self.parse_pat_before_ty(None,RecoverComma::Yes,PatternLocation::LetBinding)?;",
    "let (err,ty,colon_sp) = if colon {", "let colon_sp=self.prev_token.span; match self.parse_ty() { Ok(ty)=>(None,Some(ty),Some(colon_sp)),",
    "} } else { (None,None,None) };","let init = match (self.parse_initializer(err.is_some()),err) { (Ok(init),None) => { init }",
    "};","let kind=match init {None=>LocalKind::Decl,Some(init)=>{","LocalKind::Init(init)","} };");
  const last=b.slice(top(b,"hi")-1);
  const result=top(last,"Ok");
  if(result>=last.length || last.slice(0,result).join("")!=="lethi=ifself.token==token::Semi{self.token.span}else{self.prev_token.span};")
    throw SyntaxError("local span");
  const local=last.slice(result);
  const ast=local.indexOf("ast");
  if(ast<0 || local[ast+2]!=="Local")throw SyntaxError("local fields");
  local.splice(ast,2);
  method("parse_local","(super_: Option<Span>, attrs: AttrVec): PResult<Box<Local>>",[...head,...last],
    ["let lo = super_ ?? self.prev_token.span;",
     "let { pat, colon } = self.parse_pat_before_ty(null, RecoverComma.Yes, PatternLocation.LetBinding);",
     "let ty = null, colon_sp = null;",
     "if (colon) {","    colon_sp = self.prev_token.span;","    ty = self.parse_ty();","}",
     "let init = self.parse_initializer(false);",
     "let kind = init === null ? LocalKind.Decl : LocalKind.Init(init);",
     "let hi = self.token.kind === token.Semi ? self.token.span : self.prev_token.span;",
     "return "+expression(local)+";"]);
  const i=item(impl,"fn","parse_initializer").body;
  const start=top(i,"{"),end=groupEnd(i,start);
  const init=select(i.slice(0,end),"let eq_consumed =","self.eat(exp!(Eq))");
  const tail=select(i.slice(end),"; Ok(if eq_consumed || eq_optional { Some(self.parse_expr_in_let()?) } else { None })");
  method("parse_initializer","(eq_optional: boolean): PResult<Option<Box<Expr>>>",[...init,...tail],
    ["let eq_consumed = "+expression(init.slice(3))+";",
     "return Ok(eq_consumed || eq_optional ? self.parse_expr_in_let() : null);"]);
  return out;
}
