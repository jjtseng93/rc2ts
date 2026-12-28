// A let-chain owns all its bindings. Delay each initializer until its
// preceding guards have succeeded, even if the initializer is a query.
import type {RecordIndex,RecordScope} from "./record-index";
import {Diagnostics,signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {parts,outside,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {type Capture} from "./record-repetitions";

function expect(ok:unknown,why:string):asserts ok{
  if(!ok)throw SyntaxError("invalid local visitor "+why);
}

const fields=new Map([
  ["LetStmt.span","Span"],["LetStmt.pat","Pat"],["LetStmt.init","Expr?"],["LetStmt.ty","TypeNode?"],["LetStmt.hir_id","HirId"],
  ["Pat.span","Span"],["Pat.kind","PatKind"],["Expr.kind","ExprKind"],
  ["Context.tcx","TyCtxt"],["Context.typeck_results","TypeckResults?"],["TyCtxt.types","CommonTypes"],["CommonTypes.unit","Ty"]
]);
export class LocalBody extends Diagnostics{
  private vars=new Map<string,string>();
  readonly runtime=new Set<string>();
  spec="";
  constructor(scope:RecordScope,private lint:string,private params:Capture,hir:RecordScope,cx:RecordScope,private rooted:boolean){
    super(scope,hir);
    const tcx=cx.find(["TyCtxt"])?.owner,results=cx.find(["ty","TypeckResults"])?.owner;
    signature(cx,"pub tcx: TyCtxt<'tcx>,");
    signature(cx,"pub typeck_results: Option<&'tcx ty::TypeckResults<'tcx>>,");
    signature(tcx,"impl<'tcx> Deref for TyCtxt<'tcx> { type Target = &'tcx GlobalCtxt<'tcx>;");
    signature(tcx,"pub types: CommonTypes<'tcx>,");
    signature(tcx,"pub struct CommonTypes<'tcx> { pub unit: Ty<'tcx>,");
    // Rust Ty is interned. The caller uses the same reference for equal types.
    signature(cx.find(["ty","Ty"])?.owner,"pub struct Ty<'tcx>(Interned<'tcx, WithCachedTypeInfo<TyKind<'tcx>>>);");
    signature(results,"pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>");
    signature(results,"pub fn node_type(&self,id:HirId)->Ty<'tcx>");
    signature(hir,"pub struct LetStmt<'hir> { pub super_: Option<Span>, pub pat:&'hir Pat<'hir>, pub ty:Option<&'hir Ty<'hir>>, pub init:Option<&'hir Expr<'hir>>, pub els:Option<&'hir Block<'hir>>, #[stable_hash(ignore)] pub hir_id:HirId, pub span:Span,");
    signature(hir,"pub struct Pat<'hir> { #[stable_hash(ignore)] pub hir_id:HirId, pub kind:PatKind<'hir>,pub span:Span,");
    signature(hir,"pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
    signature(hir,"Tup(&'hir [Expr<'hir>]),");
    signature(hir,"Tuple(&'hir [Pat<'hir>], DotDotPos),");
    signature(hir.find(["Span"])?.owner,"pub fn from_expansion(self)->bool");
    this.bind(params.cx,"Context");
    this.bind(params.arg,"LetStmt");
  }
  private bind(id:string,type:string){
    expect(!this.vars.has(id)&&!this.scope.find([id])&&![this.lint,"record","Option","crate","self"].includes(id),"binding");
    this.vars.set(typeName(id),type);
  }
  protected expr(row:Row,expected?:string):{code:string;type:string}{
    const c=new MethodSyntax(row);
    let code=c.take(),type=this.vars.get(code);
    expect(type,"binding "+code);
    while(c.accept(".")){
      const key=c.take(),member=type+"."+key;
      if(c.peek()!=="("){
        const field=fields.get(member);expect(field,member);
        type=field;code+="."+key;continue;
      }
      const args=c.group("(");
      if(member==="TypeckResults.expr_ty"||member==="TypeckResults.node_type"){
        code+="."+key+"("+this.expr(args,key==="expr_ty"?"Expr":"HirId").code+")";type="Ty";
      }else if(member==="Span.from_expansion"&&!args.length){
        code+="."+key+"()";type="bool";
      }else if(type.endsWith("?")&&key==="is_none"&&!args.length){
        this.runtime.add("Option");code="Option("+code+").is_none()";type="bool";
      }else throw SyntaxError("invalid query "+member);
    }
    c.done();expect(!expected||expected===type,"expected "+expected+" found "+type);
    return {code,type};
  }
  private guard(row:Row):string{
    if(row[0]==="!"){expect(outside(row,"==")===row.length,"boolean negation");return "!"+this.guard(row.slice(1));}
    if(row[0]==="matches"&&row[1]==="!"){
      expect(this.scope.prelude("matches")&&!this.scope.macro(["matches"]),"matches");
      const c=new MethodSyntax(row.slice(2)),args=parts(c.group("("),true);c.done();
      expect(args.length===2,"matches arity");
      const value=this.expr(args[0]),m=this.params.module,p=new MethodSyntax(args[1]);
      p.need(m,"::",value.type,"::");const variant=p.take();
      const b=this.scope.variant([m,value.type,variant]);
      expect(b?.owner===this.hir&&b.name===value.type&&b.variant===variant,"variant");
      p.need("(","[","]");
      if(value.type==="PatKind"&&variant==="Tuple")p.need(",","..");
      else expect(value.type==="ExprKind"&&variant==="Tup","slice pattern");
      p.need(")");p.done();
      return m+".matches("+value.code+", "+m+"."+value.type+"."+variant+", [])";
    }
    const eq=outside(row,"==");
    if(eq<row.length)return this.expr(row.slice(0,eq),"Ty").code+" === "+this.expr(row.slice(eq+1),"Ty").code;
    return this.expr(row,"bool").code;
  }
  block(row:Row){
    const c=new MethodSyntax(row),notes:Row=[];
    while(c.peek()?.startsWith("//"))notes.push(c.take());
    c.need("if");
    const rest=c.rest(),open=outside(rest,"{"),chain=rest.slice(0,open);
    const tail=new MethodSyntax(rest.slice(open)),inner=new MethodSyntax(tail.group("{"));tail.done();
    expect(chain.length,"if condition");
    const steps:{line:string;bind?:boolean}[]=[],tests:Row=[];
    function flush(){if(tests.length)steps.push({line:"if ("+tests.splice(0).join(" && ")+")"});}
    for(let i=0;i<chain.length;){
      const end=outside(chain,"&&",i),part=chain.slice(i,end);
      expect(end!==chain.length-1,"dangling and");i=end+1;
      if(part[0]!=="let"){tests.push(this.guard(part));continue;}
      flush();
      const p=new MethodSyntax(part.slice(1)),some=p.accept("Some","(");
      const id=p.take();if(some)p.need(")");
      p.need("=");const value=this.expr(p.rest());
      if(some){
        // Only references to present objects are truthy. Do not apply
        // this narrowing to scalar options or nested nullable options.
        expect(this.scope.prelude("Some")&&!this.scope.find(["Some"])&&
          ["Expr?","TypeNode?","TypeckResults?"].includes(value.type),"Some reference");
        this.bind(id,value.type.slice(0,-1));tests.push(id);
      }else this.bind(id,value.type);
      steps.push({line:"let "+id+" = "+value.code+";",bind:true});
    }
    flush();
    inner.need(this.params.cx,".","emit_span_lint");
    const args=parts(inner.group("("),true);inner.need(";");inner.done();
    expect(args.length===3&&args[0].length===1&&args[0][0]===this.lint,"lint argument");
    let body=this.params.cx+".emit_span_lint("+this.lint+", "+this.expr(args[1],"Span").code+", "+this.diagnostic(args[2])+");";
    for(const {line,bind} of steps.reverse()){
      body=bind?line+"\n"+body:line+" {\n"+indent(body)+"\n}";
    }
    return [...notes,body].join("\n");
  }
  publish(index:RecordIndex){
    this.spec=tupleInputs(index,this.hir);
  }
  inputs(trait:string,fn:string,spec:string){
    const {context,module}=this.params;
    const cx=`export interface ${context} {
    readonly tcx: { readonly types: { readonly unit: object } };
    readonly typeck_results: { expr_ty(expr: ${module}.Expr): object; node_type(id: object): object } | null;
    emit_span_lint(lint: Lint, span: Span, diagnostic: ${this.output}): void;
}`;
    return `import type { Lint } from "${spec}";
import type * as ${module} from "${this.spec}";
type Span = ${module}.Span;
${[...this.diags.values()].join("\n")}
${this.rooted?"export namespace crate {\n"+indent(cx)+"\n}":cx}
export interface ${trait} {
    name(): string;
    get_lints(): Lint[];
    ${fn}(cx: ${this.rooted?"crate.":""}${context}, local: ${module}.LetStmt): void;
}
`;
  }
}

export function tupleInputs(index:RecordIndex,hir:RecordScope){
  return index.provide(hir,"tuple",[
      variantTags(hir,"ExprKind"),variantTags(hir,"PatKind"),
      `export interface Span { from_expansion(): boolean }
export interface Expr { readonly kind: Kind<ExprKind,ExprKind.Tup,Expr> }
interface Pat { readonly kind: Kind<PatKind,PatKind.Tuple,Pat>; readonly span: Span }
type Kind<E,T,S> = {readonly tag:T; readonly v0:readonly S[]} | {readonly tag:Exclude<E,T>; readonly v0?:unknown};
export interface LetStmt {
    readonly span: Span; readonly pat: Pat; readonly ty: object | null;
    readonly init: Expr | null; readonly hir_id: object;
}
// An empty slice pattern checks only the first payload. Other tuple
// fields matched by '..' are intentionally left unobserved.
export function matches(kind:Expr["kind"]|Pat["kind"], tag:ExprKind.Tup|PatKind.Tuple, pattern:readonly []){
    return kind.tag===tag && Array.isArray(kind.v0) && kind.v0.length===pattern.length;
}
`].join("\n"));
}
