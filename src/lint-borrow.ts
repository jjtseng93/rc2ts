// A by-reference HIR visitor can destructure a cast, inspect the address
// and conditionally add a spanful suggestion. Keep each query lazy.
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {passBindings,type Handler} from "./lint-block";
import {signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {decl,formals} from "./receiver-types";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {Use} from "./use";

function check(ok:unknown,what:string):asserts ok{
  if(!ok)throw SyntaxError("unverified borrowed expression "+what);
}

function providers(index:RecordIndex,hir:RecordScope,ctx:RecordScope){
  const {scope}=index,borrow=scope.find(["BorrowKind"]),mut=hir.find(["Mutability"]),span=hir.find(["Span"]);
  const tcx=ctx.find(["TyCtxt"])?.owner,results=ctx.find(["ty","TypeckResults"])?.owner;
  const ty=scope.find(["Ty"]),ref=scope.variant(["ty","Ref"]);
  check(borrow&&sameBinding(hir.find(["BorrowKind"]),borrow)&&mut?.kind==="enum"&&span&&
    ty&&ty.name==="Ty"&&ty.kind==="struct"&&sameBinding(scope.find(["ty","Ty"]),ty)&&
    ref?.name==="TyKind"&&ref.variant==="Ref"&&sameBinding(ref.owner.find(["Mutability"]),mut),"module identities");
  for(const clause of ["pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,","Cast(&'hir Expr<'hir>,&'hir Ty<'hir>),",
    "AddrOf(BorrowKind,Mutability,&'hir Expr<'hir>),","Ptr(&'hir Ty<'hir>,Mutability),",
    "pub fn is_syntactic_place_expr(&self)->bool","pub hir_id:HirId,pub span:Span,pub kind:TyKind<'hir,Unambig>,"
  ])signature(hir,clause);
  const spanRoot=span.owner.find(["crate","BytePos"])?.owner;
  for(const clause of ["pub fn find_ancestor_inside_same_ctxt(mut self,outer:Span)->Option<Span>",
    "pub fn find_ancestor_in_same_ctxt(mut self,other:Span)->Option<Span>","pub fn can_be_used_for_suggestions(self)->bool",
    "pub fn until(self,end:Span)->Span","pub fn shrink_to_hi(self)->Span"])signature(spanRoot,clause);
  signature(ctx,"pub tcx:TyCtxt<'tcx>,");
  signature(ctx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
  signature(results,"pub fn expr_ty_opt(&self,expr:&hir::Expr<'_>)->Option<Ty<'tcx>>");
  signature(ty.owner.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
  signature(ty.owner.child("sty"),"pub fn new_ptr(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>,mutbl:ty::Mutability)->Ty<'tcx>{tcx.interners.intern_raw_ptr(ty,mutbl)}");
  signature(tcx,"pub(super) fn intern_raw_ptr(&self,pointee:Ty<'tcx>,mutability:hir::Mutability,)->Ty<'tcx>");
  check(decl(ty).attrs.some(a=>a[0]==="derive"&&parts(a.slice(2,-1)).some(p=>p.join("")==="PartialEq")),"interned comparison");
  signature(ty.owner,"pub struct Ty<'tcx>(Interned<'tcx,WithCachedTypeInfo<TyKind<'tcx>>>);");
  signature(ty.owner.find(["Interned"])?.owner,"fn eq(&self,other:&Self)->bool{ptr::eq(self.0,other.0)}");
  signature(ref.owner,"Ref(Region<I>,I::Ty,Mutability),");
  signature(mut.owner,"pub enum Mutability { Not, Mut, }");
  signature(mut.owner,`pub fn ptr_str(self)->&'static str { match self { Mutability::Not=>"const", Mutability::Mut=>"mut", } }`);
  const ast=index.provide(borrow.owner,borrow.name,variantTags(borrow.owner,borrow.name)+"\n");
  const view=index.provide(hir,"Borrow",[
    'import type { BorrowKind } from '+JSON.stringify(ast)+';',
    variantTags(hir,"ExprKind","ExprTag"),variantTags(hir,"TyKind"),
    'export interface Span {',
    '    find_ancestor_inside_same_ctxt(other: Span): Span | null;',
    '    find_ancestor_in_same_ctxt(other: Span): Span | null;',
    '    can_be_used_for_suggestions(): boolean;',
    '    until(end: Span): Span;',
    '    shrink_to_hi(): Span;',
    '}',
    'class MutabilityValue {',
    '    constructor(private readonly word: string) {}',
    '    ptr_str() { return this.word; }',
    '}',
    'export type Mutability = MutabilityValue;',
    'export const Mutability = { Not: new MutabilityValue("const"), Mut: new MutabilityValue("mut") } as const;',
    'interface Cast { exp: Expr; target: { kind: TyKind; span: Span } }',
    'interface Borrow { kind: BorrowKind; mutbl: Mutability; addr_of_exp: Expr }',
    'export interface Expr { kind: ExprKind; span: Span; is_syntactic_place_expr(): boolean }',
    'export type ExprKind =',
    '    | { tag: ExprTag.Cast; cast: Cast; addr: null }',
    '    | { tag: ExprTag.AddrOf; cast: null; addr: Borrow }',
    '    | { tag: Exclude<ExprTag, ExprTag.Cast | ExprTag.AddrOf>; cast: null; addr: null };',
    'export const ExprKind = {',
    '    Cast(kind: ExprKind) { return kind.tag === ExprTag.Cast ? kind.cast : null; },',
    '    AddrOf(kind: ExprKind) { return kind.tag === ExprTag.AddrOf ? kind.addr : null; }',
    '};',''
  ].join("\n"));
  const types=index.provide(ty.owner,ref.variant,[
    'import type { Mutability } from '+JSON.stringify(view)+';',
    variantTags(ref.owner,ref.name,"TypeTag"),
    'export type Kind =',
    '    | { tag: TypeTag.Ref; referent: Ty; ref_mutbl: Mutability }',
    '    | { tag: Exclude<TypeTag, TypeTag.Ref>; referent: null; ref_mutbl: null };',
    'export interface Ty { kind(): Kind }',
    'export const ty = { Ref(k: Kind) { return k.tag === TypeTag.Ref ? k : null; } };',
    'export interface TyCtxt { interners: { intern_raw_ptr(base: Ty, mutbl: Mutability): Ty } }',
    'export const Ty = {',
    '    new_ptr(cx: TyCtxt, base: Ty, mutbl: Mutability) { return cx.interners.intern_raw_ptr(base, mutbl); }',
    '};',''
  ].join("\n"));
  return {view,ast,types};
}

// Use the actual order and field types of the supplied diagnostic enum.
// Both alternatives are constructors, including the one without spans.
function suggestionTypes(scope:RecordScope,diag:string,field:string,sub:string,full:string,brief:string){
  const a=scope.find([diag]),b=scope.find([sub]);
  check(a?.kind==="struct"&&b?.kind==="enum"&&sameBinding(a.owner.find([b.name]),b)&&
    decl(a).attrs.some(r=>shape(r,"derive(Diagnostic)"))&&decl(b).attrs.some(r=>shape(r,"derive(Subdiagnostic)")),"diagnostic");
  const fields=recordFields(decl(a).row.slice(formals(a).end+1,-1),r=>r.join("")==="subdiagnostic");
  const f=fields.get(field);
  check(fields.size===1&&f&&scope.accessible(a.owner,f.vis)&&shape(f.type,"@name<'@l>",{name:b.name}),"suggestion field");
  const entries=variants(decl(b).row.slice(formals(b).end+1,-1),r=>["help","multipart_suggestion","suggestion_part"].includes(r[0]));
  const outer=entries.get(full)?.fields,inner=entries.get(brief)?.fields;
  check(full!==brief&&entries.size===2&&outer?.size===3&&inner?.size===1&&outer.get("left")?.type.join("")==="Span"&&
    outer.get("right")?.type.join("")==="Option<Span>"&&[outer,inner].every(map=>shape(map.get("mutbl")?.type??[],"&'@l str"))&&
    b.owner.prelude("Option")&&b.owner.find(["Span"])?.owner===scope.find(["Expr"])?.owner.find(["Span"])?.owner,"variants");
  const tags=[...entries.keys()],i=tags.indexOf(full),j=tags.indexOf(brief);
  return [
    "export type "+sub+" = { tag: "+i+"; left: Span; right: Span | null; mutbl: string } | { tag: "+j+"; mutbl: string };",
    "export const "+sub+" = {",
    "    "+full+"(v: { left: Span; right: Span | null; mutbl: string }) { return { tag: "+i+", left: v.left, right: v.right, mutbl: v.mutbl } as const; },",
    "    "+brief+"(v: { mutbl: string }) { return { tag: "+j+", mutbl: v.mutbl } as const; }",
    "};",
    "export interface "+diag+" { "+field+": "+sub+" }",
    "export const "+diag+" = record<"+diag+">;"
  ];
}

export function borrowLint(index:RecordIndex,compat:string,hir:RecordScope,owner:RecordScope,context:RecordScope,
  provider:()=>string,{key,name,fn,trait,params,docs,notes,def,body}:Handler,uses:Use[]){
  const {scope}=index,{cx,arg,context:ctx}=params,c=new MethodSyntax(body);
  const until=(end:string)=>{
    const row:Row=[];
    while(!c.accept(end))row.push(c.take());
    return row;
  };
  const cast=shape(until("&&"),"if let ExprKind::Cast(@exp,@target)=@arg.kind",{arg});
  check(cast,"cast");
  const addr=shape(until("&&"),"let ExprKind::AddrOf(BorrowKind::@kind,@mut,@place)=@exp.kind",{exp:cast.exp});
  check(addr&&scope.variant(["BorrowKind",addr.kind])?.name==="BorrowKind","address");
  const {exp,mut,place,kind}=addr,{target}=cast;
  const variant=scope.find(["BorrowKind"]);
  check(variant&&parts(decl(variant).row.slice(formals(variant).end+1,-1)).some(row=>row.join("")===kind),"borrow variant");
  c.need("let","TyKind","::","Ptr","(","..",")","=",target,".","kind","&&",place,".","is_syntactic_place_expr","(",")","{","let");
  const field=typeName(c.take());c.need("=","if");
  const spans=new Set<string>(),guards:Row=[],chain:Row=[];
  let previous="";
  while(c.accept("let","Some","(")){
    const span=typeName(c.take());c.need(")","=");
    const base=c.take();c.need(".","span",".");
    const method=c.take();
    check(!spans.has(span)&&[exp,place,target].includes(base)&&["find_ancestor_in_same_ctxt","find_ancestor_inside_same_ctxt"].includes(method),"ancestor");
    c.need("(",arg,".","span",")","&&");
    spans.add(span);
    chain.push("        let "+span+" = "+(previous?previous+" && ":"")+(base===target?"target":base)+".span."+method+"("+arg+".span);");
    previous=span;
  }
  do{
    const at=c.take();
    check(spans.has(at),"suggestion guard");
    c.need(".","can_be_used_for_suggestions","(",")");
    guards.push(at+".can_be_used_for_suggestions()");
  }while(c.accept("&&"));
  c.need("{","let");const drop=typeName(c.take());c.need("=");
  const query=(input:string)=>{
    c.need(cx,".","typeck_results","(",")",".","expr_ty_opt","(",input,")",".","is_some_and","(","|");
    const id=typeName(c.take());c.need("|","{");
    return id;
  };
  const source=query(exp),to=query(arg);
  c.need("matches","!");
  const test=shape(c.group("("),"@source.kind(),ty::Ref(_,@referent,@mutability) if @to==Ty::new_ptr(@cx.tcx,@referent,@mutability)",{source,to,cx});
  check(test&&new Set([test.referent,test.mutability,cx,to]).size===4&&scope.prelude("matches")&&!scope.macro(["matches"]),"type equality");
  c.need("}",")","}",")",";");
  const sub=typeName(c.take());c.need("::");
  const full=typeName(c.take()),init=shape(c.group("{"),`
    left:@first.until(@second),
    right:@drop.then(||@second.shrink_to_hi().until(@end.shrink_to_hi())),
    mutbl:@mut.ptr_str(),`,{drop,mut});
  check(init&&[init.first,init.second,init.end].every(k=>spans.has(k)),"span initializer");
  c.need("}","else","{",sub,"::");const brief=typeName(c.take());
  c.need("{","mutbl",":",mut,".","ptr_str","(",")","}","}",";",cx,".","emit_span_lint");
  const out=shape(c.group("("),"@key,@arg.span,@diag{@field},",{key,arg,field});
  c.need(";","}");c.done();
  check(out&&def.includes("new Lint("),"emission");
  const {diag}=out,expected=new Set(["BorrowKind","Expr","ExprKind","TyKind","declare_lint","declare_lint_pass","ty","Ty",diag,sub,ctx,trait,"LintContext"]);
  check(uses.every(u=>expected.delete(u.local)&&(!u.selfImport||u.local==="ty"))&&!expected.size,"imports");
  const locals=[name,key,arg,cx,field,exp,mut,place,...spans,drop,source,to,"target","borrow","cast","value","Option","then_lazy",...uses.map(u=>u.local)];
  check(new Set(locals).size===locals.length&&locals.every(n=>typeName(n)===n)&&
    new Set([target,arg,exp,mut,place,cx,field,...spans]).size===7+spans.size,"locals");
  const typesOut=suggestionTypes(scope,diag,field,sub,full,brief);
  const {ast,view,types}=providers(index,hir,context),lint=provider(),macros=passBindings(index,owner,lint,compat),text=(s:string)=>JSON.stringify(s);
  index.provide(scope,"imports",[
    "import { record } from "+text(compat)+";",
    "export { Option, then_lazy } from "+text(compat)+";",
    "import type { Lint } from "+text(lint)+";",
    "import type { Expr, Span } from "+text(view)+";",
    "import type { Ty, TyCtxt } from "+text(types)+";",
    ...typesOut,
    "export interface "+ctx+" {",
    "    tcx: TyCtxt;",
    "    typeck_results(): { expr_ty_opt(expr: Expr): Ty | null };",
    "    emit_span_lint(lint: Lint, span: Span, diagnostic: "+diag+"): void;",
    "}",
    "export interface "+trait+" { "+fn+"(cx: "+ctx+", expr: Expr): void }",""
  ].join("\n"));
  const bind=(original:string,local:string)=>original+(original===local?"":": "+local);
  const predicate=(input:string,id:string)=>"Option("+cx+".typeck_results().expr_ty_opt("+input+")).is_some_and("+id+" => {";
  return [
    'import { BorrowKind } from '+text(ast)+';',
    'import { Expr, ExprKind, TyKind } from '+text(view)+';',
    'import { declare_lint, declare_lint_pass, Level } from '+text(macros)+';',
    'import { ty, Ty } from '+text(types)+';',
    'import { '+diag+', '+sub+', '+ctx+', '+trait+', Option, then_lazy } from '+text(index.relative(scope,"imports"))+';',
    "",...docs,def.replace("new Lint(","declare_lint("),"",...notes,
    "export class "+name+" extends declare_lint_pass("+text(name)+", ["+key+"]) implements "+trait+" {",
    "    "+fn+"("+cx+": "+ctx+", "+arg+": Expr) {",
    "        const cast = ExprKind.Cast("+arg+".kind);",
    "        if (!cast) return;",
    "        const { "+bind("exp",exp)+", target } = cast;",
    "        const borrow = ExprKind.AddrOf("+exp+".kind);",
    "        if (!borrow || borrow.kind !== BorrowKind."+kind+" || target.kind !== TyKind.Ptr) return;",
    "        const { "+bind("mutbl",mut)+", "+bind("addr_of_exp",place)+" } = borrow;",
    "        if (!"+place+".is_syntactic_place_expr()) return;",
    "        let "+field+";",...chain,
    "        if ("+[...spans,...guards].join(" && ")+") {",
    "            let "+drop+" = "+predicate(exp,source),
    "                return "+predicate(arg,to),
    "                    const value = ty.Ref("+source+".kind());",
    "                    return value !== null && "+to+" === Ty.new_ptr("+cx+".tcx, value.referent, value.ref_mutbl);",
    "                });","            });",
    "            "+field+" = "+sub+"."+full+"({",
    "                left: "+init.first+".until("+init.second+"),",
    "                right: then_lazy("+drop+", () => "+init.second+".shrink_to_hi().until("+init.end+".shrink_to_hi())),",
    "                mutbl: "+mut+".ptr_str()","            });",
    "        } else "+field+" = "+sub+"."+brief+"({ mutbl: "+mut+".ptr_str() });",
    "        "+cx+".emit_span_lint("+key+", "+arg+".span, "+diag+"({ "+field+" }));","    }","}",""
  ].join("\n");
}
