import {declarations} from "./lint-declarations";
// Recover each method against the expanded LateLintPass before combining
// the input contracts. A pass may visit a type and its enclosing item.
import type {RecordIndex,RecordScope} from "./record-index";
import {MethodSyntax} from "./method-syntax";
import {rustTokens} from "./rust";
import {signature,variantTags} from "./lint-handler";
import {languageTable} from "./lint-item";
import {passBindings} from "./lint-block";
import {typeName} from "./record-fields";
import {indent} from "./record-code";
import {shape,type Capture} from "./record-repetitions";
import type {Row} from "./item-syntax";
import type {Use} from "./use";
import type {Helper} from "./lint-functions";

function check(condition:unknown,message:string):asserts condition{
  if(!condition)throw SyntaxError("unverified lint callbacks "+message);
}
const quote=(name:string)=>JSON.stringify(name);
type Pass={name:string;trait:string;lifetime:string;keys:Row;statics:{docs:Row;def:string}[];notes:Row};
export type Callback={fn:string;p:Capture;body:MethodSyntax;params:string;type:string};
function readCallback(method:MethodSyntax,lifetime:string,has:(s:string)=>boolean){
  method.need("fn");
  const fn=typeName(method.take()),args=method.group("(");
  const prefix="&mut self,@cx:&LateContext<",suffix=">,@arg:&'@lt hir::";
  const head=(t:string)=>shape(args,prefix+"'@lt"+suffix+t,{lt:lifetime})??shape(args,prefix+"'_"+suffix+t,{lt:lifetime});
  if(args.at(-1)===",")args.pop();
  const start="fn "+fn+"(&mut self,_:&LateContext<'tcx>,_:";
  const f=shape(args,prefix+"'@lt>,@kind:FnKind<'@lt>,@decl:&'@lt hir::FnDecl<'@lt>,_:&'@lt hir::Body<'@lt>,_:Span,_:LocalDefId",{lt:lifetime});
  if(f){
    check(has(start+"rustc_hir::intravisit::FnKind<'tcx>,_:&'tcx rustc_hir::FnDecl<'tcx>,_:&'tcx rustc_hir::Body<'tcx>,_:rustc_span::Span,_:rustc_span::def_id::LocalDefId){}"),fn);
    const params=f.cx+": LateContext, "+f.kind+": FnKind, "+f.decl+": hir.FnDecl, _: hir.Body, _1: Span, _2: LocalDefId";
    return {fn,p:f,params,type:"FnKind",body:new MethodSyntax(method.group("{"))};
  }
  for(const type of ["Item","ForeignItem","Ty<AmbigArg>","Ty<hir.AmbigArg>"]){
    const rust=type.replace("hir.","hir::").replace("<","<'@lt,")+(type.includes("<")?"":"<'@lt>");
    const p=head(rust);
    if(!p)continue;
    const original=rust.replace("hir::","").replace("AmbigArg","rustc_hir::AmbigArg").replace("@lt","tcx");
    check(has(start+"&'tcx rustc_hir::"+original+"){}"),fn);
    const params=p.cx+": LateContext, "+p.arg+": hir."+type;
    return {fn,p,params,type,body:new MethodSyntax(method.group("{"))};
  }
  throw SyntaxError("unsupported callback "+fn);
}
function validateContext(cx:RecordScope,hir:RecordScope){
  const tcx=cx.find(["TyCtxt"])?.owner,queries=tcx?.find(["crate","queries"])?.owner.child("queries");
  check(tcx&&queries,"queries");
  signature(cx,"impl<'tcx> LintContext for LateContext<'tcx> {");
  signature(cx,"fn emit_span_lint<S:Into<MultiSpan>>(&self,lint:&'static Lint,span:S,decorator:impl for<'a> Diagnostic<'a>,)");
  signature(cx,"fn sess(&self)->&Session;");
  signature(cx.find(["Session"])?.owner,"pub fn source_map(&self)->&SourceMap");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(tcx.find(["crate","middle"])?.owner.child("middle")?.child("lang_items"),"pub fn is_lang_item(self,def_id:DefId,lang_item:LangItem)->bool");
  signature(hir,"pub hir_id:HirId,pub span:Span,pub kind:TyKind<'hir,Unambig>,");
  signature(hir,"pub enum AmbigArg {}");
  return {tcx,queries};
}

