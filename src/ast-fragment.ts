import {itemVariants} from "./ast-variants";
import {select} from "./projection";
import {resolve} from "node:path";
import {item,matchArms,parts,top} from "./fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd,rustTokens} from "./rust";
import {unitEnum} from "./unit-enum";
import {astOperators} from "./operator-fragment";
import {symbols} from "./token-type-fragment";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的 AST 語法 "+t.slice(0,30).join(" "));
}

function field(t:Tokens) {
  // This attribute describes traversal by the visitor derive, not the field type.
  if(t[0]==="#" && ["#[visitable(extra=BoundKind::Bound)]","#[visitable(extra=LifetimeCtxt::Bound)]"].includes(t.slice(0,groupEnd(t,1)).join(""))) t=t.slice(groupEnd(t,1));
  const [vis,name,colon,...ty]=t;
  check(vis==="pub" && colon===":" && ty.every(v=>/^(?:\w+|[(),<>])$/.test(v)),t);
  return name+": "+ty.join("").replace(/\((\w+),(\w+)\)/g,"[$1, $2]");
}

function expr(t:Tokens):string {
  const raw=t.join("");
  if(raw==="None") return "null";
  const matched=/^!matches!\(self,\w+\{(\w+):(\w+)::(\w+),\.\.\}\)$/.exec(raw);
  if(matched) return "self."+matched[1]+" !== "+matched[2]+"."+matched[3];
  const span=/^([\w.]+)\.to\((.+)\)$/.exec(raw);
  if(span) return "Span.to("+span[1]+", "+expr(t.slice(top(t,"(")+1,-1))+")";
  const first=/^([\w.]+)\.first\(\)\.is_some_and\(\|(\w+)\|(\w+)\.([\w.]+)==(\w+)::(\w+)\)$/.exec(raw);
  if(first && first[2]===first[3]) return first[1]+"[0]?."+first[4]+" === "+first[5]+"."+first[6];
  if(t[0]==="thin_vec" && t[1]==="!" && t[2]==="[" && groupEnd(t,2)===t.length)
    return "thin_vec("+expr(t.slice(3,-1))+")";
  check(t.every(v=>/^(?:\w+|::|[.(),\[\]]|==|&&|\|\|)$/.test(v)),t);
  return raw.replaceAll("::",".").replaceAll(",",", ").replaceAll(".len()",".length")
    .replaceAll("=="," === ").replaceAll(".is_none()"," === null").replaceAll("&&"," && ")
    .replace(/\.then\(\|\|(.+)\)$/," ? $1 : null");
}

function kindMatch(body:Tokens) {
  const start=top(body,"{"),end=groupEnd(body,start),assign=body[0]!=="match";
  check(body.slice(0,start).join("")===(assign?"self.kind=matchself.kind":"match&self.kind"),body);
  check(body.slice(end).join("")===(assign?";self":""),body);
  const lines:string[]=[];
  for(const {pattern,value} of matchArms(body.slice(start+1,end-1))) {
    const raw=value.join("");
    if(pattern.length===1) {
      if(assign) check(pattern[0]===raw,pattern);
      else lines.push("return "+expr(value)+";");
      continue;
    }
    const match=/^StmtKind::(\w+)\((?:mut)?(\w+)\)$/.exec(pattern.join(""));
    check(match,pattern);
    const [,tag,binding]=match;
    const condition='self.kind.tag === "'+tag+'"';
    if(!assign) {
      const test=/^matches!\((\w+)\.(\w+),(\w+)::(\w+)\)$/.exec(raw);
      if(test) check(test[1]===binding,value);
      const result=test?"self.kind.data."+test[2]+" === "+test[3]+"."+test[4]:expr(value);
      lines.push("if ("+condition+") return "+result+";");
    } else {
      const block=value[0]==="{";
      const partsOfArm=block?parts(value.slice(1,-1),";"):[value];
      const call=partsOfArm.pop()!;
      check(call[0]==="StmtKind" && call.slice(3).join("")==="("+binding+")",value);
      const target=call[2];
      const replace=target!==tag;
      const prefix=(lines.length?"else ":"")+"if ("+condition+") ";
      if(!block) lines.push(prefix+"self.kind = StmtKind."+target+"(self.kind."+(tag==="Expr"?"expr":"data")+");");
      else {
        lines.push(prefix+"{","    let "+binding+" = self.kind.data;");
        for(const s of partsOfArm) {
          const at=top(s,"=");
          check(at<s.length,s);
          lines.push("    "+expr(s.slice(0,at))+" = "+expr(s.slice(at+1))+";");
        }
        if(replace) lines.push("    self.kind = StmtKind."+target+"("+binding+");");
        lines.push("}");
      }
    }
  }
  if(assign) lines.push("return self;");
  return lines;
}

