// Late lint pattern walkers. Keep the traversal on the borrowed Pat input:
// it owns the descent order and invokes the closure once for each child.
import {multispan} from "./diagnostic-state";
import {binding} from "./flow-bindings";
import {outside,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {tupleInputs} from "./lint-local";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {numericEnum} from "./unit-enum";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);
export function symbolTable(c:MethodSyntax){
  c.need("const");
  const name=typeName(c.take());
  c.need(":","[","Symbol",";");
  const n=c.take();c.need("]","=");
  const ids=parts(c.group("[")).map(row=>{
    const b=shape(row,"rustc_span::sym::@key");
    need(b,"expected symbol");return typeName(b.key);
  });
  need(ids.length&&String(ids.length)===n,"wrong symbol array length");c.need(";");
  return {name,ids};
}

function verify(scope:RecordScope,hir:RecordScope,cx:RecordScope){
  signature(hir,"pub pat:&'hir Pat<'hir>,");
  signature(hir,"pub init:Option<&'hir Expr<'hir>>,");
  signature(hir,"pub span:Span,pub source:LocalSource,");
  signature(hir,"pub kind:PatKind<'hir>,pub span:Span,");
  signature(hir,"pub fn walk_always(&self,mut it:impl FnMut(&Pat<'_>))");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(cx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
  signature(cx,"pub fn typing_env(&self)->TypingEnv<'tcx>");
  signature(cx.find(["ty","TypeckResults"])?.owner,"pub fn pat_ty(&self,pat:&hir::Pat<'_>)->Ty<'tcx>");
  signature(cx.find(["TyCtxt"])?.owner,"pub fn is_diagnostic_item(self,name:Symbol,did:DefId)->bool");
  const ty=cx.find(["ty","Ty"])?.owner,sty=ty?.child("sty");
  need(ty&&scope.find(["ty","Ty"])?.owner===ty,"type module");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty?.find(["ir","TyKind"])?.owner,"Adt(I::AdtDef,I::GenericArgs)");
  signature(ty.child("adt"),"pub fn did(self)->DefId");
  signature(ty.child("generic_args"),"pub fn type_at(&self,i:usize)->Ty<'tcx>");
  signature(ty.child("util"),"pub fn needs_drop(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->bool");
  const span=binding(hir,"Span","struct").owner.find(["crate","BytePos"])?.owner;
  signature(span,"pub fn find_ancestor_inside(mut self,outer:Span)->Option<Span>");
  signature(span,"pub fn until(self,end:Span)->Span");
  signature(span,"pub fn shrink_to_hi(self)->Span");
  const d=hir.source().items.get("LocalSource");
  need(d&&d.row[d.start]==="enum"&&d.row[d.start+2]==="{"&&scope.find(["rustc_hir","LocalSource"])?.owner===hir,"local source");
  return numericEnum("LocalSource",d.row.slice(d.start+3,-1),hir.id+"::LocalSource");
}

type Pass={name:string;trait:string;keys:Row;statics:{docs:Row;def:string}[];notes:Row;fn:string;params:Capture;body:Row};

