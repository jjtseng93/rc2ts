// Project the HIR body traversal for visitors returning (). Pattern,
// type, and assembly visitors still borrow their owning HIR traversal.
import {readFileSync} from "node:fs";
import {bind,inside,read,print} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {top} from "./fragment";
import {walkExpression} from "./hir-expression-walk";
import {hirTypeWalk} from "./hir-type-walk";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const nodes=[
  ["body","b","Body","params,value"],
  ["param","param","Param","hir_id,pat,ty_span:_,span:_"],
  ["local","l","LetStmt","super_:_,pat,ty,init,els,hir_id,span:_,source:_"],
  ["block","b","Block","stmts,expr,hir_id,rules:_,span:_,targeted_by_break:_"],
  ["stmt","s","Stmt","kind,hir_id,span:_"],
  ["arm","a","Arm","hir_id,span:_,pat,guard,body"],
  ["expr_field","field","ExprField","hir_id,ident,expr,span:_,is_shorthand:_"],
  ["inline_const","c","ConstBlock","hir_id,def_id:_,body"],
  ["expr","ex","Expr","hir_id,kind,span"],
];
const borrowed=[
  ["item","i","Item","item"],
  ["generic_param","p","GenericParam","generic_param"],
  ["fn_decl","fd","FnDecl","fn_decl"],
  ["pat","p","Pat","pat"],
  ["generics","g","Generics","generics"],
  ["path_segment","path_segment","PathSegment","path_segment"],
];
const lists=[
  ["param","Param"],["stmt","Stmt"],["expr","Expr"],["arm","Arm"],["ident","Ident"],
  ["expr_field","ExprField"],["generic_param","GenericParam"],
];
const options=[["expr","Expr"],["block","Block"],["label","Label"],["ty_unambig","TypeNode"]];
const fieldVisits=new Map([
  ["params","walk_list visit_param *"],["stmts","walk_list visit_stmt *"],["hir_id","try_visit visit_id *"],
  ["pat","try_visit visit_pat *"],["init","visit_opt visit_expr *"],["els","visit_opt visit_block *"],
  ["ty","visit_opt visit_ty_unambig *"],["ident","try_visit visit_ident *"],["guard","visit_opt visit_expr *"],
]);
const ref=(name:string,ty:string)=>(name==="body"?"&":"&'v ")+ty+(ty==="ConstBlock"?"":"<'v>");