function docs(c:MethodSyntax){
  const lines:Row=[];
  while(c.peek()?.startsWith("//"))lines.push(c.take());
  return lines;
}

class Bounds{
  readonly symbols=new Map<string,string>();
  readonly diagnostics=new Map<string,string>();
  constructor(private scope:RecordScope,private pass:Pass,private reserved:Row){}
  private local(...names:Row){
    const all=[...this.reserved,...names];
    check(new Set(all).size===all.length&&names.every(n=>typeName(n)===n),"shadowed variable");
  }
  private guard(c:MethodSyntax,span:string,cx:string){
    const comments=docs(c);
    c.need("if",...rustTokens(span),".","in_external_macro","(",cx,".","sess","(",")",".","source_map","(",")",")","{","return",";","}");
    return [...comments,"if ("+span+".in_external_macro("+cx+".sess().source_map())) { return; }"].join("\n");
  }
  // Keep a shadowing let in a distinct scope so an earlier reference in
  // the condition can still see the outer def_id.
  private emit(c:MethodSyntax,cx:string,span:string,occupied:Row,clause?:string){
    c.need("let","Some","(");
    const id=typeName(c.take());
    this.local(...occupied,id);
    c.need(")","=",cx,".","tcx",".","get_diagnostic_item","(","sym","::");
    const symbol=typeName(c.take()),value=this.scope.find(["sym",symbol])?.symbolValue;
    check(value!==undefined,"symbol "+symbol);this.symbols.set(symbol,value);
    c.need(")","else","{","return","}",";",cx,".","emit_span_lint");
    const args=c.group("(");if(args.at(-1)===",")args.pop();
    c.need(";");c.done();
    const call=shape(args,"@key,"+span+",@diag{"+(clause?clause+",":"")+"tcx:@cx.tcx,@id}",{cx,id});
    check(call&&this.pass.keys.includes(call.key),"emission");
    const diag=typeName(call.diag),b=this.scope.find([diag]);
    check(b?.kind==="struct"&&b.name===diag&&b.owner.local,"diagnostic "+diag);
    signature(b.owner,"struct "+diag+"<'a>{"+(clause?"pub clause:Clause<'a>,":"")+"pub tcx:TyCtxt<'a>,pub def_id:DefId,}");
    signature(b.owner,"impl<'a> Diagnostic<'a> for "+diag+"<'_>");
    const fields=(clause?"clause: Clause; ":"")+"tcx: TyCtxt; def_id: DefId";
    this.diagnostics.set(diag,"export function "+diag+"(fields: { "+fields+" }) { return { tag: "+quote(diag)+", clause: "+
      (clause?"fields.clause":"null")+", tcx: fields.tcx, def_id: fields.def_id }; }");
    check(id==="def_id"&&(!clause||clause==="clause"),"field shorthand");
    return [
      "let "+id+" = "+cx+".tcx.get_diagnostic_item(sym."+symbol+");",
      "if ("+id+" === null) { return; }",
      cx+".emit_span_lint("+call.key+", "+span+", "+diag+"({ "+(clause?clause+", ":"")+"tcx: "+cx+".tcx, "+id+" }));"
    ].join("\n");
  }
  private lang(c:MethodSyntax,cx:string,id:string){
    c.need(cx,".","tcx",".","is_lang_item","(",id,",","LangItem","::");
    const key=typeName(c.take());
    check(this.scope.variant(["LangItem",key])?.name==="LangItem","lang item");
    c.need(")");
    return cx+".tcx.is_lang_item("+id+", LangItem."+key+")";
  }
  item({body:c,p:{cx,arg}}:Callback){
    c.need("use","rustc_middle","::","ty","::","ClauseKind",";");
    const guard=this.guard(c,arg+".span",cx);
    c.need("let");
    const list=c.take();
    c.need("=",cx,".","tcx",".","explicit_clauses_of","(",arg,".","owner_id",")",";","for","&");
    const pair=shape(c.group("("),"@clause,@span");
    check(pair,"borrowed tuple");
    const {clause,span}=pair;
    c.need("in",list,".","clauses");
    const loop=new MethodSyntax(c.group("{"));c.done();
    loop.need("let","ClauseKind","::","Trait","(");
    const pred=loop.take();
    loop.need(")","=",clause,".","kind","(",")",".","skip_binder","(",")","else","{","continue",";","}",";","let");
    const id=loop.take(),locals=[cx,arg,list,clause,span,pred];
    this.local(...locals,id);
    loop.need("=",pred,".","trait_ref",".","def_id",";","if");
    const condition=this.lang(loop,cx,id),body=new MethodSyntax(loop.group("{"));loop.done();
    const comments=docs(body);
    const skip=body.accept("if",pred,".","trait_ref",".","self_ty","(",")",".","is_opaque","(",")","{","continue",";","}");
    return [
      guard,"let "+list+" = "+cx+".tcx.explicit_clauses_of("+arg+".owner_id);",
      "for (let ["+clause+", "+span+"] of "+list+".clauses) {",
      "    let "+pred+" = ClauseKind.Trait("+clause+".kind().skip_binder());",
      "    if ("+pred+" === null) { continue; }",
      "    let "+id+" = "+pred+".trait_ref.def_id;",
      "    if ("+condition+") {",
      ...comments.map(t=>"        "+t),
      ...(skip?["        if ("+pred+".trait_ref.self_ty().is_opaque()) { continue; }"]:[]),
      indent(indent(this.emit(body,cx,span,locals,clause))),"    }","}"
    ].join("\n");
  }
  ty({body:c,p:{cx,arg}}:Callback){
    c.need("let","hir","::","TyKind","::","TraitObject");
    const pair=shape(c.group("("),"@bounds,@other");
    check(pair,"trait object");
    const {bounds,other}=pair;
    c.need("=","&",arg,".","kind","else","{","return",";","}",";");
    const guard=this.guard(c,cx+".tcx.def_span("+arg+".hir_id.owner)",cx);
    c.need("for");
    const bound=c.take();
    c.need("in","&",bounds,"[","..","]");
    const loop=new MethodSyntax(c.group("{"));c.done();
    loop.need("let");
    const id=loop.take(),locals=[cx,arg,bounds,other,bound];this.local(...locals,id);
    loop.need("=",bound,".","trait_ref",".","trait_def_id","(",")",";","if",id,".","is_some_and","(","|");
    const param=loop.take();
    this.local(...locals,param);check(param!==cx,"closure");
    loop.need("|");
    const condition=this.lang(loop,cx,param);loop.need(")");
    const body=new MethodSyntax(loop.group("{"));loop.done();
    return [
      "if ("+arg+".kind.tag !== hir.TyKind.TraitObject) { return; }",
      "let { bounds: "+bounds+", tagged: "+other+" } = "+arg+".kind;",
      guard,"for (let "+bound+" of "+bounds+") {",
      "    let "+id+" = "+bound+".trait_ref.trait_def_id();",
      "    if (Option("+id+").is_some_and("+param+" => "+condition+")) {",
      indent(indent(this.emit(body,cx,bound+".span",locals))),"    }","}"
    ].join("\n");
  }
}