// Compile the closure as sequential statements. Bindings introduced by
// match arms never escape them. A nullable initializer cannot be used to
// suggest a drop range if the initializer belongs to a nested pattern.
class Walker{
  readonly variables=new Set<string>(["matches","sym","hir","record","Option","MultiSpan","rustc_hir"]);
  readonly tests=new Set<string>();
  readonly symbols=new Set<string>();
  readonly cases=new Map<string,string>();
  readonly a:Capture;
  private lines:Row=[];
  private comments=new Map<number,Row>();
  constructor(readonly pass:Pass,readonly scope:RecordScope,readonly table:ReturnType<typeof symbolTable>){
    this.a={...pass.params,table:table.name};
    for(const n of [table.name,...pass.keys])this.variables.add(n);
    let n=0;
    for(const t of pass.body){
      if(t.startsWith("//")){
        const lines=this.comments.get(n)??[];
        lines.push(t);this.comments.set(n,lines);
      }else n++;
    }
  }
  flush(c:MethodSyntax){
    for(const [n,lines] of this.comments)if(n>c.row.length-c.rest().length)break;else{
      this.lines.push(...lines);this.comments.delete(n);
    }
  }
  add(line:string){this.lines.push(substitute(line,this.a));}
  bind(...keys:Row){
    for(const key of keys){
      const name=typeName(this.a[key]);
      need(!this.variables.has(name)&&(!this.scope.find([name])||this.scope.find([name])?.kind==="mod"),"duplicate binding "+name);
      this.variables.add(name);
    }
  }
  // ADT queries take either a single diagnostic symbol or a slice.
  // Accept any number of guards, preserving their evaluation order.
  private predicates(c:MethodSyntax){
    const a=this.a,sources=new Set([a.ty]);
    let used=false;
    while(c.peek()==="let"){
      const r=c.rest(),i=outside(r,";");
      if(i===r.length||!["match","matches"].includes(r[3]))break;
      this.flush(c);
      const rhs=r.slice(3,i),name=typeName(r[1]);
      need(r[2]==="="&&!this.variables.has(name),"query binding");
      this.variables.add(name);
      const peel=shape(rhs,`match @input.kind(){
        ty::Adt(@adt,@args) if @cx.tcx.is_diagnostic_item(sym::@unwrap,@adt.did())=>{@args.type_at(0)}
        _=>@input,
      }`,{...a});
      if(peel){
        need(sources.has(peel.input),"non-type argument");
        for(const k of ["adt","args"]){
          const id=typeName(peel[k]);
          need(!this.variables.has(id),"shadowed ADT binding");this.variables.add(id);
        }
        const aliases=["adt","args"].map(k=>k===peel[k]?k:k+": "+peel[k]);
        this.lines.push(substitute(`let ${name};
let { ${aliases.join(", ")} } = @input.kind();
if (@adt && @args && @cx.tcx.is_diagnostic_item(sym.@unwrap, @adt.did())) {
    ${name} = @args.type_at(0);
} else ${name} = @input;`,peel));
        this.symbols.add(peel.unwrap);
        sources.add(name);
      }else{
        const list=shape(rhs,`match @input.kind(){
          ty::Adt(@item,_)=>@table.iter().any(|@symbol| @cx.tcx.is_diagnostic_item(*@symbol,@item.did())),
          _=>false,
        }`,{...a});
        const match=list??shape(rhs,"matches!(@input.kind(),ty::Adt(@item,_) if @cx.tcx.is_diagnostic_item(sym::@test,@item.did()))",{...a});
        need(match&&sources.has(match.input)&&![a.cx,"sym"].includes(match.item),"ADT predicate");
        if(list){need(![list.item,a.cx].includes(list.symbol),"predicate binding");used=true;}
        else this.symbols.add(match.test);
        const predicate=list?"@table.some(@symbol => @cx.tcx.is_diagnostic_item(@symbol, @item.did()))":
          "@cx.tcx.is_diagnostic_item(sym.@test, @item.did())";
        this.lines.push(substitute("let "+name+" = Option(@input.kind().adt).is_some_and(@item => "+predicate+");",match));
        this.tests.add(name);
      }
      c.need(...r.slice(0,i),";");
    }
    need(used,"unused symbol array");
  }
  render(){
    const a=this.a;
    const c=new MethodSyntax(this.pass.body.filter(t=>!t.startsWith("//")));
    const outer:Row=[];
    const statement=(p:string)=>{
      const row=c.rest(),i=outside(row,";");
      requireShape(row.slice(0,i),p,a);c.need(...row.slice(0,i),";");
    };
    const guard=(p:string,ts:string)=>{
      const row=c.rest(),i=row.indexOf("{");
      requireShape(row.slice(0,i),"if "+p,a);c.need(...row.slice(0,i),"{","return",";","}");
      this.add("if ("+ts+") return;");
    };
    this.flush(c);
    guard("matches!(@arg.source,rustc_hir::LocalSource::@skip)","matches(@arg.source, rustc_hir.LocalSource.@skip)");
    this.flush(c);statement("let mut @first=true");this.add("let @first = true;");
    this.flush(c);
    c.need(a.arg,".","pat",".","walk_always","(","|");
    a.pat=c.take();c.need("|","{");this.add("@arg.pat.walk_always(@pat => {");
    outer.push(...this.lines.splice(0));
    statement("let @root=@first");this.add("let @root = @first;");
    statement("@first=false");this.add("@first = false;");
    guard("!matches!(@pat.kind,@module::PatKind::@unit)","!matches(@pat.kind.tag, @module.PatKind.@unit)");
    this.flush(c);statement("let @ty=@cx.typeck_results().pat_ty(@pat)");this.add("let @ty = @cx.typeck_results().pat_ty(@pat);");
    this.flush(c);
    guard("!@ty.needs_drop(@cx.tcx,@cx.typing_env())","!@ty.needs_drop(@cx.tcx, @cx.typing_env())");
    this.flush(c);
    this.bind("cx","arg","first","pat","root","ty");
    this.predicates(c);
    statement("let @init=@root.then_some(@arg.init).flatten().and_then(|@initializer| @initializer.span.find_ancestor_inside(@arg.span))");
    this.add("let @init = @root ? @arg.init?.span.find_ancestor_inside(@arg.span) ?? null : null;");
    const row=c.rest(),i=row.indexOf("{");
    requireShape(row.slice(0,i),"let @sub=@record",a);c.need(...row.slice(0,i),"{");
    const fields=parts(c.rest().slice(0,c.rest().indexOf("}")));
    need(fields.length===3,"diagnostic fields");
    requireShape(fields[0],"@spanField:@pat.span",a);
    requireShape(fields[1],"@rangeField:@init.map(|@begin|(@arg.span.until(@begin),@begin.shrink_to_hi()))",a);
    requireShape(fields[2],"@flagField:matches!(@arg.source,rustc_hir::LocalSource::@source)",a);
    this.add("let @begin = @init;");
    this.add("let @sub = record<@record>({");this.add("    @spanField: @pat.span,");
    c.need(...fields[0],",");this.flush(c);
    this.add("    @rangeField: @begin ? [@arg.span.until(@begin), @begin.shrink_to_hi()] : null,");
    this.add("    @flagField: matches(@arg.source, rustc_hir.LocalSource.@source),");this.add("});");
    c.need(...fields[1],",",...fields[2],",","}",";");
    this.bind("init","begin","sub");
    this.branches(c);
    c.need("}",")",";");c.done();this.flush(c);
    return [...outer,indent(this.lines.join("\n")),"});"].join("\n");
  }
  private branches(c:MethodSyntax){
    const a=this.a,remaining=new Set(this.pass.keys);
    let first=true;
    do{
      c.need("if");const flag=typeName(c.take());
      need(this.tests.has(flag)||flag===a.init,"unsupported lint condition");
      if(flag===a.init)c.need(".","is_some","(",")");
      this.add((first?"":"else ")+"if ("+flag+(flag===a.init?" !== null":"")+") {");first=false;
      c.need("{");
      let span=a.arg+".span";
      if(c.accept("let")){
        span=typeName(c.take());
        need(!this.variables.has(span),"shadowed variable");
        c.need("=","MultiSpan","::","from_span","(",a.pat,".","span",")",";");
        this.add("    let "+span+" = MultiSpan.from_span(@pat.span);");
      }
      c.need(a.cx,".","emit_span_lint");
      const p=parts(c.group("("),true);
      need(p.length===3&&p[0].length===1&&remaining.delete(p[0][0])&&shape(p[1],span),"span lint arguments");
      const arg=p[2],pat=arg.includes(":");
      const b:Capture={...a};
      requireShape(arg,"@diag::@tag{@sub"+(pat?",pat:@pat.span":"")+"}",b);
      a.diag=b.diag;
      this.cases.set(typeName(b.tag),pat?"pat: Span; ":"");
      this.add("    @cx.emit_span_lint("+p[0][0]+", "+span+", record<@diag>({ tag: "+quote(b.tag)+", @sub"+(pat?", pat: @pat.span":"")+" }));");
      c.need(";");this.flush(c);c.need("}");this.add("}");
    }while(c.accept("else"));
    need(!remaining.size,"unobserved lint");
  }
  diagnostics(){
    const a=this.a,record=binding(this.scope,a.record,"struct"),diag=binding(this.scope,a.diag,"enum");
    const d=diag.owner.source().items.get(a.diag)!,s=record.owner.source().items.get(a.record)!;
    need(record.owner===diag.owner&&d.attrs.some(t=>shape(t,"derive(Diagnostic)"))&&
      this.scope.accessible(diag.owner,d.vis)&&this.scope.accessible(record.owner,s.vis),"diagnostic visibility or derive");
    signature(record.owner,"impl Subdiagnostic for "+a.record);
    const fields=recordFields(s.row.slice(s.start+3,-1));
    for(const [id,type] of [[a.spanField,"Span"],[a.rangeField,"Option<(Span,Span)>"],[a.flagField,"bool"]]){
      const field=fields.get(id);
      need(field&&shape(field.type,type)&&this.scope.accessible(record.owner,field.vis),"subdiagnostic field");
    }
    need(fields.size===3,"missing subdiagnostic fields");
    const tags=variants(d.row.slice(d.start+3,-1),t=>["diag","label","subdiagnostic"].includes(t[0]));
    for(const [name,pat] of this.cases){
      const f=tags.get(name)?.fields;
      need(f&&f.size===(pat?2:1)&&shape(f.get(a.sub)?.type??[],a.record)&&(!pat||shape(f.get("pat")?.type??[],"Span")),"invalid diagnostic");
    }
    return substitute("export interface @record { @spanField: Span; @rangeField: readonly [Span, Span] | null; @flagField: boolean }\n"+
      "export type @diag = "+[...this.cases].map(([tag,pat])=>"{ tag: "+quote(tag)+"; "+pat+"@sub: @record }").join(" | ")+";",a);
  }
}