function recordWalk(row:Row,[name,,ty,fields]:Row){
  const a=read(row,`pub fn walk_${name}<'v,V:Visitor<'v>>(@visitor:&mut V,@item:${ref(name,ty)}${name==="inline_const"?",":""})->V::Result{
    let ${ty}{${fields}}=@item;@@@rest
  }`);
  const active=fields.split(",").filter(k=>!k.endsWith(":_"));
  const visitor=a.visitor[0],rest=a.rest;
  distinct([visitor,a.item[0],...active,"Result","try_visit","walk_list","visit_opt","StmtKind"]);
  const used=new Set(active),lines:Row=[];
  const destructured=fields.split(",").flatMap((field,i)=>!field.endsWith(":_")?[field]:
    name==="param"||name==="stmt"||name==="block"?[field+"_".repeat(i)]:[]);
  lines.push("let {"+destructured.join(",")+"}="+a.item[0]+";");
  for(let i=0;i<rest.length;){
    if(rest[i]==="match"){
      const p=read(rest.slice(i),`match *kind{
        StmtKind::Let(ref @local)=>@visitor.visit_local(@local),
        StmtKind::Item(@nested)=>@visitor.visit_nested_item(@nested),
        StmtKind::Expr(ref @expression)|StmtKind::Semi(ref @expression)=>{@visitor.visit_expr(@expression)}
      }`,a);
      need(name==="stmt"&&used.delete("kind"),"statement match");
      const statement=(variant:string,key:string,method:string)=>{
        const field=typeName(p[key][0]);
        distinct([field,visitor,"kind"]);
        const pattern="_0:"+field;
        return "    case "+variant+":{let {"+pattern+"}=kind;return "+visitor+".visit_"+method+"("+field+");}";
      };
      lines.push("switch(kind.tag){",statement("StmtKind.Let","local","local"),
        statement("StmtKind.Item","nested","nested_item"),statement("StmtKind.Expr:case StmtKind.Semi","expression","expr"),"}");
      break;
    }
    if(bind(rest.slice(i),"V::Result::output()")){
      lines.push("return Result.output();");
      break;
    }
    const end=top(rest,";",i);
    if(end===rest.length){
      const p=read(rest.slice(i),name==="param"?"@visitor.@method(@field)":"@visitor.@method(*@field)",a);
      const method=p.method[0],field=p.field[0];
      need(used.delete(field)&&(name==="param"&&field==="pat"&&method==="visit_pat"||
        name==="inline_const"&&field==="body"&&method==="visit_nested_body"||
        ["value","expr","body"].includes(field)&&method==="visit_expr"),"final body visit");
      lines.push("return "+visitor+"."+method+"("+field+");");
      break;
    }
    const macro=rest[i];
    const p=read(rest.slice(i,end),macro==="try_visit"?"try_visit!(@visitor.@method(*@field))":"@macro!(@visitor,@method,*@field)",a);
    const method=p.method[0],field=p.field[0];
    const expected=name==="block"&&field==="expr"?"visit_opt visit_expr *":fieldVisits.get(field);
    need(used.delete(field)&&expected===macro+" "+method+" *","body visit "+field);
    lines.push(macro==="try_visit"?"try_visit("+visitor+"."+method+"("+field+"));":
      macro+"."+method+"("+visitor+","+field+");");
    i=end+1;
  }
  need(!used.size,"unvisited HIR body fields");
  return print(a,`export function walk_${name}<v,V extends Visitor<v>>(@visitor:V,@item:${ty}):VResult{
    ${lines.join("\n    ")}
}`);
}
function fnWalk(row:Row){
  const a=read(row,`pub fn walk_fn<'v,V:Visitor<'v>>(
    @visitor:&mut V,@kind:FnKind<'v>,@decl:&'v FnDecl<'v>,@id:BodyId,_:LocalDefId,)->V::Result{
    try_visit!(@visitor.visit_fn_decl(@decl));
    try_visit!(walk_fn_kind(@visitor,@kind));
    @visitor.visit_nested_body(@id)
  }`);
  distinct([a.visitor[0],a.kind[0],a.decl[0],a.id[0],"try_visit","walk_fn_kind"]);
  return print(a,`export function walk_fn<v,V extends Visitor<v>>(@visitor:V,@kind:FnKindData,@decl:FnDecl,@id:BodyId,_:LocalDefId):VResult{
    try_visit(@visitor.visit_fn_decl(@decl));
    try_visit(walk_fn_kind(@visitor,@kind));
    return @visitor.visit_nested_body(@id);
}`);
}
function kindWalk(row:Row){
  const a=read(row,`pub fn walk_fn_kind<'v,V:Visitor<'v>>(@visitor:&mut V,@kind:FnKind<'v>)->V::Result{
    match @kind{
      FnKind::ItemFn(_,generics,..)=>{try_visit!(@visitor.visit_generics(generics));}
      FnKind::Closure|FnKind::Method(..)=>{}
    }
    V::Result::output()
  }`);
  distinct([a.visitor[0],a.kind[0],"generics","try_visit","FnKind","Result"]);
  return print(a,`export function walk_fn_kind<v,V extends Visitor<v>>(@visitor:V,@kind:FnKindData):VResult{
    switch(@kind.tag){
        case FnKind.ItemFn:{
            let {generics}=@kind;
            try_visit(@visitor.visit_generics(generics));
            break;
        }
        case FnKind.Closure:case FnKind.Method:break;
    }
    return Result.output();
}`);
}

