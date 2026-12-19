import {groups,item,matchArms} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {functions,projection,select,upstream,writeFragments} from "./projection";

export async function typeLimitsFragment(input?:string){
  const file="rustc_lint/src/types",t=await upstream(file,input);
  const limits=item(t,"struct","TypeLimits"),neg=item(t,"struct","NegationInfo");
  const ctor=item(t,"impl","TypeLimits"),pass=groups(t,"impl","LateLintPass").find(p=>p.head.at(-1)==="TypeLimits")!;
  select(limits.body,"last_visited_negation:Option<NegationInfo>,");
  select(neg.body,"negation_span:Span,negated_id:hir::HirId,");
  select(ctor.body,"fn new()->TypeLimits{TypeLimits{last_visited_negation:None}}");
  const source=macroUses(t,["hir","HirId","Span","LateContext","LateLintPass","lint_literal","ast","int_ty_range","uint_ty_range","UnusedComparisons"]);
  source.push(limits.tokens.join(" "),neg.tokens.join(" "),ctor.tokens.join(" "),pass.head.join(" ")+" {");
  const out=['import { ast, hir, HirId, Span, tcx, PartialOrd, i128, u128, bool, Scalar, Option, Some, None, match, matches, UnusedComparisons, UNUSED_COMPARISONS, LateContext } from "../../../src/lint";',
    'import { int_ty_range, lint_literal, uint_ty_range } from "./types/literal.partial";',"",
    "export interface TypeLimits { last_visited_negation: Option<NegationInfo> }",
    "interface NegationInfo {","    negation_span: Span,","    negated_id: hir.HirId,","}","",
    "export const TypeLimits = {","    new(): TypeLimits { return { last_visited_negation: None }; },",""];
  const method=(name:string,sig:string,ranges:string[],code:string)=>{
    const f=item(pass.body,"fn",name);
    source.push(f.head.join(" ")+" { "+select(f.body,...ranges).join(" ")+" }");
    out.push("    "+name+"<tcx>"+sig.replace("(","(self: TypeLimits, ")+" {",
      ...code.trim().split("\n").map(v=>"        "+v),"    },","");
  };
  method("check_lit","(cx: LateContext<tcx>, hir_id: HirId, lit: hir.Lit, is_negated_pat: bool)",[
    "let surrounding_negation=if is_negated_pat{Some(lit.span)}else if let Some(negation_info)=self.last_visited_negation&&negation_info.negated_id==hir_id{Some(negation_info.negation_span)}else{None};lint_literal(cx,hir_id,lit.span,&lit,surrounding_negation);"],`
let negation_info;
let surrounding_negation = is_negated_pat ? Some(lit.span)
    : (negation_info = self.last_visited_negation) && negation_info.negated_id === hir_id
        ? Some(negation_info.negation_span)
        : None;
lint_literal(cx, hir_id, lit.span, lit, surrounding_negation);`);
  method("check_expr","(cx: LateContext<tcx>, e: hir.Expr<tcx>)",[
    "match e.kind{hir::ExprKind::Unary(hir::UnOp::Neg,expr)=>{self.last_visited_negation=Some(NegationInfo{negation_span:e.span,negated_id:expr.hir_id});}","hir::ExprKind::Binary(binop,ref l,ref r)=>{if is_comparison(binop.node){if !check_limits(cx,binop.node,l,r){cx.emit_span_lint(UNUSED_COMPARISONS,e.span,UnusedComparisons);}","}}","_=>{}};"],`
let k = e.kind;
if (k.tag === hir.ExprKind.Unary && k.unop === hir.UnOp.Neg) {
    let expr = k.operand;
    self.last_visited_negation = Some<NegationInfo>({ negation_span: e.span, negated_id: expr.hir_id });
} else if (k.tag === hir.ExprKind.Binary) {
    let {op: binop, lhs: l, rhs: r} = k;
    if (is_comparison(binop.node)) {
        if (!check_limits(cx, binop.node, l, r)) {
            cx.warn_span_lint(UNUSED_COMPARISONS, e.span, UnusedComparisons);
        }
    }
}`);
  // The nested functions in check_expr are independent of the visitor.
  const b=item(pass.body,"fn","check_expr").body;
  source[source.length-1]=source[source.length-1].slice(0,-1);
  out.push("}");
  const fn=functions(b,source,out);
  for(const name of ["is_valid","rev_binop"]){
    const f=item(b,"fn",name),arms=matchArms(f.body.slice(3,-1)),lines:string[]=[];
    if(f.body.slice(0,3).join("")!=="matchbinop{")throw SyntaxError(name);
    for(const {pattern,value} of arms){
      const p=pattern.join("").replaceAll("::","."),v=value.join("").replaceAll("::",".");
      if(p==="_"){
        if(v!=="bug!()" && v!=="binop")throw SyntaxError(name);
        continue;
      }else{
        if(!/^(hir\.BinOpKind\.\w+)(\|hir\.BinOpKind\.\w+)*$/.test(p) ||
          !/^(hir\.BinOpKind\.\w+|v>=?min&&v<=?max)$/.test(v))throw SyntaxError(name);
        for(const kind of p.split("|"))lines.push("    "+kind+", "+v.replaceAll(/(>=?|<=?|&&)/g," $1 ")+",");
      }
    }
    fn(name,name==="is_valid"?"<T extends PartialOrd>(binop: hir.BinOpKind, v: T, min: T, max: T): bool":"(binop: hir.BinOpKind): hir.BinOpKind",
      [f.body.join(" ")],(name==="is_valid"?'v = BigInt(v) as T;\nmin = BigInt(min) as T;\nmax = BigInt(max) as T;\n':"")+"return match(binop, [\n"+lines.join("\n")+"\n]"+(name==="rev_binop"?", binop);":");"));
  }
  fn("check_limits","(cx: LateContext, binop: hir.BinOpKind, l: hir.Expr<tcx>, r: hir.Expr<tcx>): bool",[
    "let(lit,expr,swap)=match(&l.kind,&r.kind){(&hir::ExprKind::Lit(_),_)=>(l,r,true),(_,&hir::ExprKind::Lit(_))=>(r,l,false),_=>return true,};",
    "let norm_binop=if swap{rev_binop(binop)}else{binop};match cx.typeck_results().node_type(expr.hir_id).kind(){",
    "ty::Int(int_ty)=>{let(min,max)=int_ty_range(int_ty);let lit_val:i128=match lit.kind{hir::ExprKind::Lit(li)=>match li.node{ast::LitKind::Int(v,ast::LitIntType::Signed(_)|ast::LitIntType::Unsuffixed,)=>v.get() as i128,_=>return true,},_=>bug!(),};is_valid(norm_binop,lit_val,min,max)}",
    "ty::Uint(uint_ty)=>{let(min,max):(u128,u128)=uint_ty_range(uint_ty);let lit_val:u128=match lit.kind{hir::ExprKind::Lit(li)=>match li.node{ast::LitKind::Int(v,_)=>v.get(),_=>return true,},_=>bug!(),};is_valid(norm_binop,lit_val,min,max)}_=>true,}"],`
let lit, expr, swap;
if (l.kind.tag === hir.ExprKind.Lit) {
    lit = l; expr = r; swap = true;
} else if (r.kind.tag === hir.ExprKind.Lit) {
    lit = r; expr = l; swap = false;
} else return true;
let norm_binop = swap ? rev_binop(binop) : binop;
let kind = cx.typeck_results().node_type(expr.hir_id);
if (kind.tag === "Int") {
    let int_ty = kind.value;
    let [min, max] = int_ty_range(int_ty);
    let lit_val: i128;
    let li = lit.kind.tag === hir.ExprKind.Lit ? lit.kind.literal : None;
    if (li && li.node instanceof Scalar && li.node.tag === ast.LitKind.Int) {
        let v = li.node.first;
        lit_val = v as i128;
    } else return true;
    return is_valid(norm_binop, lit_val, min, max);
}
if (kind.tag === "Uint") {
    let uint_ty = kind.value;
    let [min, max]: readonly [u128, u128] = uint_ty_range(uint_ty);
    let lit_val: u128;
    let li = lit.kind.tag === hir.ExprKind.Lit ? lit.kind.literal : None;
    if (li && li.node instanceof Scalar && li.node.tag === ast.LitKind.Int) {
        let v = li.node.first;
        lit_val = v;
    } else return true;
    return is_valid(norm_binop, lit_val, min, max);
}
return true;`);
  const cmp=item(b,"fn","is_comparison");
  const choices=cmp.body.slice(cmp.body.indexOf(",")+1,-1).join("").replaceAll("::",".").split("|");
  if(!choices.every(p=>/^hir\.BinOpKind\.\w+$/.test(p)))throw SyntaxError("is_comparison");
  fn("is_comparison","(binop: hir.BinOpKind): bool",[cmp.body.join(" ")],"return matches(binop,\n    "+choices.join(",\n    ")+",\n);");
  source.push("} }");

  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await typeLimitsFragment()]);
