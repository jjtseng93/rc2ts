// Statement visitors inspect borrowed HIR nodes.
// Only bind payloads after checking both the variant and slice length.
import type {RecordScope,RecordIndex} from "./record-index";
import {signature,variantTags} from "./lint-handler";
import {LateCalls,type Helper} from "./lint-functions";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {parts,type Row} from "./item-syntax";
import {shape,type Capture} from "./record-repetitions";
import {indent} from "./record-code";
function need(ok:unknown,reason:string):asserts ok{
  if(!ok)throw SyntaxError("invalid statement visitor "+reason);
}
function until(c:MethodSyntax,token:string){
  const r:Row=[];
  while(!c.accept(token))r.push(c.take());
  return r;
}

export class StatementBody extends LateCalls{
  protected readonly fields:Record<string,string>={
    "Stmt.span":"Span","Segment.ident":"Ident","Ident.name":"Symbol","Ident.span":"Span",
  };
  protected readonly methods:Record<string,Row>={
    "Context.typeck_results":["Results"],"Results.type_dependent_def_id":["Option<DefId>","HirId"],
    "TyCtxt.impl_of_assoc":["Option<DefId>","DefId"],"TyCtxt.type_of":["EarlyTy","DefId"],
    "TyCtxt.fn_sig":["EarlySig","DefId"],"TyCtxt.span_of_impl":["ResultSpan","DefId"],
    "TyCtxt.is_diagnostic_item":["bool","Symbol","DefId"],"ResultSpan.unwrap_or":["Span","Span"],
    "Span.from_expansion":["bool"],"Results.expr_ty":["Ty","Expr"],"Ty.kind":["TyKind"],
    "Ty.is_unit":["bool"],"Ty.is_never":["bool"],"Ty.is_slice":["bool"],
    "EarlyTy.skip_binder":["Ty"],"EarlySig.skip_binder":["Sig"],"Sig.output":["BinderTy"],
    "BinderTy.skip_binder":["Ty"],"GenericArgs.as_closure":["ClosureArgs"],"ClosureArgs.sig":["Sig"],
  };
  private readonly spec:string;
  private readonly ir:RecordScope;
  private ty="";
  constructor(index:RecordIndex,lint:string,params:Capture,hir:RecordScope,cx:RecordScope,items:Helper[]){
    super(index.scope,lint,params,hir);
    const scope=index.scope;
    this.spec=index.relative(scope,"imports");
    const ty=cx.find(["ty","Ty"])?.owner,tcx=cx.find(["TyCtxt"])?.owner;
    const results=cx.find(["ty","TypeckResults"])?.owner;
    const args=ty?.find(["ClosureArgs"])?.owner,ir=args?.find(["crate","TyKind"])?.owner;
    const queries=ty?.find(["crate","queries"])?.owner.child("queries");
    const binder=args?.find(["crate","binder","Binder"])?.owner;
    need(ty?.id==="rustc_middle::ty"&&ir?.id==="rustc_type_ir::ty_kind","type context");
    this.ir=ir;
    for(const key of ["Stmt","StmtKind","Expr","ExprKind"]){
      const b=scope.find([key]);need(b?.owner===hir&&b.name===key,"HIR input");
    }
    signature(hir,"pub kind:StmtKind<'hir>,pub span:Span,");
    signature(hir,"pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
    signature(hir,"Semi(&'hir Expr<'hir>),");
    signature(hir,"MethodCall(&'hir PathSegment<'hir>,&'hir Expr<'hir>,&'hir [Expr<'hir>],Span),");
    signature(hir,"pub struct PathSegment<'hir>{pub ident:Ident,");
    signature(hir.find(["Span"])?.owner,"pub fn from_expansion(self)->bool");
    signature(cx,"pub tcx:TyCtxt<'tcx>,");
    signature(cx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
    signature(results,"pub fn type_dependent_def_id(&self,id:HirId)->Option<DefId>");
    signature(results,"pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>");
    signature(ty,"pub fn impl_of_assoc(self,def_id:DefId)->Option<DefId>");
    signature(ty,"pub fn span_of_impl(self,impl_def_id:DefId)->Result<Span,Symbol>");
    signature(tcx,"pub fn is_diagnostic_item(self,name:Symbol,did:DefId)->bool");
    signature(queries,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
    signature(queries,"query fn_sig(key:DefId)->ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>");
    signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
    for(const method of ["is_slice","is_never","is_unit"])
      signature(ty.child("sty"),"pub fn "+method+"(self)->bool");
    signature(ty.child("generic_args"),"pub fn as_closure(self)->ClosureArgs<TyCtxt<'tcx>>");
    signature(ir,"Closure(I::ClosureId,I::GenericArgs),");
    signature(ir,"FnDef(I::FunctionId,ty::Binder<I,I::GenericArgs>),");
    signature(ir,"pub fn output(self)->ty::Binder<I,I::Ty>");
    signature(args,"pub fn sig(self)->ty::Binder<I,ty::FnSig<I>>");
    signature(binder,"pub fn skip_binder(self)->T");
    for(const item of items)this.helper(item);
    this.vars.clear();this.bind(params.cx,"Context");this.bind(params.arg,"Stmt");
  }
  private helper({name,args,returns,docs,body}:Helper){
    const ctx=this.params.context;
    const sig=shape(args,"@cx:&@ctx<'_>,@expr:&Expr<'_>",{ctx});
    need(this.scope.prelude("Some")&&sig&&returns==="bool"&&!this.signatures.has(name)&&this.scope.find([name])?.owner===this.scope,"helper");
    this.vars.clear();this.bind(sig.cx,"Context");this.bind(sig.expr,"Expr");
    const c=new MethodSyntax(body),guards:Row[]=[];
    c.need("if");
    do{
      c.need("let","Some","(");
      const id=typeName(c.take());c.need(")","=");
      const tokens:Row=[];
      while(c.peek()!=="&&"&&c.peek()!=="{")tokens.push(c.take());
      const v=this.expr(tokens,"Option<DefId>");
      this.bind(id,"DefId");
      guards.push(["let "+id+" = "+v.code+";","if ("+id+" !== null) {"]);
    }while(c.accept("&&"));
    c.need("{","return");
    let action="return "+this.expr(until(c,";"),"bool").code+";";
    c.need("}","false");c.done();
    for(const g of guards.reverse())action=g.join("\n")+"\n"+indent(action)+"\n}";
    this.functions.push(...docs,"function "+name+"("+sig.cx+": "+ctx+", "+sig.expr+": Expr): boolean {",
      indent(action+"\nreturn false;"),"}","");
    this.signatures.set(name,{args:["Context","Expr"],returns:"bool"});
  }
  private guard(c:MethodSyntax){
    c.need("if");const cond=this.expr(until(c,"{"),"bool");
    c.need("return",";","}");return "if ("+cond.code+") return;";
  }
  private destructure(c:MethodSyntax){
    c.need("let");
    const kind=typeName(c.take());c.need("::");
    const key=typeName(c.take()),args=parts(c.group("("));
    c.need("=");const value=c.take();c.need(".","kind","else","{","return",";","}",";");
    const ref=this.scope.variant([kind,key]);
    need(ref?.owner===this.hir&&ref.name===kind&&this.vars.get(value)+"Kind"===kind,"payload");
    const types=kind==="StmtKind"&&key==="Semi"?["Expr"]:kind==="ExprKind"&&key==="MethodCall"?
      ["Segment","Expr","Expr[]","Span"]:undefined;
    need(types&&args.length===types.length,"payload arity");
    // Test the variant name before reading tuple slots. The fixed keys
    // preserve the distinct path, receiver, argument slice and span layouts.
    const slots:Row=[],after:Row=[],temp="$"+value;
    for(const [i,arg] of args.entries()){
      let id=arg[0];
      if(types[i]==="Expr[]"&&arg[0]==="["){
        const list=parts(arg.slice(1,-1));
        need(arg.at(-1)==="]"&&list.every(e=>e.length===1),"slice");
        id=temp+"Args";
        after.push("if ("+id+".length !== "+list.length+") return;");
        for(const e of list)this.bind(e[0],"Expr");
        list.forEach((e,j)=>after.push("let "+e[0]+" = "+id+"["+j+"];"));
      }else{
        need(arg.length===1,"payload name");this.bind(id,types[i]);
      }
      slots.push(i+": "+id);
    }
    return ["const "+temp+": "+kind+" = "+value+".kind;",
      "if (!("+JSON.stringify(key)+" in "+temp+")) return;",
      "let { "+slots.join(", ")+" } = "+temp+"."+key+";",...after];
  }
  private select(c:MethodSyntax){
    c.need("let");
    const names=parts(c.group("("));
    need(names.length===2&&names.every(a=>a.length===1),"tuple binding");
    const id=typeName(names[0][0]),sig=typeName(names[1][0]);
    c.need("=","match");
    const input=this.expr(until(c,"{"),"TyKind"),cases:Row=[],seen=new Set<string>();
    while(c.peek()!=="_"){
      const mod=typeName(c.take());c.need("::");
      const key=typeName(c.take()),v=this.scope.variant([mod,key]),args=parts(c.group("("));
      const binder=this.scope.find([mod]);
      need(binder?.owner.id==="rustc_middle"&&binder.name==="ty"&&v?.owner===this.ir&&v.name==="TyKind"&&
        ["Closure","FnDef"].includes(key)&&!seen.has(key)&&(!this.ty||this.ty===mod),"callable type");
      this.ty=mod;seen.add(key);
      need(args.length===2&&args.every(a=>a.length===1),"callable payload");
      const outer=this.vars;this.vars=new Map(outer);
      this.bind(args[0][0],"DefId");
      const capture=args[1][0]!=="_";
      if(capture){
        need(key==="Closure","captured substitutions");
        this.bind(args[1][0],"GenericArgs");
      }
      c.need("=>");const pair=parts(c.group("("),true);c.need(",");
      need(pair.length===2&&pair[0].join("")===args[0][0]&&id===args[0][0],"definition binding");
      const call=this.expr(pair[1],"Sig");
      this.vars=outer;
      const unpack=capture?"let "+args[1][0]+" = $kind.v1;\n":"";
      cases.push("case "+mod+"."+key+": {\n"+indent(id+" = $kind.v0;\n"+unpack+sig+" = "+call.code+";\nbreak;")+"\n}");
    }
    c.need("_","=>","return",",","}",";");
    need(seen.size>0,"nonempty match");
    this.bind(id,"DefId");this.bind(sig,"Sig");
    return ["let "+id+", "+sig+";","let $kind = "+input.code+";","switch ($kind.tag) {",
      indent([...cases,"default: return;"].join("\n")),"}"];
  }
  block(row:Row){
    const c=new MethodSyntax(row),lines:Row=[];
    const destructured=new Set<string>();
    while(c.peek()){
      if(c.peek().startsWith("//")){lines.push(c.take());continue;}
      if(c.peek()==="if"){lines.push(this.guard(c));continue;}
      if(c.peek()==="let"){
        if(c.rest()[1]==="("){
          need(!this.ty,"single type match");
          lines.push(...this.select(c));continue;
        }
        if(c.rest()[2]==="::"){
          const [decl,...rest]=this.destructure(c);
          need(!destructured.has(decl),"duplicate variant binding");
          destructured.add(decl);lines.push(decl,...rest);continue;
        }
        c.need("let");const name=c.take();c.need("=");
        const ret=this.expr(until(c,";"),"Ty");
        this.bind(name,"Ty");
        lines.push("let "+name+" = "+ret.code+";");continue;
      }
      c.need(this.params.cx,".","emit_span_lint");
      const args=parts(c.group("("),true);c.need(";");
      need(!this.output&&args.length===3&&args[0].join("")===this.lint,"lint");
      const diag=this.diagnostic(args[2]),span=this.expr(args[1],"Span");
      lines.push(this.params.cx+".emit_span_lint("+this.lint+", "+span.code+", "+diag+");");
    }
    need(this.output&&this.ty,"typed diagnostic");
    return lines.join("\n");
  }
  publish(index:RecordIndex,inputs:string){
    const key="imports";
    const values=[...this.modules].map(([id,map])=>"export const "+id+" = { "+
      [...map].map(([k,v])=>k+": "+JSON.stringify(v)).join(", ")+" } as const;");
    const types=[...this.diags.keys(),this.params.context,"LateLintPass"];
    index.provide(this.scope,key,[
      'export type { '+types.join(", ")+' } from '+JSON.stringify(inputs)+";",
      ...values,variantTags(this.hir,"ExprKind","ExprKindTag"),variantTags(this.hir,"StmtKind","StmtKindTag"),
      variantTags(this.ir,"TyKind"),"export { TyKind as "+this.ty+" };",
      `export interface Span { from_expansion(): boolean }
interface Segment { readonly ident: { readonly name: string; readonly span: Span } }
export interface Expr {
    readonly hir_id: unknown;
    readonly span: Span;
    readonly kind: ExprKind;
}
export type ExprKind = { readonly MethodCall: readonly [Segment,Expr,readonly Expr[],Span] }
    | { readonly tag: Exclude<ExprKindTag,ExprKindTag.MethodCall> };
export interface Stmt { readonly span: Span; readonly kind: StmtKind }
export type StmtKind = { readonly Semi: readonly [Expr] } | { readonly tag: Exclude<StmtKindTag,StmtKindTag.Semi> };
`
    ].join("\n"));
  }
  imports(order:Row,trait:string){
    const set=new Set(["Expr","ExprKind","Stmt","StmtKind",this.ty,...this.modules.keys(),...this.diags.keys(),trait,this.params.context]);
    const ids=order.filter(id=>set.has(id));need(ids.length===set.size,"imports");
    return "import { "+ids.map(id=>this.modules.has(id)||id===this.ty?id:"type "+id).join(", ")+" } from "+JSON.stringify(this.spec)+";";
  }
  inputs(trait:string,fn:string,spec:string){
    need(trait==="LateLintPass","trait name");
    const {context}=this.params;
    return `import type { Lint } from "${spec}";
import type { Span, Expr, Stmt, TyKind } from "${this.spec}";
type DefId = {};
interface Binder<T> { skip_binder(): T }
interface Sig { output(): Binder<Ty> }
interface Ty {
    is_unit(): boolean;
    is_never(): boolean;
    is_slice(): boolean;
    kind(): { readonly tag: TyKind.Closure; readonly v0: DefId; readonly v1: { as_closure(): { sig(): Sig } } }
        | { readonly tag: TyKind.FnDef; readonly v0: DefId } | { readonly tag: Exclude<TyKind,TyKind.Closure|TyKind.FnDef> };
}
${[...this.diags.values()].join("\n")}
export interface ${context} {
    typeck_results(): { type_dependent_def_id(id: unknown): DefId | null; expr_ty(expr: Expr): Ty };
    readonly tcx: {
        is_diagnostic_item(name: string, id: DefId): boolean;
        impl_of_assoc(id: DefId): DefId | null;
        fn_sig(id: DefId): Binder<Sig>;
        type_of(id: DefId): Binder<Ty>;
        span_of_impl(id: DefId): { unwrap_or(fallback: Span): Span };
    };
    emit_span_lint(lint: Lint, span: Span, diagnostic: ${this.output}): void;
}
export interface ${trait} {
    name(): string;
    get_lints(): Lint[];
    ${fn}(cx: ${context}, stmt: Stmt): void;
}
`;
  }
}