function dataEnum(name:string,body:Tokens) {
  // A raw string with zero hashes must remain distinct from a cooked one.
  if(name==="StrStyle"){
    check(body.join("")==="Cooked,Raw(u8),",body);
    return ["export type StrStyle = Option<u8>;","export const StrStyle = { Cooked: null, Raw: (n: u8) => n };",""];
  }
  // A single selected tuple variant needs no runtime discriminant.
  const variants=parts(body),[p]=variants;
  if(variants.length===1 && p[1]==="(" && groupEnd(p,1)===p.length && parts(p.slice(2,-1)).length===2){
    const ty=p.slice(2,-1).join("").replace(",",", ");
    return ["export type "+name+" = Pair<"+ty+">;",
      "export const "+name+" = { "+p[0]+": pair<"+ty+">() };",""];
  }
  if(name==="AttrKind"){
    check(body.join("")==="Normal(Box<NormalAttr>),DocComment(CommentKind,Symbol),",body);
    return ["class Normal {",
      "    readonly second = null;",
      "    constructor(readonly first: Box<NormalAttr>) {}",
      "}",
      "export type AttrKind = Pair<CommentKind, Symbol> | Normal;",
      "export const AttrKind = { Normal: (first: Box<NormalAttr>) => new Normal(first), DocComment: pair<CommentKind, Symbol>() };",""];
  }
  const fields=variants.map(p=>{
    const tag=JSON.stringify(p[0]);
    if(p.length===1){
      const make=name==="TyKind"?"tyUnit":name==="LocalKind"?"decl":name==="PatKind"?"wild":"unit";
      return "    "+p[0]+": "+make+"("+tag+"),";
    }
    check(p[1]==="(" && groupEnd(p,1)===p.length,p);
    const args=parts(p.slice(2,-1));
    if(name==="LitKind")return "    "+p[0]+": scalar<"+args.map(a=>a.join("")).join(", ")+">()("+tag+"),";
    if(args.length===3) return "    "+p[0]+": "+(name==="PatKind"?"binding":p[0]==="Assign"?"assign":"triple")+"<"+args.map(a=>a.join("")).join(", ")+">()("+tag+"),";
    if(args.length===2) return "    "+p[0]+": "+(p[0]==="Call"?"call":p[0]==="Unary"?"unary":name==="TyKind"?"tyPath":"dual")+"<"+args.map(a=>a.join("")).join(", ")+">()("+tag+"),";
    check(args.length===1,p);
    const make=name==="ExprKind" && p[0]==="Closure"?"closure":name==="ExprKind" && p[0]==="Err"?"operand":name==="LocalKind"?"init":name==="StmtKind" && p[0]==="Let"?"local":name==="ExprKind" && p[0]==="Paren"?"inner":name==="ExprKind" && p[0]==="Tup"?"tuple":name==="ExprKind" && p[0]==="FormatArgs"?"fmt":name==="ExprKind" && p[0]==="Lit"?"lit":name==="StmtKind" && ["Expr","Semi"].includes(p[0])?"expr":name==="ExprKind" && p[0]==="MacCall"?"mac":name==="ItemKind"?"entry":p.slice(2,-1).join("")==="Span" && name!=="FnRetTy"?"marked":name==="FnRetTy"?"ret":name==="TyKind"?p[0]==="Paren"?"parent":"arg":"variant";
    return "    "+p[0]+": "+make+"<"+p.slice(2,-1).join("").replace(/^token::Lit$/,"Lit")+">()("+tag+"),";
  });
  return ["export const "+name+" = {",...fields,"};","export type "+name+" = Variant<typeof "+name+">;",""];
}