function boundContracts(index:RecordIndex,hir:RecordScope,context:RecordScope){
  const {scope}=index,{tcx,queries}=validateContext(context,hir);
  signature(hir,"pub struct Item<'hir>{pub owner_id:OwnerId,pub kind:ItemKind<'hir>,pub span:Span,");
  signature(hir,"TraitObject(&'hir [PolyTraitRef<'hir>],TaggedRef<'hir,Lifetime,TraitObjectSyntax>),");
  signature(hir,"pub trait_ref:TraitRef<'hir>,pub span:Span,");
  signature(hir,"pub fn trait_def_id(&self)->Option<DefId>");
  signature(hir.find(["Span"])?.owner.find(["crate","BytePos"])?.owner,"pub fn in_external_macro(self,sm:&SourceMap)->bool");
  signature(queries,"query explicit_clauses_of(key:DefId)->ty::GenericClauses<'tcx>");
  signature(queries,"query def_span(def_id:DefId)->Span");
  signature(tcx,"pub fn get_diagnostic_item(self,name:Symbol)->Option<DefId>");
  const ty=(id:string)=>scope.find(["rustc_middle","ty",id])?.owner;
  signature(ty("GenericClauses"),"pub clauses:&'tcx [(Clause<'tcx>,Span)],");
  const ck=ty("ClauseKind");
  signature(ck,"pub type ClauseKind<'tcx>=ir::ClauseKind<TyCtxt<'tcx>>;");
  signature(ck,"pub fn kind(self)->ty::Binder<'tcx,ClauseKind<'tcx>>");
  signature(tcx.find(["crate","ty"])?.owner.child("ty")?.child("sty"),"pub fn is_opaque(self)->bool");
  const ir=(id:string)=>ck?.find(["ir",id])?.owner;
  signature(ir("ClauseKind"),"Trait(ty::TraitClause<I>),");
  signature(ir("TraitClause"),"pub trait_ref:TraitRef<I>,");
  signature(ir("TraitRef"),"pub def_id:I::TraitId,");
  signature(ir("TraitRef"),"pub fn self_ty(&self)->I::Ty");
  signature(ir("Binder"),"pub fn skip_binder(self)->T");
  return [
    'type DefId = {};',
    'export interface Span { in_external_macro(map: unknown): boolean }',
    'type TraitClause = { trait_ref: { def_id: DefId; self_ty(): { is_opaque(): boolean } } };',
    variantTags(ir("ClauseKind")!,"ClauseKind","ClauseTag"),
    'type Predicate = { tag: ClauseTag.Trait; value: TraitClause } | { tag: Exclude<ClauseTag, ClauseTag.Trait>; value: null };',
    'export const ClauseKind = { Trait(p: Predicate) { return p.tag === ClauseTag.Trait ? p.value : null; } };',
    'export interface Clause { kind(): { skip_binder(): Predicate } }',
    'interface Bound { span: Span; trait_ref: { trait_def_id(): DefId | null } }',
    'export type AmbigArg = never;',
    variantTags(hir,"TyKind"),
    'type Tag = TyKind;',
    'const kinds = TyKind;',
    'export namespace hir {',
    '    export interface Item { owner_id: unknown; span: Span }',
    '    export const TyKind = kinds;',
    '    export interface Ty<A> { hir_id: { owner: unknown }; kind: { tag: typeof TyKind.TraitObject; bounds: readonly Bound[]; tagged: unknown } | { tag: Exclude<Tag, typeof TyKind.TraitObject>; bounds: null; tagged: null } }',
    '}',
    'interface TyCtxt {',
    '    explicit_clauses_of(id: unknown): { clauses: ReadonlyArray<readonly [Clause, Span]> };',
    '    is_lang_item(id: DefId, lang: LangItem): boolean;',
    '    def_span(id: unknown): Span;',
    '    get_diagnostic_item(name: string): DefId | null;',
    '}',
    'export interface LateContext {',
    '    tcx: TyCtxt;',
    '    sess(): { source_map(): unknown };',
    '    emit_span_lint(lint: Lint, span: Span, diagnostic: { tag: string; clause: Clause | null; tcx: TyCtxt; def_id: DefId }): void;',
    '}'
  ];
}

