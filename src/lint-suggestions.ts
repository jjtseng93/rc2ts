// HIR callbacks can delegate to generic helpers sharing the LateContext
// lifetime. Keep suggestions lazy, including span reads inside bool::then.
import {binding} from "./flow-bindings";
import {parts,outside,type Row} from "./item-syntax";
import type {Handler} from "./lint-block";
import {LateCalls} from "./lint-functions";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {numericEnum} from "./unit-enum";
import type {Use} from "./use";

type Fields=ReturnType<typeof recordFields>;
type Value={code:string;type:string};
const quote=(s:string)=>JSON.stringify(s);
function verify(scope:RecordScope,hir:RecordScope,cx:RecordScope){
  signature(hir,"pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
  signature(hir,"Cast(&'hir Expr<'hir>,&'hir Ty<'hir>),");
  signature(hir,"pub struct Ty<'hir,Unambig=()>{ #[stable_hash(ignore)] pub hir_id:HirId,pub span:Span,");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(cx,"pub fn precedence(&self,expr:&hir::Expr<'_>)->ExprPrecedence");
  signature(cx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
  signature(cx.find(["ty","TypeckResults"])?.owner,"pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>");
  signature(cx.find(["TyCtxt"])?.owner,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a> Diagnostic<'a>,)");
  const span=binding(hir,"Span","struct").owner.find(["crate","BytePos"])?.owner;
  signature(span,"pub fn to(self,end:Span)->Span");
  signature(span,"pub fn can_be_used_for_suggestions(self)->bool");
  signature(span,"pub fn shrink_to_lo(self)->Span");
  signature(span,"pub fn shrink_to_hi(self)->Span");
  const ty=binding(scope,"Ty","struct").owner;
  need(ty.id==="rustc_middle::ty"&&scope.prelude("Option")&&scope.primitive("str"),"type inputs");
  for(const method of ["is_raw_ptr","is_integral","is_usize"])signature(ty.child("sty"),"pub fn "+method+"(self)->bool");
  const b=binding(scope,"ExprPrecedence","enum"),d=b.owner.source().items.get(b.name);
  need(d&&cx.find([b.name])?.owner===b.owner&&d.row[d.start+2]==="{"&&d.attrs.some(a=>a[0]==="derive"&&a.includes("PartialOrd")),
    "unordered expression precedence");
  return {owner:b.owner,...numericEnum(b.name,d.row.slice(d.start+3,-1),b.owner.id+"::"+b.name)};
}

class Suggestions extends LateCalls {
  protected readonly methods:Record<string,Row>={
    "Context.typeck_results":["Results"],"Results.expr_ty":["Ty","Expr"],"Context.precedence":["Precedence","Expr"],
    "Ty.is_raw_ptr":["bool"],"Ty.is_integral":["bool"],"Ty.is_usize":["bool"],
    "Span.shrink_to_hi":["Span"],"Span.shrink_to_lo":["Span"],"Span.to":["Span","Span"],
    "Span.can_be_used_for_suggestions":["bool"],
  };
  protected readonly fields:Record<string,string>={"HirTy.span":"Span"};
  private readonly outputs=new Set<string>();
  private readonly used=new Set<string>();
  constructor(private ctx:RecordIndex,h:Handler,hir:RecordScope,private tags:ReturnType<typeof verify>,
    private query:string,private pass:string){
    super(ctx.scope,h.key,h.params,hir);
  }
  protected expr(row:Row,want?:string):Value{
    const lt=outside(row,"<"),literal=row.length===1?stringToken(row[0]):undefined;
    let result:Value;
    if(lt<row.length){
      const member=shape(row.slice(lt+1),"ExprPrecedence::@key");
      need(member&&this.tags.discriminants.has(member.key),"unknown precedence");
      result={code:this.expr(row.slice(0,lt),"Precedence").code+" < ExprPrecedence."+member.key,type:"bool"};
    }else if(row[0]===this.query){
      const c=new MethodSyntax(row.slice(1));
      const cx=this.expr(c.group("("),"Context");
      c.need(".","unwrap_or");
      const arg=c.group("(");
      need(arg.length===1&&stringToken(arg[0])!==undefined,"expected a static string");
      c.done();this.used.add(this.query);
      result={code:this.query+"("+cx.code+") ?? "+quote(stringToken(arg[0])!),type:"str"};
    }else if(literal!==undefined)result={code:quote(literal),type:"str"};
    else if(row[1]==="{"||row[1]==="::")result=this.literal(row);
    else return super.expr(row,want);
    need(!want||want===result.type,"expression type");
    return result;
  }
  private literal(row:Row):Value{
    const name=typeName(row[0]),tagged=row[1]==="::",member=tagged?typeName(row[2]):"",open=tagged?3:1;
    const b=binding(this.scope,name,tagged?"enum":"struct"),d=b.owner.source().items.get(name)!;
    const diag=d.attrs.some(a=>shape(a,"derive(Diagnostic)"));
    need(!this.vars.has(name)&&this.scope.accessible(b.owner,d.vis)&&(!diag||!tagged)&&
      (diag||d.attrs.some(a=>shape(a,"derive(Subdiagnostic)")))&&
      row[open]==="{"&&groupEnd(row,open)===row.length,"diagnostic input");
    const cursor=d.row.indexOf("{"),generic=d.row.slice(d.start+2,cursor);
    const lifetime=shape(generic,"<'@lt>")?.lt;
    need(!generic.length||lifetime,"diagnostic generic");
    const attr=(a:Row)=>["suggestion","multipart_suggestion","suggestion_part","subdiagnostic","primary_span"].includes(a[0]);
    const data=d.row.slice(cursor+1,-1);
    const fields:Fields|undefined=tagged?variants(data,attr).get(member)?.fields:recordFields(data,attr);
    need(fields&&!fields.has("tag"),"record fields");
    const initial=recordInitializer(row.slice(open+1,-1),fields.keys());
    need(!initial.base,"complete diagnostic");
    const types:Row=[],values:Row=[];
    if(tagged){types.push("tag: "+quote(member));values.push("tag: "+quote(member));}
    for(const {key,value,shorthand} of initial.fields){
      const f=fields.get(key)!;
      need((tagged||this.scope.accessible(b.owner,f.vis))&&!f.initial,"accessible diagnostic field");
      const t=f.type,option=shape(t,"Option<@name>")??shape(t,"Option<@name<'@lt>>",{lt:lifetime??""});
      let type:string;
      if(option){
        const id=typeName(option.name);
        need(diag&&b.owner.prelude("Option")&&this.diags.has(id)&&b.owner.find([id])?.owner===this.scope.find([id])?.owner,"optional suggestion");
        type=id+" | null";
      }else if(shape(t,"&'static str")&&b.owner.primitive("str"))type="str";
      else if(shape(t,"Ty<'@lt>",{lt:lifetime??""})&&b.owner.find(["Ty"])?.owner===this.scope.find(["Ty"])?.owner)type="Ty";
      else{
        need(shape(t,"Span")&&b.owner.find(["Span"])?.owner===this.hir.find(["Span"])?.owner,"diagnostic value");
        type="Span";
      }
      const v=this.expr(value,type);
      types.push(key+": "+(type==="str"?"string":type));values.push(shorthand?key:key+": "+v.code);
    }
    const decl="{ "+types.join("; ")+" }",prev=this.diags.get(name);
    if(!prev)this.diags.set(name,"export type "+name+" = "+decl);
    else if(!prev.includes(decl))this.diags.set(name,prev+" | "+decl);
    if(diag)this.outputs.add(name);
    return {type:name,code:"record<"+name+">({ "+values.join(", ")+" })"};
  }
  private optional(name:string,row:Row){
    const then=outside(row,"then");
    need(row[then-1]==="."&&row[then+1]==="("&&row[then+2]==="||"&&groupEnd(row,then+1)===row.length,"lazy diagnostic");
    const condition=this.expr(row.slice(0,then-1),"bool").code,body=row.slice(then+3,-1);
    if(body[0]!=="{"){
      const v=this.literal(body);
      this.bind(name,v.type+" | null");
      return "let "+name+" = "+condition+" ? "+v.code+" : null;";
    }
    need(groupEnd(body,0)===body.length,"lazy block");
    const saved=this.vars;
    this.vars=new Map(saved);
    const c=new MethodSyntax(body.slice(1,-1)),lines:Row=[];
    while(c.accept("let"))lines.push(this.letValue(c));
    c.need("match");
    const tuple=parts(c.group("("),true).map(r=>{
      need(r.length===1&&this.vars.get(r[0])==="bool","bound boolean subjects");
      return this.expr(r,"bool").code;
    }),seen=new Set<string>();
    need(tuple.length===2,"boolean pair");
    let type="";
    for(const arm of parts(c.group("{"),true)){
      const key=shape(arm.slice(0,6),"(@x,@y)=>");
      need(key&&[key.x,key.y].every(v=>v==="true"||v==="false")&&!seen.has(key.x+key.y),"boolean pattern");
      const variant=this.literal(arm.slice(6));
      need(!type||type===variant.type,"inconsistent suggestion variants");
      type=variant.type;
      const cond=tuple.map((n,i)=>([key.x,key.y][i]==="true"?"":"!")+n).join(" && ");
      lines.push((seen.size?"else ":"")+(seen.size===3?"":"if ("+cond+") ")+name+" = "+variant.code+";");
      seen.add(key.x+key.y);
    }
    c.done();need(seen.size===4,"nonexhaustive suggestion choices");
    this.vars=saved;this.bind(name,type+" | null");
    return "let "+name+": "+type+" | null = null;\nif ("+condition+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  private letValue(c:MethodSyntax){
    const name=typeName(c.take());c.need("=");
    const row=until(c,";");c.need(";");
    if(outside(row,"then")<row.length)return this.optional(name,row);
    const v=this.expr(row);this.bind(name,v.type);
    return "let "+name+" = "+v.code+";";
  }
  private branch(c:MethodSyntax):string{
    const condition=this.expr(until(c,"{"),"bool");
    let code="if ("+condition.code+") {\n"+indent(this.block(c.group("{")))+"\n}";
    if(c.accept("else"))code+=" else "+(c.accept("if")?this.branch(c):"{\n"+indent(this.block(c.group("{")))+"\n}");
    return code;
  }
  private block(row:Row){
    const c=new MethodSyntax(row),lines:Row=[],saved=this.vars;
    this.vars=new Map(saved);
    while(c.peek()){
      if(c.accept("if")){lines.push(this.branch(c));continue;}
      if(c.accept("let")){lines.push(this.letValue(c));continue;}
      const stmt=until(c,";");c.accept(";");
      if(this.signatures.has(stmt[0])){
        this.used.add(stmt[0]);lines.push(this.expr(stmt,"void").code+";");continue;
      }
      const p=new MethodSyntax(stmt);
      const cx=this.expr([p.take()],"Context");
      p.need(".","tcx",".","emit_node_span_lint");
      const args=parts(p.group("("),true);
      p.done();
      need(args.length===4&&args[0].length===1&&args[0][0]===this.lint,"lint key");
      const id=this.expr(args[1],"HirId"),span=this.expr(args[2],"Span"),diag=this.expr(args[3]);
      need(this.outputs.has(diag.type),"node diagnostic");
      lines.push(cx.code+".tcx.emit_node_span_lint("+[this.lint,id.code,span.code,diag.code].join(", ")+");");
    }
    this.vars=saved;
    return lines.join("\n");
  }
  render(c:MethodSyntax,body:Row){
    const {module,context,cx,arg}=this.params;
    while(c.accept("fn")){
      const name=typeName(c.take());
      const prior=this.scope.find([name]);
      need(!this.signatures.has(name)&&(!prior||prior.kind==="fn"&&prior.owner===this.scope)&&
        ![this.lint,this.pass,"Lint","Level","record","Some","declare_lint_pass"].includes(name),"duplicate helper");
      c.need("<","'");const lt=typeName(c.take());c.need(">");
      const types:Row=[],params:Row=[];
      this.vars.clear();
      for(const p of parts(c.group("("))){
        const t=p.slice(2),id=typeName(p[0]);
        const kind=shape(t,"&@context<'@lt>",{context,lt})?"Context":shape(t,"&'static str")?"str":
          shape(t,"Ty<'@lt>",{lt})?"Ty":shape(t,"&'@lt @module::Expr<'@lt>",{lt,module})?"Expr":
          shape(t,"&'@lt @module::Ty<'@lt>",{lt,module})?"HirTy":"";
        need(p[1]===":"&&kind,"unsupported suggestion parameter");
        this.bind(id,kind);types.push(kind);
        params.push(id+": "+(kind==="Context"?context:kind==="str"?"string":kind==="Expr"?module+".Expr":kind==="HirTy"?module+".Ty":"Ty"));
      }
      this.functions.push("","function "+name+"("+params.join(", ")+") {",indent(this.block(c.group("{"))),"}");
      this.signatures.set(name,{args:types,returns:"void"});
    }
    c.done();
    this.vars.clear();this.bind(cx,"Context");this.bind(arg,"Expr");
    const guard=new MethodSyntax(body);
    guard.need("let",module,"::","ExprKind","::","Cast","(");
    const expr=typeName(guard.take());guard.need(",");
    const ty=typeName(guard.take());guard.need(")","=",arg,".","kind","else","{","return");guard.accept(";");guard.need("}",";");
    this.bind(expr,"Expr");this.bind(ty,"HirTy");
    const lines=["if (!"+arg+".kind.Cast) return;",
      "let { expr: "+expr+", ty: "+ty+" } = "+arg+".kind.Cast;",this.block(guard.rest())];
    need(this.outputs.size&&this.used.has(this.query)&&[...this.signatures.keys()].every(k=>this.used.has(k)),"missing suggestion calls");
    return {code:lines.join("\n"),outputs:[...this.outputs].join(" | ")};
  }
}

function until(c:MethodSyntax,stop:string){
  const row=c.rest(),end=outside(row,stop);
  for(let i=0;i<end;i++)c.take();
  return row.slice(0,end);
}

export function suggestionLint(ctx:RecordIndex,compat:string,hir:RecordScope,cx:RecordScope,publish:()=>string,
  h:Handler,uses:Use[],c:MethodSyntax,native:Row){
  const {key,name,trait,params,fn}=h,{module,context}=params;
  const query=uses.filter(u=>ctx.scope.find([u.local])?.kind==="fn");
  need(query.length===1&&context==="LateContext"&&trait==="LateLintPass"&&module==="hir","late lint imports");
  const q=binding(ctx.scope,query[0].local,"fn"),dep=ctx.load(q.owner);
  const decl=q.owner.source().items.get(q.name);
  need(decl&&q.owner!==ctx.scope&&decl.vis==="pub"&&q.owner.find([context])?.owner===cx&&
    shape(decl.row.slice(decl.start,decl.row.indexOf("{")),"fn @name(@cx:&LateContext<'_>)->Option<&'static str>")&&
    dep?.includes("export function "+q.name+"(")&&dep.includes(": LateContextBase): Option<string> {"),"expected translated crate query");
  const tags=verify(ctx.scope,hir,cx),t=new Suggestions(ctx,h,hir,tags,q.name,h.name);
  const {code,outputs}=t.render(c,h.body);
  const types=[module,context,trait,"Ty",...t.diags.keys()];
  const allowed=new Set([...types,q.name,"ExprPrecedence","declare_lint","declare_lint_pass"]);
  need(allowed.size===uses.length&&uses.every(u=>allowed.has(u.local)),"unverified diagnostic imports");
  const helper=ctx.link(q.owner),lint=publish();
  const spec=ctx.provide(tags.owner,"ExprPrecedence",tags.ts);
  const inputs=ctx.inputs(ctx.scope,[
    'import type { Lint } from '+quote(lint)+';',
    'import type { ExprPrecedence } from '+quote(spec)+';',
    'import type { '+q.name+' } from '+quote(helper)+';',
    'export interface Ty { is_usize(): boolean; is_raw_ptr(): boolean; is_integral(): boolean }',
    'interface Span { shrink_to_lo(): Span; shrink_to_hi(): Span; to(end: Span): Span; can_be_used_for_suggestions(): boolean }',
    'export namespace hir {',
    '    interface Expr { readonly kind: { readonly Cast: { expr: Expr; ty: Ty } | null }; readonly hir_id: unknown; readonly span: Span }',
    '    interface Ty { readonly span: Span }',
    '}',
    'export interface LateContext {',
    '    typeck_results(): { expr_ty(e: hir.Expr): Ty };',
    '    precedence(e: hir.Expr): ExprPrecedence;',
    '    readonly tcx: Parameters<typeof '+q.name+'>[0]["tcx"] & {',
    '        emit_node_span_lint(lint: Lint, id: unknown, span: Span, diag: '+outputs+'): void;',
    '    };',
    '}',
    'export interface LateLintPass { name(): string; get_lints(): Lint[]; '+fn+'(cx: LateContext, expr: hir.Expr): void }',
    ...[...t.diags.values()].map(d=>d+";"),""
  ].join("\n"));
  return [
    'import { ExprPrecedence } from '+quote(spec)+';',
    'import { Lint, Level } from '+quote(lint)+';',
    'import { '+["declare_lint_pass","record",...native].join(", ")+' } from '+quote(compat)+';',
    'import type { '+types.join(", ")+' } from '+quote(inputs)+';',
    'import { '+q.name+' } from '+quote(helper)+';',
    "",...h.docs,h.def,"",...h.notes,
    "export class "+name+" extends declare_lint_pass<Lint> implements "+trait+" {",
    "    constructor() { super("+quote(name)+", ["+key+"]); }",
    "    "+fn+"("+params.cx+": "+context+", "+params.arg+": "+module+".Expr) {",
    indent(indent(code)),"    }","}",...t.functions,""
  ].join("\n");
}