function method(name:string,fields:string[],m:ReturnType<typeof item>) {
  const {head,body}=m;
  const end=groupEnd(head,3),params=head.slice(4,end-1),receiver=["&self","mutself"].includes(params.join(""));
  check(head[0]==="pub" && head[1]==="fn" && head[end]==="->",head);
  const result=head.slice(end+1).join("");
  const lines=["    public "+(receiver?"":"static ")+head[2]+"("+
    (receiver?"":params.join("").replaceAll(":",": "))+"): "+(result==="Self"?name:result)+" {"];
  if(receiver) lines.push("        let self = this;");
  if(body.includes("match")) lines.push(...kindMatch(body).map(l=>"        "+l));
  else if((body[0]===name || body[0]==="Self") && body[1]==="{") {
    check(groupEnd(body,1)===body.length,body);
    const init=new Map(parts(body.slice(2,-1)).map(f=>[f[0],expr(f.length===1?f:f.slice(2))]));
    check(init.size===fields.length && fields.every(k=>init.has(k)),body);
    for(const [key,value] of init) if(value.startsWith("thin_vec(")) {
      lines.push("        let "+key+" = "+value+";");
      init.set(key,key);
    }
    lines.push("        return new "+name+"("+fields.map(k=>init.get(k)).join(", ")+");");
  } else {
    const value=expr(body);
    const span=/([\w.]+\.dspan)\.entire\(\)/.exec(value);
    if(span) lines.push('        if (!('+span[1]+' instanceof DelimSpan)) throw Error("span");');
    lines.push("        return "+value+";");
  }
  return [...lines,"    }"].join("\n");
}

