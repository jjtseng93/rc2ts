// Late HIR callbacks can delegate diagnostics to ordinary local functions.
// Check the arguments at every call site before rendering helper bodies.
import {type RecordScope} from "./record-index";
import {Diagnostics,signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {typeName,pathAt} from "./record-fields";
import {outside,parts,type Row} from "./item-syntax";
import type {Capture} from "./record-repetitions";
import {indent} from "./record-code";

function expect(ok:unknown,why:string):asserts ok{
  if(!ok)throw SyntaxError("invalid lint function "+why);
}
export type Helper={docs:Row;name:string;args:Row;returns:string;body:Row};
export function helpers(c:MethodSyntax){
  const result:Helper[]=[];
  while(c.peek()==="fn"||c.peek()?.startsWith("//")){
    const docs:Row=[];
    while(c.peek()?.startsWith("//"))docs.push(c.take());
    c.need("fn");
    const name=typeName(c.take()),args=c.group("(");
    const explicit=c.accept("->"),returns=explicit?c.take():"void";
    expect(!explicit||returns==="bool","result");
    result.push({docs,name,args,returns,body:c.group("{")});
  }
  return result;
}
type Value={code:string;type:string};
export abstract class LateCalls extends Diagnostics{
  readonly modules=new Map<string,Map<string,string>>();
  readonly functions:Row=[];
  protected vars=new Map<string,string>();
  protected signatures=new Map<string,{args:Row;returns:string}>();
  protected bind(name:string,type:string){
    expect(!this.vars.has(name)&&!this.scope.find([name])&&!this.signatures.has(name)&&
      !["self","record","declare_lint_pass","Option",this.lint].includes(name),"binding");
    this.vars.set(typeName(name),type);
  }
  constructor(scope:RecordScope,protected lint:string,protected params:Capture,hir:RecordScope){
    super(scope,hir);
  }
  protected abstract readonly methods:Record<string,Row>;
  protected readonly fields:Record<string,string>={};
  readonly runtime=new Set<string>();
  protected symbol(path:Row){
    const binding=this.scope.find(path);
    expect(path.length===2&&binding?.symbolValue!==undefined,"symbol");
    const names=this.modules.get(path[0])??new Map<string,string>();
    names.set(path[1],binding.symbolValue);
    this.modules.set(path[0],names);
    return path.join(".");
  }
  private call(args:Row,types:Row){
    const expressions=args.length?parts(args,true):[];
    expect(expressions.length===types.length,"call arity");
    return "("+expressions.map((r,i)=>this.expr(r,types[i]).code).join(", ")+")";
  }
  protected expr(row:Row,want?:string):Value{
    const v=this.evaluate(row);
    expect(!want||v.type===want,want??"type");
    return v;
  }
  private evaluate(row:Row):Value{
    for(const op of ["||","&&","!="]){
      const i=outside(row,op);
      if(i<row.length){
        const type=op==="!="?"Symbol":"bool";
        const join=op==="||"?"\n    || ":op==="!="?" !== ":" && ";
        return {type:"bool",code:this.expr(row.slice(0,i),type).code+join+this.expr(row.slice(i+1),type).code};
      }
    }
    if(row.length===3&&row[1]==="::")return {code:this.symbol([row[0],row[2]]),type:"Symbol"};
    if(row[0]==="("){
      const c=new MethodSyntax(row),value=this.expr(c.group("("));
      c.done();return {code:"("+value.code+")",type:value.type};
    }
    if(row[0]==="!")return {type:"bool",code:"!"+this.expr(row.slice(1),"bool").code};
    const c=new MethodSyntax(row),id=c.take(),fn=this.signatures.get(id);
    if(fn){
      const code=id+this.call(c.group("("),fn.args);
      c.done();return {type:fn.returns,code};
    }
    let type:string=this.vars.get(id)??"",code=id;
    expect(type,"local "+id);
    while(c.peek()){
      if(type==="Expr[]"&&c.peek()==="["){
        const index=c.group("[");
        expect(index.length===1&&Number.isSafeInteger(Number(index[0]))&&/^(0|[1-9][0-9]*)$/.test(index[0]),"array index");
        code+="["+index[0]+"]";type="Expr";continue;
      }
      c.need(".");
      const key=c.take(),op=type+"."+key,receiver=code;
      code+="."+key;
      if(op==="Expr.hir_id")type="HirId";
      else if(op==="Expr.span")type="Span";
      else if(op==="Context.tcx")type="TyCtxt";
      else if(this.fields[op])type=this.fields[op];
      else if(op==="Option<DefId>.is_some_and"){
        expect(this.scope.prelude("Option"),"prelude Option");
        this.runtime.add("Option");
        const closure=c.group("(");
        expect(closure[0]==="|"&&closure[2]==="|","unary predicate");
        const name=typeName(closure[1]);
        this.bind(name,"DefId");
        const pred=this.expr(closure.slice(3),"bool");
        this.vars.delete(name);
        code="Option("+receiver+")."+key+"("+name+" => "+pred.code+")";
        type="bool";
      }
      else if(op==="TypeArgs.type_at"){
        const index=c.group("(");
        expect(index.length===1&&Number.isSafeInteger(Number(index[0]))&&/^(0|[1-9][0-9]*)$/.test(index[0]),"type index");
        code+="("+index[0]+")";type="Ty";
      }else{
        const method=this.methods[op];
        expect(method,op);
        code+=this.call(c.group("("),method.slice(1));type=method[0];
      }
    }
    return {code,type};
  }
}
export class FunctionBody extends LateCalls{
  protected readonly methods:Record<string,Row>={
    "Ty.is_enum":["bool"],"Ty.has_param":["bool"],"Context.typeck_results":["Results"],
    "Results.node_args":["TypeArgs","HirId"],"Context.qpath_res":["Res","QPath","HirId"],
    "Res.opt_def_id":["Option<DefId>"],"TyCtxt.get_diagnostic_name":["Option<Symbol>","DefId"],
  };
  constructor(scope:RecordScope,lint:string,params:Capture,hir:RecordScope,cx:RecordScope,items:Helper[]){
    super(scope,lint,params,hir);
    const ty=scope.find(["Ty"]),visit=scope.find(["TypeVisitableExt"]),span=scope.find(["Span"]);
    expect(ty?.owner.id==="rustc_middle::ty"&&ty.name==="Ty"&&visit?.name==="TypeVisitableExt"&&
      visit.owner.id==="rustc_type_ir::visit"&&span?.name==="Span"&&span.owner===hir.find(["Span"])?.owner,"borrowed inputs");
    signature(hir,"pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
    signature(hir,"Call(&'hir Expr<'hir>, &'hir [Expr<'hir>]),");
    signature(hir,"Path(QPath<'hir>),");
    signature(cx,"pub tcx:TyCtxt<'tcx>,");
    signature(cx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
    signature(cx,"pub fn qpath_res(&self,qpath:&hir::QPath<'_>,id:hir::HirId)->Res");
    signature(cx.find(["Res"])?.owner,"pub fn opt_def_id(&self)->Option<DefId>");
    signature(cx.find(["TyCtxt"])?.owner,"pub fn get_diagnostic_name(self,id:DefId)->Option<Symbol>");
    signature(cx.find(["ty","TypeckResults"])?.owner,"pub fn node_args(&self,id:HirId)->GenericArgs<'tcx>");
    signature(ty.owner.child("generic_args"),"pub fn type_at(&self,i:usize)->Ty<'tcx>");
    signature(ty.owner.child("sty"),"pub fn is_enum(self)->bool");
    signature(visit.owner,"fn has_param(&self)->bool");
    for(const {docs,name,args,returns,body} of items){
      const argTypes:Row=[],header:Row=[];
      this.vars.clear();
      for(const row of parts(args,true)){
        const arg=typeName(row[0]),type=row.slice(2).join("");
        const kind=type==="Ty<'_>"?"Ty":type==="Span"?"Span":type==="&"+params.context+"<'_>"?"Context":
          type==="&"+params.module+"::Expr<'_>"?"Expr":"";
        expect(row[1]===":"&&kind,"formal");
        this.bind(arg,kind);
        argTypes.push(kind);
        header.push(arg+": "+(kind==="Context"?params.context:kind==="Expr"?params.module+".Expr":kind));
      }
      expect(!this.signatures.has(name)&&scope.find([name])?.owner===scope,"helper name");
      const code=returns==="bool"?"return "+this.expr(body,"bool").code+";":this.statements(body);
      this.functions.push(...docs,"function "+name+"("+header.join(", ")+")"+(returns==="bool"?": boolean":"")+" {\n"+indent(code)+"\n}","");
      this.signatures.set(name,{args:argTypes,returns});
    }
    this.vars.clear();
    this.bind(params.cx,"Context");this.bind(params.arg,"Expr");
  }
  private statements(row:Row):string{
    const c=new MethodSyntax(row),lines:Row=[];
    while(c.peek()){
      if(c.peek().startsWith("//")){lines.push(c.take());continue;}
      if(c.accept("let")){
        const id=c.take();c.need("=");
        const expr:Row=[];
        while(c.peek()!==";")expr.push(c.take());
        c.need(";");
        const v=this.expr(expr);
        expect(v.type==="Ty","copyable local");
        this.bind(id,v.type);
        lines.push("let "+id+" = "+v.code+";");
      }else if(c.accept("if")){
        const cond:Row=[];
        while(c.peek()!=="{")cond.push(c.take());
        const prev=this.vars;
        this.vars=new Map(prev);
        lines.push("if ("+this.expr(cond,"bool").code+") {\n"+indent(this.statements(c.group("{")))+"\n}");
        this.vars=prev;
      }else{
        const receiver=typeName(c.take());c.need(".","emit_span_lint");
        const args=parts(c.group("("),true);
        c.need(";");
        expect(this.vars.get(receiver)==="Context"&&args.length===3&&args[0].join(" ")===this.lint,"lint emission");
        lines.push(receiver+".emit_span_lint("+this.lint+", "+this.expr(args[1],"Span").code+", "+this.diagnostic(args[2])+");");
      }
    }
    return lines.join("\n");
  }
  block(row:Row){
    const c=new MethodSyntax(row),lines:Row=[];
    while(c.accept("let")){
      const id=typeName(c.take());
      if(id==="Some"){
        expect(this.scope.prelude(id),"option");
        const binding=c.group("(");c.need("=");
        const rhs:Row=[];
        while(c.peek()!=="else")rhs.push(c.take());
        const v=this.expr(rhs);
        expect(binding.length===1&&/^Option<(DefId|Symbol)>$/.test(v.type),"optional guard");
        this.bind(binding[0],v.type.slice(7,-1));
        lines.push("let "+binding[0]+" = "+v.code+";","if ("+binding[0]+" === null) return;");
      }else{
        c.need("::","ExprKind","::");
        const key=c.take(),variant=this.scope.variant([id,"ExprKind",key]);
        expect(id===this.params.module&&variant?.owner===this.hir&&variant.name==="ExprKind","HIR variant");
        const args=parts(c.group("("),true),types=key==="Call"?["Expr","Expr[]"]:key==="Path"?["QPath"]:undefined;
        c.need("=","&");const expr=typeName(c.take());c.need(".","kind");
        expect(this.vars.get(expr)==="Expr"&&types&&types.length===args.length,"variant payload");
        for(const [i,arg] of args.entries()){
          expect(arg.length===1,"binding");
          this.bind(arg[0],types[i]);
        }
        // Distinct tuple slots keep unrelated HIR records and slices
        // separate in Bun AOT, even across an indexed slice access.
        const pattern=args.length===1?"["+args[0][0]+"]":"{ "+args.map((arg,i)=>i+": "+arg[0]).join(", ")+" }";
        lines.push("if (!("+JSON.stringify(key)+" in "+expr+".kind)) return;",
          "let "+pattern+" = "+expr+".kind."+key+";");
      }
      c.need("else","{","return","}",";");
    }
    c.need("match");
    const value=this.expr([c.take()],"Symbol"),arms=parts(c.group("{"),true);
    c.done();
    expect(arms.length>1&&arms.pop()?.join(" ")==="_ => { }","empty default");
    const cases:Row=[];
    for(const arm of arms){
      const {path,end}=pathAt(arm);
      expect(arm[end]==="=>"&&!this.modules.get(path[0])?.has(path[1]),"symbol arm");
      cases.push("case "+this.symbol(path)+": return "+this.expr(arm.slice(end+1),"void").code+";");
    }
    lines.push("switch ("+value.code+") {\n"+indent(cases.join("\n"))+"\n}");
    return lines.join("\n");
  }
  inputs(trait:string,fn:string,spec:string){
    expect(this.diags.size,"typed lint");
    const {module,context}=this.params;
    return `import type { Lint } from "${spec}";
export type Span = object;
export interface Ty { is_enum(): boolean; has_param(): boolean }
export namespace ${module} {
    interface Expr {
        readonly hir_id: unknown;
        readonly span: Span;
        readonly kind: { readonly Call: readonly [Expr, readonly Expr[]] } | { readonly Path: readonly [unknown] } | { readonly tag: string };
    }
}
${[...this.diags.values()].join("\n")}
export interface ${context} {
    typeck_results(): { node_args(id: unknown): { type_at(i: number): Ty } };
    qpath_res(path: unknown, id: unknown): { opt_def_id(): {} | null };
    readonly tcx: { get_diagnostic_name(id: {}): string | null };
    emit_span_lint(lint: Lint, span: Span, diagnostic: ${[...this.diags.keys()].join(" | ")}): void;
}
export interface ${trait} {
    name(): string;
    get_lints(): Lint[];
    ${fn}(cx: ${context}, expr: ${module}.Expr): void;
}
`;
  }
}