export function multiLint(index:RecordIndex,compat:string,owner:RecordScope,passes:RecordScope,provider:()=>string,
  pass:Pass,uses:Use[],method:MethodSyntax,after:Helper[],has:(s:string)=>boolean){
  const {scope}=index,{trait,lifetime,name,statics,keys,notes}=pass;
  const hir=scope.find(["hir","Ty"])?.owner,context=scope.find(["LateContext"])?.owner;
  check(hir&&hir===passes.find(["rustc_hir","Ty"])?.owner&&context&&context===passes.find(["LateContext"])?.owner&&
    scope.find(["LintContext"])?.owner===context&&trait==="LateLintPass","owners");
  const methods:Callback[]=[];
  while(method.peek())methods.push(readCallback(method,lifetime,has));
  const names=methods.map(m=>m.fn);
  check(names.length===new Set(names).size,"duplicate callback");
  function bounds(){
    check(names.includes("check_item")&&names.includes("check_ty")&&names.length===2,"bound callbacks");
    check(scope.find(["AmbigArg"])?.owner===hir&&scope.prelude("Option")&&scope.prelude("Some"),"types");
    const contracts=boundContracts(index,hir!,context!);
    const reserved=[name,...keys,...uses.map(u=>u.local),"Level","ClauseKind","Option"];
    check(new Set(reserved).size===reserved.length,"bindings");
    const visitor=new Bounds(scope,pass,reserved);
    const bodies=methods.map(m=>m.fn==="check_item"?visitor.item(m):visitor.ty(m));
    contracts.push('export const sym = {',...[...visitor.symbols].map(([id,v])=>"    "+id+": "+quote(v)+","),'};',...visitor.diagnostics.values());
    return {bodies,contracts,extras:[],required:["AmbigArg","sym",...visitor.diagnostics.keys()],runtime:["Option"],additional:["ClauseKind"]};
  }
  if(after.length){
    check(after.length===1&&methods.every(m=>["check_fn","check_foreign_item","check_ty"].includes(m.fn)),"declaration visitors");
    check(!methods.some(m=>m.fn==="check_ty"&&m.type!=="Ty<hir.AmbigArg>"),"qualified type");
    validateContext(context,hir);
  }
  const {bodies,contracts,extras,required,runtime,additional}=after.length?
    declarations(index,hir,context,pass,uses,methods,after[0]):bounds();
  const code=methods.map((m,i)=>"    "+m.fn+"("+m.params+") {\n"+indent(indent(bodies[i]))+"\n    }");
  const imports=new Set(["LangItem","hir","declare_lint","declare_lint_pass","LateContext","LintContext",trait,...required]);
  check(uses.every(u=>imports.delete(u.local))&&!imports.size&&statics.every(s=>s.def.includes("new Lint(")),"imports");
  const spec=provider(),bindings=passBindings(index,owner,spec,compat),lang=languageTable(index,"LangItem","LangItem");
  index.provide(scope,"imports",[
    'import type { Lint } from '+quote(spec)+';',
    'import { LangItem } from '+quote(lang)+';',
    ...contracts,
    'export interface '+trait+' {',...methods.map(m=>"    "+m.fn+"("+m.params+"): void;"),'}',''
  ].join("\n"));
  const imported=uses.map(u=>u.local).filter(id=>!["LintContext","LangItem","declare_lint","declare_lint_pass"].includes(id));
  return [
    'import { LangItem } from '+quote(lang)+';',
    'import { declare_lint, declare_lint_pass, Level } from '+quote(bindings)+';',
    ...(runtime.length?['import { '+runtime.join(", ")+' } from '+quote(compat)+';']:[]),
    'import { '+[...imported,...additional].join(", ")+' } from '+quote(index.relative(scope,"imports"))+';',
    ...statics.flatMap(s=>["",...s.docs,s.def.replace("new Lint(","declare_lint(")]),"",...notes,
    "export class "+name+" extends declare_lint_pass("+quote(name)+", ["+keys.join(", ")+"]) implements "+trait+" {",
    ...code,"}","",...extras
  ].join("\n");
}
