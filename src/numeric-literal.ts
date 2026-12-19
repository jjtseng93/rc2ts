import {item,matchArms,top} from "./fragment";
import {groupEnd} from "./rust";
import {select,upstream} from "./projection";
import {symbols} from "./token-type-fragment";

// Resolve sym:: constants through rustc_span and select the match arms from
// rustc_ast. A changed suffix must change the generated table or fail here.
export async function numericLiterals(t:string[],source:string[]){
  const sym=symbols(await upstream("rustc_span/src/symbol"));
  const out:string[]=[];
  function method(name:string){
    const f=item(t,"fn",name);
    const b=f.body[0]==="debug"?f.body.slice(top(f.body,";")+1):f.body;
    source.push(f.head.join(" ")+" { "+b.join(" ")+" }");
    return b;
  }
  const strip=method("strip_underscores");
  select(strip,"let s=symbol.as_str();if s.contains('_'){let mut s=s.to_string();s.retain(|c| c!='_');return Symbol::intern(&s);}symbol");
  out.push("function strip_underscores(symbol: Symbol): Symbol {","    let s = symbol;",
    "    if (s.includes('_')) return Symbol.intern(s.replaceAll('_', ''));","    return symbol;","}","");
  function table(b:string[],needle:string){
    const m=b.indexOf(needle),open=b.indexOf("{",m),end=groupEnd(b,open);
    const result=matchArms(b.slice(open+1,end-1));
    return result.filter(a=>a.pattern[0]==="sym").map(({pattern,value})=>{
      const key=sym.get(pattern.join("").replace("::","."));
      if(!key || !value.join("").startsWith("ast::"))throw SyntaxError("numeric suffix "+pattern.join(""));
      const type=value.join("").replaceAll("::",".");
      return "        ["+pattern.join("").replace("::",".")+", "+type+"],";
    });
  }
  const float=method("filtered_float_lit");
  const fm=float.lastIndexOf("match");
  select(float,"if base!=10 {return Err(LitError::NonDecimalFloat(base));} Ok(match suffix{Some(suffix)=>LitKind::Float(symbol,ast::LitFloatType::Suffixed(match suffix{",
    "_=>return Err(LitError::InvalidFloatSuffix(suffix)),}),),None=>LitKind::Float(symbol,ast::LitFloatType::Unsuffixed),})");
  const floats=table(float.slice(fm),"suffix");
  out.push("let floats: Map<string, ast.FloatTy>;",
    "function filtered_float_lit(symbol: Symbol, suffix: Option<Symbol>, base: u32): Result<LitKind, LitError> {",
    "    if (base !== 10) return Err(LitError.NonDecimalFloat(base));",
    "    if (suffix === null) return Ok(LitKind.Float(symbol, ast.LitFloatType.Unsuffixed));",
    "    let ty = (floats ??= new Map([",...floats,"    ])).get(suffix);",
    "    if (ty === undefined) return Err(LitError.InvalidFloatSuffix(suffix));",
    "    return Ok(LitKind.Float(symbol, ast.LitFloatType.Suffixed(ty)));","}","");
  const f=method("float_lit");
  select(f,"filtered_float_lit(strip_underscores(symbol),suffix,10)");
  out.push("function float_lit(symbol: Symbol, suffix: Option<Symbol>): Result<LitKind, LitError> {",
    "    return "+f.join("").replaceAll(",",", ")+";","}","");
  const int=method("integer_lit");
  select(int,"let symbol=strip_underscores(orig_symbol);let s=symbol.as_str();let base=match s.as_bytes(){",
    "[b'0',b'x',..]=>16,[b'0',b'o',..]=>8,[b'0',b'b',..]=>2,_=>10,};let ty=match suffix{Some(suf)=>match suf{",
    "_ if suf.as_str().starts_with('f')=>return filtered_float_lit(symbol,suffix,base),_=>return Err(LitError::InvalidIntSuffix(orig_symbol,suf)),},_=>ast::LitIntType::Unsuffixed,};",
    "let s=&s[if base!=10 {2}else{0}..];u128::from_str_radix(s,base).map(|i| LitKind::Int(i.into(),ty)).map_err(|_|LitError::IntTooLarge(base))");
  const ints=table(int.slice(int.lastIndexOf("match")),"suf");
  out.push("let integers: Map<string, string>;",
    "function integer_lit(orig_symbol: Symbol, suffix: Option<Symbol>): Result<LitKind, LitError> {",
    "    let symbol = strip_underscores(orig_symbol);","    let s = symbol;",
    '    let base = s.startsWith("0x") ? 16 : s.startsWith("0o") ? 8 : s.startsWith("0b") ? 2 : 10;',
    "    let ty: ast.LitIntType = ast.LitIntType.Unsuffixed;",
    "    if (suffix !== null) {","        let suf = suffix;",
    "        let integer = (integers ??= new Map([",...ints.map(x=>"    "+x),"        ])).get(suf);",
    "        if (integer !== undefined) ty = integer;",
    "        else if (suf.startsWith('f')) return filtered_float_lit(symbol, suffix, base);",
    "        else return Err(LitError.InvalidIntSuffix(orig_symbol, suf));","    }",
    "    s = s.slice(base !== 10 ? 2 : 0);","    let i = u128.from_str_radix(s, base);",
    "    return i === null ? Err(LitError.IntTooLarge(base)) : Ok(LitKind.Int(i, ty));","}","");
  return out;
}
