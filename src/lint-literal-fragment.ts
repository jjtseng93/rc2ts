import {item,matchArms,top} from "./fragment";
import {groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {functions,projection,upstream,writeFragments} from "./projection";

export async function lintLiteralFragment(input?:string){
  const file="rustc_lint/src/types/literal",t=await upstream(file,input);
  const source=macroUses(t,["hir","ast","HirId","ty","Span","Symbol","Integer","Ty","LateContext","OVERFLOWING_LITERALS"]);
  const out=['import { match_range, hir, ast, ty, HirId, Span, Symbol, Integer, Ty, str, map, LateContext, OVERFLOWING_LITERALS, i8, i16, i32, i64, i128, u8, u16, u32, u64, u128, SingleS, DoubleS, IeeeFloat, Semantics, Scalar, assert, bool, Some, None, Option } from "../../../../src/lint";',""];
  const fn=functions(t,source,out);
  for(const signed of [true,false]){
    const name=signed?"int_ty":"uint_ty",ty=signed?"IntTy":"UintTy",size=signed?"i128":"u128",range=name+"_range";
    const b=item(t,"fn",range).body;
    const open=top(b,"{"),end=groupEnd(b,open);
    const pairs=matchArms(b.slice(open+1,end-1)).map(({pattern,value})=>{
      const variant=pattern.join("").replaceAll("::",".");
      const expr=value.join("").replaceAll("::",".");
      if(!variant.startsWith("ty."+ty+".") || !/^(\(i\d+.MIN,i\d+.MAX\)|u\d+.MAX)$/.test(expr.replaceAll(".into()","")))throw SyntaxError("changed integer range");
      return "    "+variant+", "+(signed?"["+expr.slice(1,-1).replace(",",", ")+"]":expr)+",";
    });
    if(!signed && b.slice(end).join("")!==";(0,max)")throw SyntaxError("unsigned range");
    const code=(signed?"return":"let max =")+" match_range("+name+", [\n"+pairs.join("\n")+"\n]);"+(signed?"":"\nreturn [0n, max];");
    fn(range,"("+name+": ty."+ty+"): readonly ["+size+", "+size+"]",[b.join(" ")],code,true);
  }
  fn("get_type_suggestion","(t: Ty, val: u128, negative: bool): Option<str>",[
    "match t.kind(){ty::Uint(ty::UintTy::Usize)|ty::Int(ty::IntTy::Isize)=>None,ty::Uint(_)=>Some(Integer::fit_unsigned(val).uint_ty_str()),ty::Int(_)=>{",
    "let signed=literal_to_i128(val,negative).map(Integer::fit_signed);if negative{signed.map(Integer::int_ty_str)}else{let unsigned=Integer::fit_unsigned(val);Some(if let Some(signed)=signed{if unsigned.size()<signed.size(){unsigned.uint_ty_str()}else{signed.int_ty_str()}}else{unsigned.uint_ty_str()})}}_=>None,}"],`
if (t.is_uint(ty.UintTy.Usize) || t.is_int(ty.IntTy.Isize)) return None;
if (t.tag === "Uint") return Some(Integer.fit_unsigned(val).uint_ty_str());
if (t.tag === "Int") {
    let signed = map(literal_to_i128(val, negative), Integer.fit_signed);
    if (negative) {
        return map(signed, Integer.int_ty_str);
    } else {
        let unsigned = Integer.fit_unsigned(val);
        if (signed !== None) {
            if (unsigned.size() < signed.size()) {
                return unsigned.uint_ty_str();
            } else {
                return signed.int_ty_str();
            }
        } else {
            return unsigned.uint_ty_str();
        }
    }
}
return None;`);
  fn("literal_to_i128","(val: u128, negative: bool): Option<i128>",[
    "if negative{(val<=i128::MAX as u128+1).then(||val.wrapping_neg() as i128)}else{val.try_into().ok()}"],`
val = BigInt(val);
if (negative) {
    return val <= i128.MAX + 1n ? -val : None;
} else {
    return val <= BigInt(i128.MAX) ? val : None;
}`);
  fn("lint_int_literal","(cx: LateContext, hir_id: HirId, span: Span, lit: hir.Lit, t: ty.IntTy, v: u128, surrounding_negation: Option<Span>)",[
    "let int_type=t.normalize(cx.sess().target.pointer_width);let(min,max)=int_ty_range(int_type);let max=max as u128;let negative=surrounding_negation.is_some();if(negative&&v>max+1)||(!negative&&v>max){",
    "let span=surrounding_negation.unwrap_or(span);","if negative{format!(\"-{v}\")}else{v.to_string()}",
    "let help=get_type_suggestion(cx.typeck_results().node_type(hir_id),v,negative)", ";cx.emit_span_lint(OVERFLOWING_LITERALS,span,OverflowingInt{ty:t.name_str(),lit,min,max,help},);}"],`
let int_type = ty.IntTyImpl.normalize(t, cx.sess().target.pointer_width);
let [min, max] = int_ty_range(int_type);
v = BigInt(v);
max = BigInt(max);
let negative = surrounding_negation !== None;
if ((negative && v > max + 1n) || (!negative && v > max)) {
    span = surrounding_negation ?? span;
    let lit = negative ? "-" + String(v) : String(v);
    let help = get_type_suggestion(cx.typeck_results().node_type(hir_id), v, negative);
    cx.emit_span_lint(
        OVERFLOWING_LITERALS, span, { ty: ty.IntTyImpl.name_str(t), lit, min, max, help },
    );
}`);
  fn("lint_uint_literal","(cx: LateContext, hir_id: HirId, span: Span, lit: hir.Lit, t: ty.UintTy)",[
    "let uint_type=t.normalize(cx.sess().target.pointer_width);let(min,max)=uint_ty_range(uint_type);let lit_val:u128=match lit.node{",
    "ast::LitKind::Int(v,_)=>v.get(),_=>bug!(),};if lit_val<min||lit_val>max{",
    "cx.emit_span_lint(OVERFLOWING_LITERALS,span,OverflowingUInt{ty:t.name_str(),lit:", "lit_val.to_string()",",min,max,},);}"],`
let uint_type = ty.UintTyImpl.normalize(t, cx.sess().target.pointer_width);
let [min, max] = uint_ty_range(uint_type);
if (!(lit.node instanceof Scalar) || lit.node.tag !== ast.LitKind.Int) throw TypeError();
let lit_val: u128 = BigInt(lit.node.first);
min = BigInt(min);
max = BigInt(max);
if (lit_val < min || lit_val > max) {
    cx.emit_span_lint(
        OVERFLOWING_LITERALS, span,
        { ty: ty.UintTyImpl.name_str(t), lit: String(lit_val), min, max },
    );
}`);
  fn("float_is_infinite","<S extends Semantics>(v: Symbol, semantics: S): Option<bool>",[
    "let x:IeeeFloat<S> =v.as_str().parse().ok()?;Some(x.is_infinite())"],`
let x: IeeeFloat<S> = IeeeFloat.parse(v, semantics);
return Some(x.is_infinite());`);
  fn("lint_literal","(cx: LateContext, hir_id: HirId, span: Span, lit: hir.Lit, surrounding_negation: Option<Span>)",[
    "match cx.typeck_results().node_type(hir_id).kind(){ty::Int(t)=>{match lit.node{ast::LitKind::Int(v,ast::LitIntType::Signed(_)|ast::LitIntType::Unsuffixed)=>{lint_int_literal(cx,hir_id,span,lit,t,v.get(),surrounding_negation)}_=>bug!(),};}",
    "ty::Uint(t)=>{assert!(surrounding_negation.is_none());lint_uint_literal(cx,hir_id,span,lit,t)}",
    "ty::Float(t)=>{let ast::LitKind::Float(v,_)=lit.node else{bug!();};let is_infinite=match t{",
    "ty::FloatTy::F32=>float_is_infinite::<SingleS>(v),ty::FloatTy::F64=>float_is_infinite::<DoubleS>(v),",
    "};if is_infinite==Some(true){cx.emit_span_lint(OVERFLOWING_LITERALS,span,OverflowingLiteral{ty:t.name_str(),lit:","v.to_string()",",},);}}_=>{}}"],`
let kind = cx.typeck_results().node_type(hir_id);
let t = kind.value;
if (!(lit.node instanceof Scalar)) throw TypeError();
switch (kind.tag) {
    case "Int": {
        if (lit.node.tag !== ast.LitKind.Int) throw TypeError();
        let v = lit.node.first;
        lint_int_literal(cx, hir_id, span, lit, t, v, surrounding_negation);
        break;
    }
    case "Uint": {
        assert(surrounding_negation === None);
        lint_uint_literal(cx, hir_id, span, lit, t);
        break;
    }
    case "Float": {
        if (lit.node.tag !== ast.LitKind.Float) throw TypeError();
        let v = lit.node.first;
        let is_infinite;
        switch (t) {
            case ty.FloatTy.F32: is_infinite = float_is_infinite(v, SingleS); break;
            case ty.FloatTy.F64: is_infinite = float_is_infinite(v, DoubleS); break;
        }
        if (is_infinite === Some(true)) {
            cx.emit_span_lint(
                OVERFLOWING_LITERALS, span, { ty: ty.FloatTyImpl.name_str(t), lit: String(v) },
            );
        }
        break;
    }
}`,true);
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await lintLiteralFragment()]);
