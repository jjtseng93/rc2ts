// Associated operators and the AST views consumed by expression parsing.
// Ordered value constructors retain the discriminant of each enum variant.
import {posix} from "node:path";
import {bind,inside,read} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {item,matchArms,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {astOperators} from "./operator-fragment";
import type {RecordIndex,RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {renderKeywords} from "./symbol-fragment";
import {renderToken} from "./token-fragment";

function tags(t:Row,name:string){
  const values=parts(item(t,"enum",name).body).map(v=>read(v,"@value").value[0]);
  distinct(values);
  return values;
}
function edges(ast:RecordScope,name:string){
  // Each tuple contains just the Expr children observed by the visitor,
  // in argument order. The index argument of Index is deliberately absent.
  const t=ast.source().tokens;
  signature(ast,"pub struct Expr{pub id:NodeId,pub kind:ExprKind,pub span:Span,");
  signature(ast,"pub struct MethodCall{pub seg:PathSegment,pub receiver:Box<Expr>,");
  const variants=parts(item(t,"enum","ExprKind").body);
  for(const pat of ["Struct(Box<StructExpr>)","Assign(Box<Expr>,Box<Expr>,Span)","AssignOp(AssignOp,Box<Expr>,Box<Expr>)",
    "Binary(BinOp,Box<Expr>,Box<Expr>)","Await(Box<Expr>,Span)","Unary(UnOp,Box<Expr>)","Cast(Box<Expr>,Box<Ty>)",
    "Type(Box<Expr>,Box<Ty>)","Field(Box<Expr>,Ident)","Index(Box<Expr>,Box<Expr>,Span)","Match(Box<Expr>,ThinVec<Arm>,MatchKind)",
    "MethodCall(Box<MethodCall>)"]){
    need(variants.some(v=>bind(v,pat)),"missing AST payload "+pat);
  }
  return variantTags(ast,"ExprKind")+`
import type {MatchKind} from "./${name}";
type Pair=ExprKind.Assign | ExprKind.AssignOp | ExprKind.Binary;
type Unary=ExprKind.Await | ExprKind.Unary | ExprKind.Cast | ExprKind.Type | ExprKind.Field | ExprKind.Index;
export interface Expr {
    readonly kind:
        | {readonly tag:Pair; readonly xs:readonly [Expr,Expr]}
        | {readonly tag:Unary; readonly xs:readonly [Expr]}
        | {readonly tag:ExprKind.Match; readonly xs:readonly [Expr]; readonly mode:MatchKind}
        | {readonly tag:ExprKind.MethodCall; readonly xs:readonly [Expr]}
        | {readonly tag:Exclude<ExprKind,Pair | Unary | ExprKind.Match | ExprKind.MethodCall>; readonly xs:readonly []}
}
`;
}

function projections(ctx:RecordIndex,ast:RecordScope){
  const t=ast.source().tokens;
  const path=ctx.relative(ast,"expr"),parser=posix.relative(posix.dirname(ast.file),ctx.scope.file.replace(/\.rs$/,""));
  const from=parser.startsWith(".")?parser:"./"+parser;
  const source=["use crate::util::parser::{ExprPrecedence,Fixity};"];
  signature(ast,source[0]);
  const out=['import {ExprPrecedence,Fixity} from "'+from+'";','import {enumEntries} from "@rc2ts/compat";'];
  astOperators(t,source,out,true);
  for(const name of ["RangeLimits","MatchKind"]){
    tags(t,name);
    source.push(item(t,"enum",name).tokens.join(" "));
    out.push(variantTags(ast,name));
  }
  ctx.provide(ast,"edges",edges(ast,posix.basename(path)));
  out.push('export {ExprKind,type Expr} from "./'+posix.basename(ctx.relative(ast,"edges"))+'";',"");
  const ts=out.join("\n");
  checkSimilarity(ast.id+"::operator bindings",source.join("\n"),ts);
  ctx.provide(ast,"expr",ts);
  return path;
}

function operators(method:Row,ctx:RecordIndex,scope:RecordScope,ast:RecordScope,token:RecordScope){
  const {tokenArg,arms}=read(method,"pub fn from_token(@tokenArg:&Token)->Option<AssocOp>{use AssocOp::*;match @tokenArg.kind @@arms}");
  const t=typeName(tokenArg[0]),matches=matchArms(inside(arms));
  distinct([t,"operators","kw","token","Some","None","Binary","AssignOp","Assign","Cast","Range","ast","BinOpKind","AssignOpKind"]);
  read(matches.pop()!.tokens,"_=>None,");
  const keyword=read(matches.pop()!.tokens,"_ if @tokenArg.is_keyword(kw::@name)=>Some(Cast),",{tokenArg});
  const kw=typeName(keyword.name[0]);
  const symbols=definition(scope,"rustc_span::symbol::Symbol","struct","rustc_span::symbol");
  signature(symbols,kw+':"as",');
  need(kw==="As","unsupported keyword");
  const inputs=new Set<string>(),lines:Row=[];
  const unitTokens=new Set(parts(item(token.source().tokens,"enum","TokenKind").body).filter(v=>v.length===1).map(v=>v[0]));
  const types=new Map([["Binary","BinOpKind"],["AssignOp","AssignOpKind"],["Range","RangeLimits"]]);
  for(const {pattern,value} of matches){
    let operation="Assign";
    if(!bind(value,"Some(Assign)")){
      const a=read(value,"Some(@ctor(@enumName::@variant))"),type=types.get(a.ctor[0]);
      need(type===a.enumName[0]&&tags(ast.source().tokens,type).includes(a.variant[0]),"invalid operator");
      operation=a.ctor[0]+"("+(type==="RangeLimits"?"ast.":"")+type+"."+a.variant[0]+")";
    }
    for(const p of parts(pattern,"|")){
      const name=typeName(read(p,"token::@name").name[0]);
      const variant=scope.variant(["token","TokenKind",name]);
      need(variant?.owner===token&&unitTokens.has(name)&&variant.variant===name&&!inputs.has(name),"unexpected token "+name);
      inputs.add(name);
      lines.push("            [token."+name+", Some("+operation+")],");
    }
  }
  const keywords=renderKeywords(symbols.source().tokens);
  need(keywords.includes('    '+kw+': "as",'),"invalid cast keyword");
  ctx.provide(symbols,"kw",keywords);
  const runtime=ctx.runtimePath?.(token,"token-compat")??"@rc2ts/token-compat";
  const data=renderToken(token.source().tokens,token.file,path=>{
    const found=token.find(path);
    return found&&{name:found.name,file:found.owner.file,inline:[found.owner.id]};
  },runtime);
  ctx.provide(token,"partial",data.ts);
  return {kw:ctx.relative(symbols,"kw"),lines:[
    "    static from_token("+t+": Token): Option<AssocOp> {",
    "        operators ??= new Map([",...lines,
    "        ]);",
    "        return operators.get("+t+".kind) ?? ("+t+".is_keyword(kw."+kw+") ? Some(Cast) : None);",
    "    }"
  ]};
}

export function operatorModule(tokens:Row,ctx:RecordIndex){
  const {items,imports,header,footer}=sections(tokens);
  if(!bind(imports,"use rustc_span::kw;use crate::ast::{self,AssignOpKind,BinOpKind,RangeLimits};use crate::token::{self,Token};"))return;
  need(items.length===7,"operator module items");
  const [op,fixity,impl,prec,cutoff,needs,contains]=items;
  const s=ctx.scope,ast=definition(s,"BinOpKind","enum","rustc_ast::ast"),token=definition(s,"Token","struct","rustc_ast::token");
  definition(s,"AssignOpKind","enum",ast.id);
  definition(s,"RangeLimits","enum",ast.id);
  definition(s,"ast::Expr","struct",ast.id);
  definition(s,"token::TokenKind","enum",token.id);
  signature(token,"pub use TokenKind::*;");
  signature(token,"pub fn is_keyword(&self,kw:Symbol)->bool{self.non_raw_ident().is_some_and(|id|id.name==kw)}");
  const path=projections(ctx,ast);
  const variants=parts(inside(read(op.body,"#[derive(Copy,Clone,PartialEq,Debug)]pub enum AssocOp @@body").body));
  const names=variants.map(v=>typeName(v[0]));
  const cases=new Map([["Binary","BinOpKind"],["AssignOp","AssignOpKind"],["Assign",""],["Cast",""],["Range","RangeLimits"]]);
  distinct(names);
  need(names.length===cases.size,"operator count");
  const types=variants.map(v=>{
    const type=cases.get(v[0]);
    need(type!==undefined,"unknown operator");
    read(v,v[0]+(type?"("+type+")":""));
    return type==="RangeLimits"?"ast.RangeLimits":type||"null";
  });
  const constructors=names.map((n,i)=>n+" = AssocOp."+(cases.get(n)?"at":"of")+"("+i+")").join(", ");
  const is=(name:string)=>"this.is("+names.indexOf(name)+")";
  read(fixity.body,"#[derive(PartialEq,Debug)]pub enum Fixity{Left,Right,None,}");
  const group=read(impl.body,"impl AssocOp @@body");
  const methods=sections(inside(group.body));
  need(!methods.imports.length&&methods.items.length===5,"operator methods");
  const [lookup,order,assoc,compare,assign]=methods.items;
  const {kw,lines}=operators(lookup.body,ctx,s,ast,token);
  read(order.body,`pub fn precedence(&self)->ExprPrecedence{
    use AssocOp::*;match *self{
      Cast=>ExprPrecedence::Cast,Binary(@b)=>@b.precedence(),Range(_)=>ExprPrecedence::Range,
      Assign|AssignOp(_)=>ExprPrecedence::Assign,
    }
  }`);
  read(assoc.body,`pub fn fixity(&self)->Fixity{
    use AssocOp::*;match *self{
      Assign|AssignOp(_)=>Fixity::Right,Binary(@b)=>@b.fixity(),Cast=>Fixity::Left,Range(_)=>Fixity::None,
    }
  }`);
  read(compare.body,`pub fn is_comparison(&self)->bool{
    use AssocOp::*;match *self{Binary(@b)=>@b.is_comparison(),Assign|AssignOp(_)|Cast|Range(_)=>false,}
  }`);
  read(assign.body,`pub fn is_assign_like(&self)->bool{
    use AssocOp::*;match *self{Assign|AssignOp(_)=>true,Cast|Binary(_)|Range(_)=>false,}
  }`);
  const levels=tags(prec.body,"ExprPrecedence");
  read(prec.body,"#[derive(Clone,Copy,PartialEq,PartialOrd)]pub enum ExprPrecedence @@body");
  need(["Cast","Range","Assign"].every(name=>levels.includes(name)),"operator precedence levels");
  const threshold=read(cutoff.body,"pub fn prec_let_scrutinee_needs_par()->ExprPrecedence{ExprPrecedence::@level}").level[0];
  need(levels.includes(threshold),"precedence threshold");
  const name=typeName(read(needs.body,"pub fn needs_par_as_let_scrutinee(@x:ExprPrecedence)->bool{@x<=prec_let_scrutinee_needs_par()}").x[0]);
  distinct([name,"prec_let_scrutinee_needs_par"]);
  const visitor=exterior(contains.body);
  const out=[...header,'import { kw } from "'+kw+'";',
    'import { BinOpKind, AssignOpKind } from "'+path+'";','import * as ast from "'+path+'";',
    'import { TokenKind as token, Token } from "'+ctx.relative(token,"partial")+'";',
    'import { Payload, Some, None, Option, bool } from "@rc2ts/compat";',""];
  const notes=(v:typeof op)=>out.push(...v.docs,...v.comments);
  notes(fixity);out.push("export enum Fixity { Left, Right, None }","");
  notes(op);notes(impl);
  out.push("export class AssocOp extends Payload<["+types.join(", ")+"]> {",...lines,
    "    precedence(): ExprPrecedence {",
    "        if (this.eq(Cast)) return ExprPrecedence.Cast;",
    "        if ("+is("Binary")+") return ast.bin_precedence(this.op);",
    "        if ("+is("Range")+") return ExprPrecedence.Range;",
    "        return ExprPrecedence.Assign;",
    "    }",
    "    fixity(): Fixity {",
    "        if (this.is_assign_like()) return Fixity.Right;",
    "        if ("+is("Binary")+") return ast.bin_fixity(this.op);",
    "        if (this.eq(Cast)) return Fixity.Left;",
    "        return Fixity.None;",
    "    }",
    "    is_comparison(): bool {",
    "        return "+is("Binary")+" ? ast.bin_is_comparison(this.op) : false;",
    "    }",
    "    is_assign_like(): bool {",
    "        return this.eq(Assign) || "+is("AssignOp"),
    "    }",
    "}",
    "export const "+constructors+";",
    'let operators: Map<Token["kind"], Option<AssocOp>>;',"");
  notes(prec);out.push("export enum ExprPrecedence {","    "+levels.join(",\n    ")+",","}","");
  notes(cutoff);out.push("export function prec_let_scrutinee_needs_par(): ExprPrecedence {",
    "    return ExprPrecedence."+threshold,"}","");
  notes(needs);out.push("export function needs_par_as_let_scrutinee("+name+": ExprPrecedence): bool {",
    "    return "+name+" <= prec_let_scrutinee_needs_par()","}","");
  notes(contains);out.push(...visitor,...footer,"");
  return out.join("\n");
}

function exterior(row:Row){
  const h=read(row,`pub fn contains_exterior_struct_lit(@value:&ast::Expr)->bool{
    match &@value.kind{
      ast::ExprKind::Struct(..)=>true,
      ast::ExprKind::Assign(@lhs,@rhs,_)|ast::ExprKind::AssignOp(_,@lhs,@rhs)|ast::ExprKind::Binary(_,@lhs,@rhs)=>{
        contains_exterior_struct_lit(@lhs)||contains_exterior_struct_lit(@rhs)
      }
      ast::ExprKind::Await(@x,_)|ast::ExprKind::Unary(_,@x)|ast::ExprKind::Cast(@x,_)|ast::ExprKind::Type(@x,_)|
      ast::ExprKind::Field(@x,_)|ast::ExprKind::Index(@x,_,_)|ast::ExprKind::Match(@x,_,ast::MatchKind::Postfix)=>{
        contains_exterior_struct_lit(@x)
      }
      ast::ExprKind::MethodCall(ast::MethodCall{receiver,..})=>{contains_exterior_struct_lit(receiver)}
      _=>false,
    }
  }`);
  const [arg,left,right,x]=[h.value,h.lhs,h.rhs,h.x].map(v=>typeName(v[0]));
  distinct([arg,left,right,x,"ast","kind","contains_exterior_struct_lit","receiver"]);
  return ["export function contains_exterior_struct_lit("+arg+": ast.Expr): bool {",
    "    let kind = "+arg+".kind;",
    "    switch (kind.tag) {",
    "        case ast.ExprKind.Struct: return true",
    "        case ast.ExprKind.Assign:",
    "        case ast.ExprKind.AssignOp:",
    "        case ast.ExprKind.Binary: {",
    "            let ["+left+", "+right+"] = kind.xs;",
    "            return contains_exterior_struct_lit("+left+") || contains_exterior_struct_lit("+right+")",
    "        }",
    "        case ast.ExprKind.Await:",
    "        case ast.ExprKind.Unary:",
    "        case ast.ExprKind.Cast:",
    "        case ast.ExprKind.Type:",
    "        case ast.ExprKind.Field:",
    "        case ast.ExprKind.Index:",
    "        case ast.ExprKind.Match: {",
    '            if ("mode" in kind && kind.mode !== ast.MatchKind.Postfix) return false;',
    "            let ["+x+"] = kind.xs;",
    "            return contains_exterior_struct_lit("+x+")",
    "        }",
    "        case ast.ExprKind.MethodCall: {",
    "            let [receiver] = kind.xs;",
    "            return contains_exterior_struct_lit(receiver)",
    "        }",
    "        default: return false",
    "    }","}"];
}
