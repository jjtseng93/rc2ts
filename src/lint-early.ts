// Visit borrowed AST expressions before lowering. Pattern bindings are
// local to the branch where the payload was checked.
import {groupEnd} from "./rust";
import {unitEnum} from "./unit-enum";
import type {RecordIndex,RecordScope} from "./record-index";
import {Diagnostics,signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {shape,type Capture} from "./record-repetitions";

function expect(ok:unknown,why:string):asserts ok{
  if(!ok)throw SyntaxError("invalid AST "+why);
}
// Discriminants come from the cfg-selected AST declaration, including
// variants the visitor does not match. Reject explicit discriminants.
function tags(owner:RecordScope,name:string){
  const d=owner.source().items.get(name);
  expect(d&&d.row[d.start]==="enum",name);
  const variants=parts(d.row.slice(d.row.indexOf("{")+1,-1),true).map(row=>{
    const name=typeName(row[0]);
    expect(row.length===1||(["(","{"].includes(row[1])&&groupEnd(row,1)===row.length),"variant "+name);
    return {name,docs:[]};
  });
  return unitEnum(name,variants);
}
type Kind="Expr"|"bool"|"Lit"|"Context";
type Local={kind:Kind;mutable:boolean};
export class EarlyBody extends Diagnostics {
  private vars=new Map<string,Local>();
  private tokens:RecordScope;
  astSpec="";
  constructor(scope:RecordScope,private lint:string,private params:Capture,ast:RecordScope){
    super(scope,ast);
    const token=ast.find(["token","Lit"])?.owner,span=scope.find(["rustc_span","Span"]);
    expect(token?.id==="rustc_ast::token"&&ast.id==="rustc_ast::ast","token module");
    this.tokens=token;
    signature(ast,"pub struct Expr { pub id:NodeId,pub kind:ExprKind,pub span:Span,");
    signature(ast,"Unary(UnOp,Box<Expr>),");
    signature(ast,"MethodCall(Box<MethodCall>),");
    signature(ast,"pub struct MethodCall { pub seg:PathSegment,pub receiver:Box<Expr>,");
    signature(ast,"Lit(token::Lit),");
    signature(token,"pub struct Lit { pub kind:LitKind,");
    expect(span&&span.owner===ast.find(["Span"])?.owner,"span type");
    const root=span.owner.find(["crate","BytePos"])?.owner;
    for(const method of ["shrink_to_lo","shrink_to_hi"])signature(root,"pub fn "+method+"(self)->Span");
    this.bind(params.cx,"Context");
    this.bind(params.arg,"Expr");
  }
  publish(index:RecordIndex){
    // Give each tagged node the same layout. Unused payloads are null,
    // so a long receiver chain does not force dynamic object accesses.
    const ast=this.hir,token=this.tokens;
    this.astSpec=index.provide(ast,"ExprKind.tags",[
      tags(token,"LitKind"),tags(ast,"UnOp"),tags(ast,"ExprKind"),
      "export interface Span { shrink_to_lo(): Span; shrink_to_hi(): Span }",
      "export interface MethodCall { readonly receiver: Expr }",
      "type Kind<T extends ExprKind, O=null, A=null, C=null, L=null> = {",
      "    readonly tag: T; readonly op: O; readonly operand: A; readonly call: C; readonly literal: L",
      "};",
      "export interface Expr { readonly span: Span; readonly kind:",
      "    | Kind<ExprKind.Unary, UnOp, Expr>",
      "    | Kind<ExprKind.MethodCall, null, null, MethodCall>",
      "    | Kind<ExprKind.Lit, null, null, null, { readonly kind: LitKind }>",
      "    | Kind<Exclude<ExprKind, ExprKind.Unary | ExprKind.MethodCall | ExprKind.Lit>>",
      "}", ""
    ].join("\n"));
  }
  private bind(id:string,kind:Kind,mutable=false){
    const name=typeName(id);
    expect(!this.vars.has(name)&&!this.scope.find([name])&&name!=="record"&&name!==this.lint,"binding "+name);
    this.vars.set(name,{kind,mutable});
    return name;
  }
  private get(c:MethodSyntax,kind:Kind){
    const name=c.take();
    expect(this.vars.get(name)?.kind===kind,"expected "+kind+" "+name);
    return name;
  }
  private variant(c:MethodSyntax,expected:string){
    const id=c.take();c.need("::");const key=typeName(c.take());
    const owner=expected==="LitKind"?this.tokens:this.hir;
    const v=this.scope.variant([id,key]);
    expect(id===expected&&v&&v.owner===owner&&v.name===expected&&v.variant===key,"variant "+id+"::"+key);
    if(expected!=="ExprKind"){
      const row=owner.source().items.get(expected)!.row;
      const i=row.indexOf("{");
      expect(parts(row.slice(i+1,-1),true).some(r=>r.length===1&&r[0]===key),"unit "+key);
    }
    return key;
  }
  private borrowed(c:MethodSyntax,kind:"Expr"|"Lit"){
    c.need("&");
    const name=this.get(c,kind);
    c.need(".","kind");
    return name+".kind";
  }
  protected expr(row:Row,want?:string){
    const c=new MethodSyntax(row);
    expect(want==="Span","diagnostic span");
    let code=this.get(c,"Expr")+".span";c.need(".","span");
    if(c.accept(".")){
      const method=c.take();
      expect(["shrink_to_hi","shrink_to_lo"].includes(method),"span accessor");
      c.need("(",")");code+="."+method+"()";
    }
    c.done();
    return {code,type:"Span"};
  }
  private letBinding(c:MethodSyntax){
    if(c.accept("mut")){
      const id=c.take();c.need("=");
      const literal=["true","false"].includes(c.peek());
      const value=literal?c.take():this.get(c,"Expr");
      c.need(";");
      return "let "+this.bind(id,literal?"bool":"Expr",true)+" = "+value+";";
    }
    const variant=this.variant(c,"ExprKind");
    expect(variant==="Unary","unary pattern");
    const p=new MethodSyntax(c.group("(")),op=this.variant(p,"UnOp");
    p.need(",");const id=p.take();p.done();
    c.need("=");const kind=this.borrowed(c,"Expr");
    c.need("else","{","return",";","}",";");
    return "if ("+kind+".tag !== ExprKind."+variant+" || "+kind+".op !== UnOp."+op+") return;\nlet "+this.bind(id,"Expr")+" = "+kind+".operand;";
  }
  private loop(c:MethodSyntax){
    c.need("let");const variant=this.variant(c,"ExprKind");
    expect(variant==="MethodCall","receiver walk");
    const a=new MethodSyntax(c.group("(")),patName=a.take(),b=this.scope.find([patName]);
    expect(b?.name==="MethodCall"&&patName===b.name&&b.owner===this.hir,"method record");
    const pat=a.group("{");a.done();
    const fields=shape(pat,"@receiver, ..");
    expect(fields?.receiver==="receiver","receiver field");
    c.need("=");const kind=this.borrowed(c,"Expr");
    const inner=new MethodSyntax(c.group("{")),saved=this.vars;
    this.vars=new Map(saved);
    const id=this.bind(fields.receiver,"Expr");
    const lines=["let { "+id+" }: MethodCall = "+kind+".call;"];
    let moves=false;
    while(inner.peek()){
      const name=inner.take(),v=this.vars.get(name);
      expect(v?.mutable,"mutable place");inner.need("=");
      const value=v.kind==="Expr"?this.get(inner,"Expr"):inner.take();
      if(v.kind==="bool")expect(["true","false"].includes(value),"boolean");
      if(name+".kind"===kind){expect(!moves&&value===id,"step");moves=true;}
      lines.push(name+" = "+value+";");inner.need(";");
    }
    expect(moves,"loop progress");this.vars=saved;
    return "while ("+kind+".tag === ExprKind."+variant+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  private branch(c:MethodSyntax){
    const tests:Row=[],saved=this.vars;this.vars=new Map(saved);
    do{
      if(!c.accept("let")){tests.push(this.get(c,"bool"));continue;}
      const id=c.peek();
      if(this.scope.find([id])?.name==="ExprKind"){
        const key=this.variant(c,"ExprKind");
        expect(key==="Lit","literal pattern");
        const vars=c.group("(");expect(vars.length===1,"literal binding");
        c.need("=");const kind=this.borrowed(c,"Expr");
        tests.push(kind+".tag === ExprKind."+key);
        this.bind(vars[0],"Lit");
        // The binding aliases a field and is consumed only by the next guard.
        c.need("&&","let");
        const options:Row=[];
        do{options.push(kind+".literal.kind === LitKind."+this.variant(c,"LitKind"));}while(c.accept("|"));
        c.need("=","&",vars[0],".","kind");
        tests.push("("+options.join(" || ")+")");
      }else throw SyntaxError("unsupported AST binding");
    }while(c.accept("&&"));
    const inner=new MethodSyntax(c.group("{"));
    inner.need(this.params.cx,".","emit_span_lint");
    const args=parts(inner.group("("),true);inner.need(";");inner.done();
    expect(args.length===3&&args[0].length===1&&args[0][0]===this.lint,"lint argument");
    const op=this.params.cx+".emit_span_lint("+this.lint+", "+this.expr(args[1],"Span").code+", "+this.diagnostic(args[2])+");";
    this.vars=saved;
    return "if ("+tests.join(" && ")+") {\n"+indent(op)+"\n}";
  }
  block(row:Row){
    const c=new MethodSyntax(row),out:Row=[];
    while(c.peek()){
      if(c.peek().startsWith("//"))out.push(c.take());
      else if(c.accept("let"))out.push(this.letBinding(c));
      else if(c.accept("while"))out.push(this.loop(c));
      else if(c.accept("if")&&!this.output)out.push(this.branch(c));
      else throw SyntaxError("invalid AST statement "+c.peek());
    }
    expect(this.output,"diagnostic call");
    return out.join("\n");
  }
  inputs(trait:string,fn:string,spec:string){
    const {context,expr}=this.params;
    return 'import type { Lint } from '+JSON.stringify(spec)+';\n'+
      'import type { Span, '+expr+' } from '+JSON.stringify(this.astSpec)+';\n'+
      [...this.diags.values()].join("\n")+'\nexport interface '+context+' { emit_span_lint(lint: Lint, span: Span, diagnostic: '+this.output+'): void }\n'+
      'export interface '+trait+' { name(): string; get_lints(): Lint[]; '+fn+'(cx: '+context+', expr: '+expr+'): void }\n';
  }
}
