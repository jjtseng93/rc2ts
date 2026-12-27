// Closure expressions expose a borrowed body through TyCtxt. Peel only
// unlabeled blocks with no statements and an actual tail expression.
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {passBindings,type Handler} from "./lint-block";
import {Diagnostics,signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {attributes,declaration,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {itemEnd} from "./rust";
import type {Use,ResolveUse} from "./use";

function check(ok:unknown,what:string):asserts ok{
  if(!ok)throw SyntaxError("unverified closure visitor "+what);
}

class SpanDiagnostic extends Diagnostics{
  constructor(scope:RecordScope,hir:RecordScope,private spans:Set<string>){super(scope,hir);}
  protected expr(row:Row,want?:string){
    check(want==="Span"&&this.spans.has(row[0])&&(row.length===1||row.slice(1).join("")===".shrink_to_lo()"),"span");
    return {code:row.join(""),type:"Span"};
  }
  emit(row:Row){return this.diagnostic(row);}
  // Local diagnostic records are real declarations. Validate each
  // consumed derive helper and retain its message and field metadata.
  records(tail:Row,resolve:ResolveUse){
    const seen=new Set<string>(),out:Row=[];
    for(let i=0;i<tail.length;){
      const end=itemEnd(tail,attributes(tail,i).end),d=declaration(tail.slice(i,end)),name=d.row[d.start+1];
      const derive=name===this.output?"Diagnostic":"Subdiagnostic";
      check(this.diags.has(name)&&this.scope.source().items.get(name)?.row.join(" ")===d.row.join(" ")&&!seen.has(name)&&!d.vis&&d.row[d.start]==="struct"&&d.row[d.start+2]==="{"&&d.attrs.length&&
        shape(d.attrs[0],"derive(@derive)",{derive})&&resolve.isDerive?.(derive,[]),"derive");
      const meta=(a:Row)=>{
        check(resolve.isDerive?.(derive,[],a[0]),"helper "+a[0]);
        return attributeComment(["#","[",...a,"]"]);
      };
      const entries=parts(d.row.slice(d.start+3,-1));
      out.push("",attributeComment(["#","[",...d.attrs[0],"]"]),...d.attrs.slice(1).map(meta),
        (name===this.output?"export ":"")+"interface "+name+" {");
      for(const r of entries){
        const field=declaration(r),[id,colon,type,...rest]=r.slice(field.start);
        check(!field.vis&&colon===":"&&!rest.length&&(type==="Span"||this.diags.has(type)),"local field");
        out.push(...field.attrs.map(a=>"    "+meta(a)),"    "+typeName(id)+": "+type+";");
      }
      out.push("}");
      seen.add(name);
      i=end;
    }
    check(seen.size===this.diags.size&&this.output,"local diagnostics");
    return {out,name:this.output};
  }
}

function closureView(index:RecordIndex,hir:RecordScope){
  for(const clause of [
    "pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,",
    "Closure(&'hir Closure<'hir>),","Block(&'hir Block<'hir>,Option<Label>),",
    "pub body:BodyId,pub fn_decl_span:Span,pub fn_arg_span:Option<Span>,pub kind:ClosureKind,",
    "pub struct Body<'hir>{pub params:&'hir [Param<'hir>],pub value:&'hir Expr<'hir>,}",
    "pub struct Block<'hir>{pub stmts:&'hir [Stmt<'hir>],pub expr:Option<&'hir Expr<'hir>>,",
    "pub enum ClosureKind {Closure,Coroutine(CoroutineKind),CoroutineClosure(CoroutineDesugaring),}",
    "Desugared(CoroutineDesugaring,CoroutineSource),","Coroutine(Movability),"
  ])signature(hir,clause);
  return index.provide(hir,"Closure",[
    variantTags(hir,"ExprKind","ExprTag"),variantTags(hir,"ClosureKind","ClosureTag"),
    variantTags(hir,"CoroutineKind","CoroutineTag"),variantTags(hir,"CoroutineDesugaring"),variantTags(hir,"CoroutineSource"),
    "export interface Span { shrink_to_lo(): Span }",
    "export type CoroutineKind = { tag: CoroutineTag.Desugared; flavor: CoroutineDesugaring; source: CoroutineSource } | { tag: CoroutineTag.Coroutine };",
    "export const CoroutineKind = {",
    "    Desugared(flavor: CoroutineDesugaring, source: CoroutineSource) { return { flavor, source }; }",
    "};",
    "export type ClosureKind = { tag: ClosureTag.Closure | ClosureTag.CoroutineClosure; inner: null } | { tag: ClosureTag.Coroutine; inner: CoroutineKind };",
    "export const ClosureKind = {",
    "    Closure: ClosureTag.Closure,",
    "    Coroutine(kind: ClosureKind, expected: { flavor: CoroutineDesugaring; source: CoroutineSource }) {",
    "        return kind.tag === ClosureTag.Coroutine && kind.inner.tag === CoroutineTag.Desugared &&",
    "            kind.inner.flavor === expected.flavor && kind.inner.source === expected.source;",
    "    }",
    "} as const;",
    "export interface Closure { body: unknown; kind: ClosureKind; fn_decl_span: Span }",
    "export interface Block { label: object | number | null; stmts: readonly unknown[]; expr: Expr | null }",
    "export interface Expr { hir_id: unknown; kind: ExprKind }",
    "export type ExprKind =",
    "    | { tag: ExprTag.Closure; block: null; closure: Closure }",
    "    | { tag: ExprTag.Block; block: Block; closure: null }",
    "    | { tag: Exclude<ExprTag, ExprTag.Block | ExprTag.Closure>; block: null; closure: null };",
    "export const ExprKind = {",
    "    Closure(kind: ExprKind) { return kind.tag === ExprTag.Closure ? kind.closure : null; },",
    "    Block(kind: ExprKind) { return kind.tag === ExprTag.Block ? kind.block : null; }",
    "};",""
  ].join("\n"));
}

export function closureLint(index:RecordIndex,compat:string,hir:RecordScope,owner:RecordScope,context:RecordScope,
  provider:()=>string,{key,name,fn,trait,params,docs,notes,def,body}:Handler,uses:Use[],tail:Row,resolve:ResolveUse){
  const {scope}=index,{cx,arg,module:h,context:ctx}=params;
  check(h&&["ExprKind","Closure","ClosureKind","Block","CoroutineKind","CoroutineDesugaring","CoroutineSource"].every(n=>
    scope.find([h,n])?.owner===hir)&&scope.find(["Span"])?.owner===hir.find(["Span"])?.owner&&
    scope.prelude("Some")&&scope.prelude("None"),"module");
  const tcx=context.find(["TyCtxt"])?.owner,session=tcx?.find(["Session"])?.owner;
  signature(context,"pub tcx:TyCtxt<'tcx>,");
  signature(tcx,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a> Diagnostic<'a>,)");
  signature(tcx,"pub sess:&'tcx Session,");
  signature(tcx?.find(["crate","hir","map"])?.owner.child("map"),"pub fn hir_body(self,id:BodyId)->&'tcx Body<'tcx>");
  signature(session,"pub fn source_map(&self)->&SourceMap");
  signature(session?.find(["SourceMap"])?.owner,"pub fn span_extend_while_whitespace(&self,span:Span)->Span");
  signature(scope.find(["rustc_span","Span"])?.via,"pub fn shrink_to_lo(self)->Span");
  const read=new MethodSyntax(body);
  const until=(token:string)=>{
    const row:Row=[];
    while(!read.accept(token))row.push(read.take());
    return row;
  };
  const outer=shape(until("="),`let @h::ExprKind::Closure(&@h::Closure {
      body,kind:@h::ClosureKind::Closure,fn_decl_span,..
    })`,{h});
  check(outer,"outer closure");
  read.need(arg,".","kind","else","{","return",";","}",";","let","mut");
  const value=typeName(read.take());
  read.need("=",cx,".","tcx",".","hir_body","(","body",")",".","value",";");
  const comments:Row=[];
  while(read.peek()?.startsWith("//"))comments.push(read.take());
  const loop=shape(until("="),`while let @h::ExprKind::Block(&@h::Block {
     stmts:[],expr:Some(@tail),..
  },None)`,{h});
  check(loop&&loop.tail!==value,"block pattern");
  read.need(value,".","kind","{",value,"=",loop.tail,";","}");
  const inner=shape(until("="),`let @h::ExprKind::Closure(&@h::Closure{
    kind:@h::ClosureKind::Coroutine(@h::CoroutineKind::Desugared(
      @h::CoroutineDesugaring::@flavor,@h::CoroutineSource::@source,
    )),fn_decl_span:@at,..
  })`,{h});
  check(inner,"coroutine pattern");
  const {at,flavor,source}=inner;
  for(const [n,k] of [["CoroutineDesugaring",flavor],["CoroutineSource",source]]){
    const b=scope.variant([h,n,k]);
    check(b&&b.owner===hir&&b.name===n&&b.variant===k,"coroutine arm");
    const d=hir.source().items.get(n)!;
    check(parts(d.row.slice(d.row.indexOf("{")+1,-1)).every(p=>p.length===1),"unit variant");
  }
  read.need(value,".","kind","else","{","return",";","}",";","let");
  const deletion=typeName(read.take());
  read.need("=",cx,".","tcx",".","sess",".","source_map","(",")",".","span_extend_while_whitespace","(",at,")",";",
    cx,".","tcx",".","emit_node_span_lint");
  const args=parts(read.group("("));
  read.need(";");read.done();
  check(args.length===4&&args[0].join("")===key&&args[1].join("")===arg+".hir_id"&&args[2].join("")==="fn_decl_span","emission");
  const diagnostics=new SpanDiagnostic(scope,hir,new Set(["fn_decl_span",at,deletion]));
  const literal=diagnostics.emit(args[3]),record=diagnostics.records(tail,resolve);
  const unique=[key,name,h,cx,arg,"body_id","fn_decl_span","closure","block","inner",value,at,deletion,"record",...diagnostics.diags.keys()];
  check(unique.every(n=>typeName(n)===n)&&unique.length===new Set(unique).size,"collision");
  const deps=new Set([h,"declare_lint","declare_lint_pass","Diagnostic","Subdiagnostic","Span",ctx,trait]);
  let macros:string|undefined;
  for(const u of uses){
    check(deps.delete(u.local),"imports");
    if(u.local==="Diagnostic"||u.local==="Subdiagnostic"){
      const dep=resolve.deriveType?.(u);
      check(dep&&!dep.attribute&&dep.name===u.local&&(!macros||dep.spec===macros),"derive import");
      macros=dep.spec;
    }
  }
  check(macros&&!deps.size&&def.includes("new Lint("),"dependencies");
  const path=closureView(index,hir),lint=provider(),macro=passBindings(index,owner,lint,compat),text=(s:string)=>JSON.stringify(s);
  const local=text(index.relative(scope));
  index.provide(scope,"imports",[
    "import type { Lint } from "+text(lint)+";",
    "import type { Span, Expr } from "+text(path)+";",
    "export type { Span };",
    "export { record } from "+text(compat)+";",
    "export interface "+ctx+" {",
    "    readonly tcx: {",
    "        hir_body(body: unknown): { value: Expr };",
    "        readonly sess: { source_map(): { span_extend_while_whitespace(span: Span): Span } };",
    "        emit_node_span_lint(lint: Lint, id: unknown, span: Span, diagnostic: import("+local+")."+record.name+"): void;",
    "    };",
    "}",
    "export interface "+trait+" { "+fn+"(cx: "+ctx+", expr: Expr): void }",""
  ].join("\n"));
  return [
    'import * as '+h+' from '+text(path)+';',
    'import { declare_lint, declare_lint_pass, Level } from '+text(macro)+';',
    'import { Diagnostic, Subdiagnostic } from '+text(macros)+';',
    'import { Span, '+ctx+', '+trait+', record } from '+text(index.relative(scope,"imports"))+';',
    "",...docs,def.replace("new Lint(","declare_lint("),"",...notes,
    "export class "+name+" extends declare_lint_pass("+text(name)+", ["+key+"]) implements "+trait+" {",
    "    "+fn+"("+cx+": "+ctx+", "+arg+": "+h+".Expr) {",
    "        const closure = "+h+".ExprKind.Closure("+arg+".kind);",
    "        if (!closure || closure.kind.tag !== "+h+".ClosureKind.Closure) return;",
    "        let { body: body_id, fn_decl_span } = closure;",
    "        let "+value+" = "+cx+".tcx.hir_body(body_id).value;",
    ...comments.map(t=>"        "+t),
    "        while (true) {",
    "            const block = "+h+".ExprKind.Block("+value+".kind);",
    "            if (!block || block.stmts.length || !block.expr || block.label !== null) break;",
    "            "+value+" = block.expr;",
    "        }",
    "        const inner = "+h+".ExprKind.Closure("+value+".kind);",
    "        if (!inner || !"+h+".ClosureKind.Coroutine(inner.kind, "+h+".CoroutineKind.Desugared("+
      h+".CoroutineDesugaring."+flavor+", "+h+".CoroutineSource."+source+"))) return;",
    "        const "+at+" = inner.fn_decl_span;",
    "        let "+deletion+" = "+cx+".tcx.sess.source_map().span_extend_while_whitespace("+at+");",
    "        "+cx+".tcx.emit_node_span_lint("+key+", "+arg+".hir_id, fn_decl_span, "+literal+");",
    "    }","}",...record.out,""
  ].join("\n");
}