export async function astFragment(input?:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,"rustc_ast/src/ast.rs"),target=resolve(output,"rustc_ast/src/ast.partial.ts");
  const index=moduleIndex(root,output);
  function path(name:string) {
    const def=index.resolvePath(file,[name]);
    check(def?.file,[name]);
    return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
  }
  const sym=index.resolvePath(file,["Ident"]);
  check(sym?.file,["Ident"]);
  const rootName=symbols(rustTokens(await Bun.file(sym.file).text())).get("kw.PathRoot");
  check(rootName,["PathRoot"]);
  const t=rustTokens(input??await Bun.file(file).text());
  const source=[select(t,
    "pub use rustc_ast_ir::{FloatTy,IntTy,Movability,Mutability,", "UintTy};",
    "use rustc_data_structures::packed::Pu128;","pub use rustc_span::AttrId;",
    "use rustc_span::{ByteSymbol,","ErrorGuaranteed,Ident,","Span,Spanned,Symbol,kw,","};use thin_vec::{ThinVec,thin_vec};",
    "pub use crate::format::*;", "use crate::token::{","CommentKind,Delimiter};",
    "use crate::tokenstream::{DelimSpan,LazyTokenStream,TokenStream", "};",
    "use crate::util::parser::{ExprPrecedence,Fixity};",
    "pub use crate::node_id::{", "DUMMY_NODE_ID,NodeId};").join(" ")];
  const out=[
    'import { FloatTyImpl, IntTyImpl, Movability, Mutability, UintTyImpl, Pu128, AttrId, ByteSymbol, ErrorGuaranteed, Ident, Span, Spanned, Symbol, ThinVec, Vec, thin_vec, FormatArgs,',
    '    unit, variant, operand, closure, arg, ret, marked, Variant, entry, inner, triple, assign, tuple, tyPath, tyUnit, parent, local, decl, init, wild, binding, cases, arms,',
    '    GenericParamKind, GenericBounds, WherePredicateKind, dual, call, unary, mac, lit, fmt, expr, Pair, pair, scalar,',
    '    Box, Option, bool, usize, u8, GenericArgs, RestrictionKind, LazyTokenStream, DUMMY_NODE_ID, NodeId } from "'+modulePath(target,resolve(import.meta.dir,"ast"))+'";',
    'import { CommentKind, Delimiter, Lit } from "'+path("Delimiter")+'";',
    'import { DelimSpan, TokenStream } from "'+path("TokenStream")+'";',
    'import { ExprPrecedence, Fixity } from "./util/parser.partial";',
    'const kw = { PathRoot: '+rootName+' };',"",
  ];
  const start=top(t,"AttrVec");
  check(t[start-1]==="type" && t[start-2]==="pub",t.slice(start-2,start+5));
  const alias=t.slice(start,top(t,";",start)+1).join("");
  source.push("pub type "+alias);
  out.push("export type "+alias,"");
  function record(name:string,methods:string[]=[],runtime=false) {
    const def=item(t,"struct",name),fields=parts(def.body).map(field);
    source.push(def.tokens.join(" "));
    if(name==="Closure" || name==="Expr" || name==="Pat" || name==="Ty") {
      out.push("export class "+name+" {","    constructor("+fields.map(f=>"public "+f).join(", ")+") {}","}","");
      return;
    }
    if(!methods.length) {
      out.push("export interface "+def.head.slice(2).join("")+" {",...fields.map(f=>"    "+f+","),"}","");
      if(runtime)out.push("export class "+name+" {","    constructor(fields: "+name+") { Object.assign(this, fields); }","}","");
      return;
    }
    const impl=item(t,"impl",name);
    source.push(impl.head.join(" ")+" {");
    out.push("export class "+name+" {","    constructor("+fields.map(f=>"public "+f).join(", ")+") {}");
    for(const fn of methods) {
      const m=item(impl.body,"fn",fn);
      source.push(m.tokens.join(" "));
      out.push(method(name,fields.map(f=>f.split(":")[0]),m));
    }
    source.push("}");
    out.push("}","");
  }
  record("Path",["from_ident","is_global","is_single_argless_ident","as_single_argless_ident"]);
  record("PathSegment",["from_ident","path_root"]);
  record("MacCallStmt");
  record("MacroDef");
  record("EiiDecl");
  const style=item(t,"enum","MacStmtStyle");
  source.push(style.tokens.join(" "));
  out.push(unitEnum("MacStmtStyle",parts(style.body).map(p=>{
    check(p.length===1,p);
    return {name:p[0],docs:[]};
  })),"");
  record("MacCall",["span"]);
  record("DelimArgs",["need_semicolon"]);
  for(const name of ["StrStyle","StmtKind","BlockCheckMode","UnsafeSource","UnOp","CoroutineKind","FnRetTy","Const","Safety"]) {
    const def=item(t,"enum",name);
    source.push(def.tokens.join(" "));
    if(name==="UnsafeSource" || name==="UnOp" || name==="CoroutineKind") out.push(unitEnum(name,parts(def.body).map(p=>{
      check(p.length===1,p);
      return {name:p[0],docs:[]};
    })),"");
    else out.push(...dataEnum(name,def.body));
  }
  astOperators(t,source,out);
  const binding=item(t,"impl","BindingMode");
  source.push(binding.head.join(" ")+" {");
  out.push("export type BindingMode = Mutability;","export const BindingMode = {");
  for(const key of ["NONE","MUT"]){
    const i=top(binding.body,key);
    const value=binding.body.slice(i-2,top(binding.body,";",i)+1);
    check(value.join("")==="pubconst"+key+":Self=Self(ByRef::No,Mutability::"+value.at(-3)+");",value);
    source.push(value.join(" "));
    out.push("    "+key+": Mutability."+value.at(-3)+",");
  }
  source.push("}");
  out.push("};","");
  // The prefix of each primitive type name retains its signedness. Intern
  // the suffix spelling once in the enum constructors.
  for(const name of ["LitIntType","LitFloatType"]){
    const def=item(t,"enum",name);
    source.push(def.tokens.join(" "));
    out.push("export type "+name+" = Option<Symbol>;","export const "+name+" = {");
    for(const v of parts(def.body)){
      if(v.join("")==="Unsuffixed")out.push("    Unsuffixed: null,");
      else {
        check(v.length===4 && ["IntTy","UintTy","FloatTy"].includes(v[2]),v);
        out.push("    "+v[0]+": "+v[2]+"Impl.name_str,");
      }
    }
    out.push("};","");
  }
  for(const [name,tags] of [["PatKind",["Ident","Wild"]],["LocalKind",["Decl","Init"]],["AttrKind",["Normal","DocComment"]],["AttrArgs",["Empty","Delimited"]],["LitKind",["Str","ByteStr","Int","Float","Bool"]],["ExprKind",["Array","Call","MethodCall","Closure","Binary","Assign","AssignOp","Unary","Tup","Lit","Block","Path","MacCall","Paren","FormatArgs","Err"]],["TyKind",["Never","Tup","Paren","Infer","FnPtr","UnsafeBinder","Path"]],["ItemKind",Object.keys(itemVariants)]] as const) {
    const def=item(t,"enum",name);
    const selected=new Set<string>(tags);
    const kinds=parts(def.body).filter(p=>selected.delete(p[0])).flatMap(p=>[...p,","]);
    check(!selected.size,[...selected]);
    source.push(def.head.join(" ")+" { "+kinds.join(" ")+" }");
    out.push(...dataEnum(name,kinds));
  }
  // Use an object for the unit case alongside the two payload variants. Both
  // cases carry spans and, for explicit ABIs, the complete literal.
  const ext=item(t,"enum","Extern"),abi=item(item(t,"impl","Extern").body,"fn","from_abi");
  check(ext.body.join("")==="None,Implicit(Span),Explicit(StrLit,Span),",ext.body);
  check(abi.tokens.join("")==="pubfnfrom_abi(abi:Option<StrLit>,span:Span)->Extern{matchabi{Some(name)=>Extern::Explicit(name,span),None=>Extern::Implicit(span),}}",abi.tokens);
  source.push(ext.tokens.join(" "),"impl Extern {",abi.tokens.join(" "),"}");
  out.push('class ExplicitAbi { readonly tag = "Explicit"; constructor(readonly first: StrLit, readonly second: Span) {} }',
    "const abiKinds = {",
    '    None: { tag: "None" as const },',
    '    Implicit: marked<Span>()("Implicit"),',
    '    Explicit: (first: StrLit, second: Span) => new ExplicitAbi(first, second),',
    "};",
    "export type Extern = Variant<typeof abiKinds>;",
    "export const Extern = { ...abiKinds,",
    "    from_abi(abi: Option<StrLit>, span: Span): Extern {",
    "        return abi !== null ? Extern.Explicit(abi, span) : Extern.Implicit(span);",
    "    }",
    "};",
    "");
  record("AttrItem");
  record("NormalAttr");
  const make=item(item(t,"impl","NormalAttr").body,"fn","from_ident");
  check(make.tokens.join("")==="pubfnfrom_ident(ident:Ident)->Self{Self{item:AttrItem{unsafety:Safety::Default,path:Path::from_ident(ident),args:AttrArgs::Empty,span:ident.span,},tokens:None,}}",make.tokens);
  source.push("impl NormalAttr {",make.tokens.join(" "),"}");
  out.push("export const NormalAttr = {",
    "    from_ident(ident: Ident): NormalAttr {",
    "        return { item: { unsafety: Safety.Default, path: Path.from_ident(ident),",
    "            args: AttrArgs.Empty, span: ident.span }, tokens: null };",
    "    }",
    "};","");
  // Only fieldless variants are reachable in unqualified free functions.
  for(const name of ["AttrStyle","VisibilityKind","Defaultness"]) {
    const def=item(t,"enum",name);
    const variants=parts(def.body).filter(p=>p.length===1);
    check(variants.length>0,def.body);
    source.push(def.head.join(" ")+" { "+variants.map(p=>p[0]+",").join(" ")+" }");
    out.push(unitEnum(name,variants.map(p=>({name:p[0],docs:[]}))),"");
  }
  // The parser owns these values. Expanders preserve each complete record,
  // and only mutate the coroutine marker on the enclosing closure.
  for(const name of ["CaptureBy","ClosureBinder","TestBinderConstraint"]){
    const def=item(t,"enum",name);
    source.push(def.tokens.join(" "));
    const forms=parts(def.body).map(v=>{
      const tag="tag: "+JSON.stringify(v[0]);
      if(v.length===1)return "{ "+tag+" }";
      check(v[1]==="{"&&groupEnd(v,1)===v.length,v);
      const fields=parts(v.slice(2,-1)).map(f=>{
        if(f[0]==="#"&&f.slice(0,groupEnd(f,1)).join("")==="#[visitable(extra=LifetimeCtxt::Bound)]")f=f.slice(groupEnd(f,1));
        return field(["pub",...f]);
      });
      return "{ "+[tag,...fields].join("; ")+" }";
    });
    out.push("export type "+name+" =","    "+forms.join("\n    | ")+";","");
  }
  for(const name of ["Closure","Lifetime","TestBinderConstraints","TestBinderBody","TestBinderRegionEquality",
                     "TestBinderForall","TestBinderExists","TestBinderBoundTypeConstraint"])record(name);
  const term=item(t,"enum","TestBinderItem");
  source.push(term.tokens.join(" "));
  out.push(...dataEnum("TestBinderItem",term.body));
  record("CoroutineMarker",["new"]);
  record("Stmt",["has_trailing_semicolon","add_trailing_semicolon"]);
  for(const name of ["MetaItemLit","StrLit","Label","ExprField","QSelf","MethodCall","ParenthesizedArgs","Attribute","FieldDef","FieldDefExtras","MutRestriction","AnonConst","GenericParam","Expr","Local","Pat","Ty","Visibility","WherePredicate","WhereClause","Generics","FnContract","EiiImpl","Block","Param","FnDecl","FnPtrTy","UnsafeBinderTy","TyAlias","ConstItem","TraitAlias","FnHeader","FnSig","Fn","Item","ModSpans"]) record(name);
  // Preserve a runtime type across the asynchronous parse phase.
  record("Crate",[],true);
  const ts=out.join("\n");
  const report=checkSimilarity("rustc_ast/src/ast.rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}

if(import.meta.main) {
  const {target,ts,report}=await astFragment();
  console.log(report);
  await Bun.write(target,ts);
}