function visitorInputs(v:RecordScope,hir:RecordScope){
  signature(hir,"pub struct BodyId{pub hir_id:HirId,}");
  signature(hir,"pub struct Body<'hir>{pub params:&'hir[Param<'hir>],pub value:&'hir Expr<'hir>,}");
  signature(hir,"pub enum StmtKind<'hir>{Let(&'hir LetStmt<'hir>),Item(ItemId),Expr(&'hir Expr<'hir>),Semi(&'hir Expr<'hir>),}");
  signature(hir,"pub hir_id:HirId,pub pat:&'hir Pat<'hir>,pub ty_span:Span,pub span:Span,");
  signature(hir,"pub hir_id:HirId,pub def_id:LocalDefId,pub body:BodyId,");
  signature(hir,"pub hir_id:HirId,pub kind:StmtKind<'hir>,pub span:Span,");
  signature(hir,"pub stmts:&'hir[Stmt<'hir>],pub expr:Option<&'hir Expr<'hir>>,");
  signature(hir,"pub hir_id:HirId,pub span:Span,pub pat:&'hir Pat<'hir>,pub guard:Option<&'hir Expr<'hir>>,pub body:&'hir Expr<'hir>,");
  signature(hir,"pub pat:&'hir Pat<'hir>,pub ty:Option<&'hir Ty<'hir>>,pub init:Option<&'hir Expr<'hir>>,pub els:Option<&'hir Block<'hir>>,");
  signature(hir,"pub hir_id:HirId,pub ident:Ident,pub expr:&'hir Expr<'hir>,");
  signature(v,"pub enum FnKind<'a>{ItemFn(Ident,&'a Generics<'a>,FnHeader),Method(Ident,&'a FnSig<'a>),Closure,}");
  signature(v,"type MaybeTyCtxt:HirTyCtxt<'v>=<Self::NestedFilter as NestedFilter<'v>>::MaybeTyCtxt;");
  signature(v,"fn hir_body(&self,id:BodyId)->&'hir Body<'hir>;");
  signature(v,"fn hir_item(&self,id:ItemId)->&'hir Item<'hir>;");
  signature(v,"type Result:VisitorResult=();");
  signature(v,"type NestedFilter:NestedFilter<'v>=IgnoreNested;");
  signature(v,"impl NestedFilter<'_> for IgnoreNested{type MaybeTyCtxt=!;const INTER:bool=false;const INTRA:bool=false;}");
  signature(v,"fn visit_nested_item(&mut self,id:ItemId)->Self::Result{if Self::NestedFilter::INTER{let item=self.maybe_tcx().hir_item(id);try_visit!(self.visit_item(item));}Self::Result::output()}");
  signature(v,"fn visit_nested_body(&mut self,id:BodyId)->Self::Result{if Self::NestedFilter::INTRA{let body=self.maybe_tcx().hir_body(id);try_visit!(self.visit_body(body));}Self::Result::output()}");
  signature(v,"fn visit_fn(&mut self,fk:FnKind<'v>,fd:&'v FnDecl<'v>,b:BodyId,_:Span,id:LocalDefId,)->Self::Result{walk_fn(self,fk,fd,b,id)}");
  signature(v,"fn visit_lit(&mut self,_hir_id:HirId,_lit:Lit,_is_negated_pat:bool)->Self::Result{Self::Result::output()}");
  signature(v,"fn visit_label(&mut self,label:&'v Label)->Self::Result{walk_label(self,label)}");
  signature(v,"let Label{ident}=label;visitor.visit_ident(*ident)");
  signature(v,"fn visit_inline_asm(&mut self,asm:&'v InlineAsm<'v>,id:HirId)->Self::Result{walk_inline_asm(self,asm,id)}");
  for(const [name,id,ty] of [...nodes,...borrowed]){
    if(nodes.some(([n])=>n===name))definition(v,ty,"struct",hir.id);
    signature(v,`fn visit_${name}(&mut self,${id}:${ref(name,ty)})->Self::Result{walk_${name}(self,${id})}`);
  }
}
// Keep the trait methods in their source order. The default filter
// deliberately skips nested bodies, but the method can be overridden.
function bodyVisitor(v:RecordScope){
  const trait=v.source().items.get("Visitor");
  need(trait,"body visitor trait");
  const body=inside(read(trait.row.slice(trait.start),"trait Visitor<'v>:Sized @@body").body);
  const impl=new Map<string,string>([
    ["visit_nested_item",`visit_nested_item(id:ItemId):SelfResult{
        if(this.NestedFilter.INTER){
            let item=this.maybe_tcx().hir_item(id);
            try_visit(this.visit_item(item));
        }
        return Result.output();
    }`],
    ["visit_nested_body",`visit_nested_body(id:BodyId):SelfResult{
        if(this.NestedFilter.INTRA){
            let body=this.maybe_tcx().hir_body(id);
            try_visit(this.visit_body(body));
        }
        return Result.output();
    }`],
    ["visit_id","visit_id(_hir_id:HirId):SelfResult{return Result.output()}"],
    ["visit_lit","visit_lit(_hir_id:HirId,_lit:Lit,_is_negated_pat:bool):SelfResult{return Result.output()}"],
    ["visit_name","visit_name(_name:Symbol):SelfResult{return Result.output()}"],
    ["visit_ident","visit_ident(ident:Ident):SelfResult{return walk_ident(this,ident)}"],
    ["visit_label","visit_label(label:Label):SelfResult{return walk_label(this,label)}"],
    ["visit_qpath","visit_qpath(qpath:QPath,id:HirId,_span:Span):SelfResult{return walk_qpath(this,qpath,id)}"],
    ["visit_const_arg_unambig","visit_const_arg_unambig(c:ConstArg):SelfResult{return walk_unambig_const_arg(this,c)}"],
    ["visit_ty_unambig","visit_ty_unambig(t:TypeNode):SelfResult{return walk_unambig_ty(this,t)}"],
    ["visit_inline_asm","visit_inline_asm(asm:InlineAsm,id:HirId):SelfResult{return walk_inline_asm(this,asm,id)}"],
    ["visit_fn","visit_fn(fk:FnKindData,fd:FnDecl,b:BodyId,_:Span,id:LocalDefId):SelfResult{return walk_fn(this,fk,fd,b,id)}"],
  ]);
  for(const [name,id,ty] of [...nodes,...borrowed]){
    const method="visit_"+name;
    impl.set(method,method+"("+id+":"+ty+"):SelfResult{return walk_"+name+"(this,"+id+")}");
  }
  const src:Row=[],methods:Row=[];
  for(let i=0;i<body.length;i++){
    if(["(","{","["].includes(body[i])){i=groupEnd(body,i)-1;continue}
    if(body[i]!=="fn")continue;
    const name=body[i+1];
    if(name!=="maybe_tcx"&&!impl.has(name))continue;
    const start=top(body,"{",i),end=groupEnd(body,start);
    const method=body.slice(i,end);
    if(name==="maybe_tcx"){
      const m=read(method,"fn maybe_tcx(&mut self)->Self::MaybeTyCtxt{panic!(@@reason);}");
      const reason=stringToken(m.reason[0]);
      need(reason&&v.prelude("panic"),"missing nested map diagnostic");
      methods.push("maybe_tcx():MaybeTyCtxt{throw Error("+JSON.stringify(reason)+")}");
    }else{
      methods.push(impl.get(name)!);
      impl.delete(name);
    }
    src.push(...method);
    i=end-1;
  }
  need(!impl.size&&methods[0]?.startsWith("maybe_tcx("),"incomplete HIR visitor defaults");
  const original="pub trait Visitor<'v>:Sized{type NestedFilter:NestedFilter<'v>=IgnoreNested;type Result:VisitorResult=();"+src.join(" ")+"}";
  const code=`export abstract class Visitor<v>{
    abstract readonly tcx:{intravisit:Walk<v>};
    readonly NestedFilter:NestedFilter=IgnoreNested;
    ${methods.join("\n    ")}
}`;
  checkSimilarity(v.id+"::Visitor",original,code);
  return {code,original};
}

