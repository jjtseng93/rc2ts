// Lower a late visitor over borrowed HIR expressions. The caller supplies
// the compiler context; never manufacture type information or diagnostics.
import type {RecordScope} from "./record-index";
import {unitEnum} from "./unit-enum";
import {parts,outside,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {recordFields,typeName,pathAt} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {groupEnd,rustTokens} from "./rust";
import {indent} from "./record-code";
import {shape} from "./record-repetitions";
type Value={code:string;type:string};
function need(ok:unknown,what:string):asserts ok{if(!ok)throw SyntaxError("expected "+what);}
export function signature(s:RecordScope|undefined,syntax:string){
  const pattern=rustTokens(syntax),row=s?.source().tokens;
  need(row?.some((t,i)=>t===pattern[0]&&pattern.every((v,j)=>v===row[i+j])),syntax);
}
// Discriminants come from the cfg-selected AST declaration, including
// variants the visitor does not match. Reject explicit discriminants.
export function variantTags(owner:RecordScope,name:string,alias=name){
  const d=owner.source().items.get(name);
  need(d&&d.row[d.start]==="enum",name);
  const variants=parts(d.row.slice(d.row.indexOf("{")+1,-1),true).map(row=>{
    const name=typeName(row[0]);
    need(row.length===1||(["(","{"].includes(row[1])&&groupEnd(row,1)===row.length),"variant "+name);
    return {name,docs:[]};
  });
  return unitEnum(alias,variants);
}
export abstract class Diagnostics {
  readonly diags=new Map<string,string>();
  protected output?:string;
  constructor(protected scope:RecordScope,protected hir:RecordScope){}
  protected abstract expr(row:Row,expected?:string):Value;
  protected diagnostic(row:Row,expected?:string):string{
    const id=typeName(row[0]),b=this.scope.find([id]),d=b?.owner.source().items.get(b.name);
    need(b&&b.kind==="struct"&&d&&(!expected||b.name===expected)&&d.attrs.some(a=>
      shape(a,"derive(@trait)",{trait:expected?"Subdiagnostic":"Diagnostic"})),"diagnostic record");
    const open=d.row.indexOf("{",d.start);
    need(open>=0&&groupEnd(d.row,open)===d.row.length&&row[1]==="{"&&groupEnd(row,1)===row.length,"record");
    const fields=recordFields(d.row.slice(open+1,-1),a=>["primary_span","subdiagnostic","suggestion_part","label","note","suggestion"].includes(a[0]));
    const data=recordInitializer(row.slice(2,-1),fields.keys());
    need(!data.base,"complete diagnostic");
    const types:Row=[],entries:Row=[];
    for(const {key,value,shorthand} of data.fields){
      const field=fields.get(key)!;
      need(this.scope.accessible(b.owner,field.vis),"visible field");
      const type=typeName(field.type[0]);
      const simple=["Span","Ty"].includes(type);
      const actual=b.owner.find([type]);
      need(actual&&actual.name===type,"field type");
      if(simple){
        need(type==="Span"?field.type.length===1&&actual.owner===this.hir.find(["Span"])?.owner:
          shape(field.type,"Ty<'@region>")&&actual.owner.id==="rustc_middle::ty","diagnostic leaf");
      }else{
        need(this.scope.find([value[0]])?.owner===actual.owner,"nested diagnostic");
      }
      const code=simple?this.expr(value,type).code:this.diagnostic(value,type);
      types.push(key+": "+(simple?type:value[0]));
      entries.push(shorthand?key:key+": "+code);
    }
    this.diags.set(id,"export interface "+id+" { "+types.join("; ")+" }");
    if(!expected)this.output=id;
    return "record<"+id+">({ "+entries.join(", ")+" })";
  }
}
export class Handler extends Diagnostics{
  private bound=new Map<string,string>();
  private variant?:string;
  constructor(scope:RecordScope,private lint:string,private params:Record<string,string>){

    const hir=scope.find([params.module,params.expr])?.owner;
    const cx=scope.find([params.context])?.owner;
    const tcx=cx?.find(["TyCtxt"])?.owner,ty=cx?.find(["ty","TypeckResults"])?.owner;
    need(hir&&cx&&tcx&&ty,"late context");
    super(scope,hir);
    this.bind(params.cx,"Context");this.bind(params.arg,"Expr");
    signature(hir,"pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
    signature(hir,"pub struct Ty<'hir,Unambig=()>{ #[stable_hash(ignore)] pub hir_id:HirId,pub span:Span,");
    signature(cx,"pub tcx:TyCtxt<'tcx>,");
    signature(cx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
    signature(ty,"pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>");
    signature(tcx,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a> Diagnostic<'a>,)");
    const span=scope.find(["BytePos"])?.owner;
    need(span?.id==="rustc_span"&&hir.find(["Span"])?.owner===span.find(["Span"])?.owner,"span");
    signature(span,"pub fn with_lo(self,lo:BytePos)->Span");
    signature(span,"pub fn hi(self)->BytePos");
    signature(span,"pub fn shrink_to_hi(self)->Span");
    signature(span,"pub struct BytePos(pub u32);");
    const sty=ty.find(["crate","ty","TyKind"])?.owner;
    signature(sty,"pub fn kind(self)->TyKind<'tcx>");
    signature(sty,"pub type TyKind<'tcx> = ir::TyKind<TyCtxt<'tcx>>;");
  }
  private bind(id:string,type:string){
    need(!this.bound.has(id)&&!this.scope.find([id])&&!["self","record","matchesTag","BytePos",this.lint].includes(id),"fresh binding");
    this.bound.set(typeName(id),type);
  }
  protected expr(row:Row,want?:string):Value{
    const c=new MethodSyntax(row),id=c.take();
    let code=id,type=this.bound.get(id);
    if(!type&&this.scope.find([id])?.name==="BytePos"){
      const b=this.scope.find([id]);
      need(b?.kind==="struct"&&b.owner.id==="rustc_span","position constructor");
      const n=c.group("(");
      need(n.length===1&&/^(0|[1-9][0-9]*)$/.test(n[0])&&Number(n[0])<=0xffffffff,"u32");
      code=n[0];type="BytePos";
    }
    need(type,"bound value "+id);
    while(c.accept(".")){
      const k=typeName(c.take());
      code+="."+k;
      if(c.peek()==="("){
        const args=parts(c.group("("),true);
        const method=new Map<string,[string,string?]>([
          ["Context.typeck_results",["Results"]],["Results.expr_ty",["Ty","Expr"]],
          ["Ty.kind",["TyKind"]],["Span.with_lo",["Span","BytePos"]],
          ["Span.shrink_to_hi",["Span"]],["Span.hi",["BytePos"]]
        ]).get(type+"."+k);
        need(method&&args.length===method.length-1,"typed call "+code);
        code+="("+args.map(arg=>this.expr(arg,method[1]).code).join(", ")+")";
        type=method[0];
      }else{
        type=new Map([["Expr.kind","ExprKind"],["Expr.hir_id","HirId"],["Expr.span","Span"],["HirTy.span","Span"]]).get(type+"."+k);
        need(type,"field "+code);
      }
    }
    if(c.accept("+")){
      need(type==="BytePos","position addition");
      code="BytePos("+code+" + "+this.expr(c.rest(),type).code+")";
    }else c.done();
    need(!want||want===type,want??"value");
    return {type,code};
  }
  private condition(row:Row){
    const c=new MethodSyntax(row);
    c.need("matches","!");
    need(this.scope.prelude("matches")&&!this.scope.macro(["matches"]),"matches!");
    const args=parts(c.group("("),true);c.done();
    need(args.length===2,"matches input");
    const target=this.expr(args[0],"TyKind"),patterns=new MethodSyntax(args[1]),tags:Row=[];
    do{
      const {path,end}=pathAt(patterns.rest());
      const v=this.scope.variant(path);
      need(v&&v.name==="TyKind"&&v.owner.id==="rustc_type_ir::ty_kind","type variant");
      const e=v.owner.source().items.get(v.name);
      need(e&&e.row.some((t,i)=>t===v.variant&&e.row[i+1]==="("),"tuple variant");
      tags.push(JSON.stringify(v.variant));
      for(let j=0;j<end;j++)patterns.take();
      patterns.need("(","..",")");
    }while(patterns.accept("|"));
    patterns.done();
    return "matchesTag("+target.code+".tag, "+tags.join(", ")+")";
  }
  private stmt(row:Row){
    const c=new MethodSyntax(row);
    if(c.accept("let")){
      const name=c.take();
      if(c.accept("=")){
        const value=this.expr(c.rest());
        this.bind(name,value.type);
        return "let "+name+" = "+value.code+";";
      }
      const {path,end}=pathAt(row,1),v=this.scope.variant(path);
      need(v&&v.owner===this.hir&&v.name==="ExprKind"&&!this.variant,"expression pattern");
      signature(v.owner,v.variant+"(&'hir Expr<'hir>, &'hir Ty<'hir>),");
      this.variant=v.variant;
      for(let i=2;i<end;i++)c.take();
      const bind=shape(c.group("("),"@expr,@ty");
      need(bind,"two bindings");c.need("=");
      const src=c.rest(),stop=outside(src,"else");
      const val=this.expr(src.slice(0,stop),"ExprKind");
      need(shape(src.slice(stop),"else { return }"),"diverging else");
      this.bind(bind.expr,"Expr");this.bind(bind.ty,"HirTy");
      return 'if (!("'+v.variant+'" in '+val.code+')) return;\nlet ['+bind.expr+', '+bind.ty+'] = '+val.code+"."+v.variant+";";
    }
    if(c.accept("return")){c.done();return "return;";}
    c.need(this.params.cx,".","tcx",".","emit_node_span_lint");
    const args=parts(c.group("("),true);c.done();
    need(args.length===4&&args[0].join(" ")===this.lint&&!this.output,"lint call");
    const entries=[this.lint,this.expr(args[1],"HirId").code,this.expr(args[2],"Span").code,this.diagnostic(args[3])];
    return this.params.cx+".tcx.emit_node_span_lint(\n"+indent(entries.join(",\n"))+"\n);";
  }
  block(row:Row):string{
    const out:Row=[];
    for(let i=0;i<row.length;){
      if(row[i].startsWith("//")){out.push(row[i++]);continue;}
      if(row[i]==="if"){
        const start=outside(row,"{",i+1),end=groupEnd(row,start);
        const cond=this.condition(row.slice(i+1,start)),outer=this.bound;
        this.bound=new Map(outer);
        const body=this.block(row.slice(start+1,end-1));
        this.bound=outer;
        out.push("if ("+cond+") {\n"+indent(body)+"\n}");
        i=end;
      }else{
        const end=outside(row,";",i);
        need(end<row.length,"terminated statement");
        out.push(this.stmt(row.slice(i,end)));
        i=end+1;
      }
    }
    return out.join("\n");
  }
  inputs(trait:string,fn:string,spec:string){
    need(this.variant&&this.output,"typed lint emission");
    const {module,context}=this.params;
    return `import type { Lint } from "${spec}";
interface Span { hi(): number; with_lo(lo: number): Span; shrink_to_hi(): Span }
interface Ty { kind(): { readonly tag: string } }
export namespace ${module} {
    interface Expr {
        readonly hir_id: unknown;
        readonly kind: { readonly ${this.variant}: readonly [Expr, {readonly span: Span}] } | { readonly tag: string };
        readonly span: Span;
    }
}
${[...this.diags.values()].join("\n")}
export interface ${context} {
    typeck_results(): { expr_ty(expr: ${module}.Expr): Ty };
    readonly tcx: { emit_node_span_lint(lint: Lint, id: unknown, span: Span, diagnostic: ${this.output}): void };
}
export interface ${trait} {
    name(): string;
    get_lints(): Lint[];
    ${fn}(cx: ${context}, expr: ${module}.Expr): void;
}
`;
  }
}