export function patternLint(ctx:RecordIndex,compat:string,hir:RecordScope,cx:RecordScope,publish:()=>string,h:Pass,
  table:ReturnType<typeof symbolTable>,uses:Use[]){
  const scope=ctx.scope,source=verify(scope,hir,cx);
  const visitor=new Walker(h,scope,table),body=visitor.render(),a=visitor.a;
  const diags=visitor.diagnostics();
  const pat=hir.source().items.get("PatKind")!.row;
  const allowed=new Set([h.trait,a.module,a.context,a.record,a.diag,"LintContext","ty","Symbol","sym","declare_lint","declare_lint_pass","MultiSpan"]);
  need(allowed.size===uses.length&&uses.every(u=>allowed.has(u.local))&&
    source.discriminants.has(a.skip)&&source.discriminants.has(a.source)&&
    scope.variant([a.module,"PatKind",a.unit])?.owner===hir&&
    parts(pat.slice(pat.indexOf("{")+1,-1),true).some(r=>r.length===1&&r[0]===a.unit)&&scope.prelude("matches")&&!scope.macro(["matches"]),"pattern walker imports");
  const syms=[...new Set([...visitor.symbols,...table.ids])].map(id=>{
    const b=scope.find(["sym",id]);
    need(b?.symbolValue!==undefined&&scope.find(["rustc_span","sym",id])?.symbolValue===b.symbolValue,"unknown symbol "+id);
    return typeName(id)+": "+quote(b.symbolValue);
  });
  const s=binding(scope,"MultiSpan","struct").owner;
  need(binding(s,"Span","struct").owner===binding(hir,"Span","struct").owner&&scope.find(["Symbol"])?.symbolType,"incompatible span");
  const span=ctx.typeImport(s,["rustc_span","Span"],true);
  const labels=multispan(ctx,s,span),lint=publish(),pattern=tupleInputs(ctx,hir),local=ctx.provide(hir,"LocalSource",source.ts);
  const inputs=ctx.provide(scope,"imports",[
    'import type { Lint } from '+quote(lint)+';',
    'import type { MultiSpan } from '+quote(labels)+';',
    'import type { Span as Raw } from '+quote(span)+';',
    'import { LocalSource as Source } from '+quote(local)+';',
    'import { PatKind as Pattern } from '+quote(pattern)+';',
    'export { Lint, Level } from '+quote(lint)+';',
    'export { declare_lint_pass, Symbol, record, matchesTag as matches, Option } from '+quote(compat)+';',
    'export const sym = { '+syms.join(", ")+' };',
    'export const rustc_span = { sym };',
    'export interface Span extends Raw {',
    '    until(other: Span): Span;',
    '    shrink_to_hi(): Span;',
    '    find_ancestor_inside(other: Span): Span | null;',
    '}',
    'export namespace '+a.module+' {',
    '    export const LocalSource = Source;',
    '    export const PatKind = Pattern;',
    '    export interface Pat { kind: { tag: Pattern }; span: Span; walk_always(cb: (pat: Pat) => void): void }',
    '    export interface LetStmt { pat: Pat; init: { span: Span } | null; span: Span; source: Source }',
    '}',
    'export { '+a.module+' as rustc_hir };',
    'interface Tctx { is_diagnostic_item(name: string, id: unknown): boolean }',
    'interface Ty {',
    '    needs_drop(tcx: Tctx, env: unknown): boolean;',
    '    kind(): { adt: { did(): unknown }; args: { type_at(i: number): Ty } } | { adt: null; args: null };',
    '}',diags,
    'export interface '+a.context+' {',
    '    tcx: Tctx;',
    '    typing_env(): unknown;',
    '    typeck_results(): { pat_ty(pat: '+a.module+'.Pat): Ty };',
    '    emit_span_lint(lint: Lint, span: Span | MultiSpan, diag: '+a.diag+'): void;',
    '}',
    'export interface '+h.trait+' { '+h.fn+'(cx: '+a.context+', local: '+a.module+'.LetStmt): void }',''
  ].join("\n"));
  const names=[a.module,"declare_lint_pass","Lint","Level","Symbol","sym",a.diag,a.record,a.context,h.trait,"record","matches","Option","rustc_span","rustc_hir"];
  return [
    'import { MultiSpan } from '+quote(labels)+';',
    'import { '+names.join(", ")+' } from '+quote(inputs)+';',"",
    ...h.statics.flatMap(s=>[...s.docs,s.def,""]),...h.notes,
    "const "+table.name+": readonly Symbol[] = ["+table.ids.map(id=>"rustc_span.sym."+id).join(", ")+"];","",
    "export class "+h.name+" extends declare_lint_pass<Lint> implements "+h.trait+" {",
    "    constructor() { super("+quote(h.name)+", ["+h.keys.join(", ")+"]); }",
    "    "+h.fn+"("+a.cx+": "+a.context+", "+a.arg+": "+a.module+".LetStmt) {",
    indent(indent(body)),"    }","}",""
  ].join("\n");
}