function namesWalk(name:string,row:Row){
  const ident=name==="ident";
  const a=read(row,"pub fn walk_"+name+"<'v,V:Visitor<'v>>(@visitor:&mut V,@item:"+(ident?"Ident":"&'v Label")+")->V::Result{"+
    (ident?"@visitor.visit_name(@item.name)":"let Label{ident}=@item;@visitor.visit_ident(*ident)")+"}");
  distinct([a.visitor[0],a.item[0],...(ident?[]:["ident"])]);
  return print(a,"export function walk_"+name+"<v,V extends Visitor<v>>(@visitor:V,@item:"+(ident?"Ident":"Label")+"):VResult{\n"+
    (ident?"    return @visitor.visit_name(@item.name);":"    let {ident}=@item;\n    return @visitor.visit_ident(ident);")+"\n}");
}

export function bodyWalk(ctx:RecordIndex,v:RecordScope,hir:RecordScope){
  const base=hirTypeWalk(ctx,v,hir);
  const lib=ctx.link(definition(v,"VisitorResult","trait","rustc_ast_ir::visit"));
  visitorInputs(v,hir);
  const source=readFileSync(v.file,"utf8");
  const tokens=rustTokens(source,"all");
  const row=(name:string)=>{
    const item=v.source().items.get("walk_"+name);
    need(item&&!item.attrs.length,"body walker "+name);
    return item.row;
  };
  const walks:Row=[],sources:Row=[];
  const add=(name:string,code:string)=>{
    const original=row(name);
    sources.push(original.join(" "));
    checkSimilarity(v.id+"::walk_"+name,original.join(" "),code);
    const at=tokens.findIndex((t,i)=>t==="walk_"+name&&tokens[i-1]==="fn"&&tokens[i-2]==="pub");
    need(at>=2,"walk declaration");
    const stop=groupEnd(tokens,tokens.indexOf("{",at));
    const notes=tokens.slice(at,stop).filter(t=>t.startsWith("//"));
    walks.push(...notes,code);
  };
  for(const node of nodes)if(node[0]!=="expr")add(node[0],recordWalk(row(node[0]),node));
  for(const name of ["ident","label"])add(name,namesWalk(name,row(name)));
  add("fn",fnWalk(row("fn")));
  add("fn_kind",kindWalk(row("fn_kind")));
  const expr=walkExpression(hir,row("expr"));
  add("expr",expr.code);
  const visitor=bodyVisitor(v);
  const imports=`import {Unit as Result} from "${lib}";
import type {HirId,Span,Ident,TypeNode,GenericParam,FnDecl,QPath,ConstArg} from "${base.api}";
export type {HirId,Span,Ident,TypeNode,GenericParam,FnDecl,QPath,ConstArg};`;
  checkSimilarity(v.id+"::body traversal",[visitor.original,...sources].join("\n"),[imports,visitor.code,...walks].join("\n"));
  return ctx.provide(v,"bodies",`${imports}
export type LocalDefId=HirId["owner"]["def_id"];
export interface BodyId{hir_id:HirId}
export interface Body{params:readonly Param[];value:Expr}
export interface Param{hir_id:HirId;pat:Pat;ty_span:Span;span:Span}
export interface ConstBlock{hir_id:HirId;def_id:LocalDefId;body:BodyId}
export interface Arm{hir_id:HirId;pat:Pat;guard:Expr|null;body:Expr}
export interface Label{ident:Ident}
export interface ExprField{hir_id:HirId;ident:Ident;expr:Expr}
export interface LetStmt{pat:Pat;ty:TypeNode|null;init:Expr|null;els:Block|null;hir_id:HirId}
export interface Block{stmts:readonly Stmt[];expr:Expr|null;hir_id:HirId;rules:object|number;span:Span;targeted_by_break:boolean}
export type ItemId=object;
export type Pat=object;
export type Generics=object;
export type PathSegment=object;
export type InlineAsm=object;
export type Lit=object;
${variantTags(hir,"StmtKind")}
export class Stmt{
    constructor(readonly hir_id:HirId,readonly kind:{tag:StmtKind.Let;_0:LetStmt}|{tag:StmtKind.Item;_0:ItemId}|{tag:StmtKind.Expr|StmtKind.Semi;_0:Expr},readonly span:Span){}
}
${variantTags(v,"FnKind")}
export type FnKindData={tag:FnKind.ItemFn;generics:Generics}|{tag:FnKind.Closure|FnKind.Method;generics:null};
${expr.api}

export type VResult=void;
export interface Walk<T>{
${borrowed.map(([,,ty,method])=>"    walk_"+method+"(visitor:Visitor<T>,value:"+ty+"):VResult;").join("\n")}
    walk_unambig_ty(visitor:Visitor<T>,ty:TypeNode):VResult;
    walk_unambig_const_arg(visitor:Visitor<T>,arg:ConstArg):VResult;
    walk_qpath(visitor:Visitor<T>,qpath:QPath,id:HirId):VResult;
    walk_inline_asm(visitor:Visitor<T>,asm:InlineAsm,id:HirId):VResult;
}
export type Item=object;
export type Symbol=Ident["name"];
type bool=boolean;
type SelfResult=VResult;
export interface MaybeTyCtxt{
    hir_body(id:BodyId):Body;
    hir_item(id:ItemId):Item;
}
export interface NestedFilter{readonly INTER:boolean;readonly INTRA:boolean}
export const IgnoreNested:NestedFilter={INTER:false,INTRA:false};
${borrowed.map(([,,ty,name])=>"function walk_"+name+"<T>(v:Visitor<T>,x:"+ty+"){return v.tcx.intravisit.walk_"+name+"(v,x)}").join("\n")}
function walk_unambig_ty<T>(v:Visitor<T>,t:TypeNode){return v.tcx.intravisit.walk_unambig_ty(v,t)}
function walk_unambig_const_arg<T>(v:Visitor<T>,c:ConstArg){return v.tcx.intravisit.walk_unambig_const_arg(v,c)}
function walk_qpath<T>(v:Visitor<T>,p:QPath,id:HirId){return v.tcx.intravisit.walk_qpath(v,p,id)}
function walk_inline_asm<T>(v:Visitor<T>,asm:InlineAsm,id:HirId){return v.tcx.intravisit.walk_inline_asm(v,asm,id)}
${visitor.code}
const try_visit=Result.branch;
const walk_list={
${lists.map(([name,ty])=>"    visit_"+name+"<T>(v:Visitor<T>,xs:readonly "+ty+"[]){for(let x of xs)try_visit(v.visit_"+name+"(x))},").join("\n")}
};
const visit_opt={
${options.map(([name,ty])=>"    visit_"+name+"<T>(v:Visitor<T>,x:"+ty+"|null){if(x!==null)try_visit(v.visit_"+name+"(x))},").join("\n")}
};
${walks.join("\n\n")}
`);
}
