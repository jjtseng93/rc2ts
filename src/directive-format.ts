// Translate the consuming adapters for a format iterator. The parser is
// exhausted before the first parse error is tested. This is significant for
// byte spans and for recovering malformed placeholders.
import {bind,braces,fn,inside,print,read,type Captures} from "./choice-head";
import {matchArms,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {Declaration} from "./record-index";
import {need} from "./traversal-model";

type Items=Map<string,Declaration>;
export type Keys={modes:Set<string>;symbols:Set<string>;warnings:Set<string>;targets:Set<string>};
function slice(items:Items){
  const h=fn(items,"slice_span","(@input:Span,Range{start,end}:Range<usize>,@literal:bool)->Span",
    "(@input:SourceSpan, { start, end }:Range<usize>, @literal:bool):Span");
  read(h.body,"if @literal { @input.from_inner(InnerSpan {start,end}) } else { @input }",h.a);
  return h.emit(print(h.a,"return @literal ? @input.from_inner({ start, end }) : @input;"));
}
function warn(items:Items,k:Keys){
  const h=fn(items,"warn_on_format_spec","(@spec:&FormatSpec<'_>,@warnings:&mut Vec<(Span,FormatWarning)>,@input:Span,@literal:bool,)",
    "(@spec:FormatSpec, @warnings:Vec<[Span, FormatWarning]>, @input:SourceSpan, @literal:bool)");
  const a=read(h.body,`if let Some(@ty)=&@spec.ty_span {
     let span=slice_span(@input,@ty.clone(),@literal);
     @warnings.push((span, FormatWarning::@kind{span}))
  }`,h.a);
  k.warnings.add(a.kind[0]);
  return h.emit(print(a,`let @ty = @spec.ty_span;
if (@ty !== null) {
    let span = slice_span(@input, @ty, @literal);
    @warnings.push([span, FormatWarning.@kind({ span })]);
}`));
}

function parse(items:Items){
  const h=fn(items,"parse_format_string",`(@input:Symbol,@snippet:Option<String>,@span:Span,@mode:Mode,@target:AstTarget<'_>,)
    ->Result<(FormatString,Vec<(Span,FormatWarning)>),ParseError>`,
    "(@input:Symbol, @snippet:Option<string>, @span:SourceSpan, @mode:Mode, @target:AstTarget):ParseResult<{ f: FormatString, warnings: Vec<[Span, FormatWarning]> }, ParseError>");
  const a=read(h.body,`
    let @s=@input.as_str();
    let mut @parser=Parser::new(@s,None,@snippet,false,ParseMode::@kind);
    let @pieces:Vec<_>=@parser.by_ref().collect();
    if let Some(@err)=@parser.errors.into_iter().next(){return Err(@err);}
    let mut @warnings=Vec::new();
    let @pieces=@pieces.into_iter().map(|@piece| match @piece @@arms).collect();
    Ok((FormatString{input,pieces,span},@warnings))`,h.a);
  need(a.input[0]==="input"&&a.pieces[0]==="pieces"&&a.span[0]==="span","unbound shorthand");
  const p=read(inside(a.arms),`
    RpfPiece::Lit(@lit)=>Piece::Lit(Symbol::intern(@lit)),
    RpfPiece::NextArgument(@arg)=>Piece::Arg(parse_arg(&@arg,@mode,@target,&mut @warnings,@span,@parser.is_source_literal,)),`,a);
  return h.emit(print(p,`let @s = @input;
let @parser = Parser.new(@s, None, @snippet, false, ParseMode.@kind);
let raw = @parser.by_ref().collect();
let @err = @parser.errors[0];
if (@err !== undefined) return new ParseFailed(@err);
let @warnings: Vec<[Span, FormatWarning]> = [];
let @pieces: ThinVec<Piece> = ThinVec.collect(raw.map((@piece):Piece => {
    if (typeof @piece.data === "string") {
        let @lit = @piece.data;
        return { Lit: Symbol.intern(@lit) };
    }
    let @arg = @piece.data;
    return { Arg: parse_arg(@arg, @mode, @target, @warnings, @span, @parser.is_source_literal) };
}));
return new Parsed({ f: { input, pieces, span }, warnings: @warnings });`));
}
export function modeTest(k:Keys,t:Row,mode:string){
  const terms=parts(t,"|").map(p=>{
    const m=read(p,"Mode::@m").m[0];
    need(k.modes.has(m),"unknown mode "+m);
    return mode+" === Mode."+m;
  });
  need(terms.length,"missing mode");
  return terms.length===1?terms[0]:"("+terms.join(" || ")+")";
}
export function symbolTest(k:Keys,p:Row,local:string){
  const a=read(p,"@ns::@key");
  need(["kw","sym"].includes(a.ns[0]),"unknown symbol namespace");
  const key=print(a,"@ns.@key");k.symbols.add(key);
  return local+" === "+key;
}
function generic(k:Keys,t:Row,p:Captures){
  const a=read(t,"if let @@@choices = @target @@yes else @@no",p);
  const tests=parts(a.choices,"|").map(pattern=>{
    const v=read(pattern,"AstTarget::@variant(_,generics,_)").variant[0];
    k.targets.add(v);
    return print(a,"@target.tag === AstTarget.")+typeName(v);
  });
  read(inside(a.no),"FormatArg::GenericParam{generic_param,span}",a);
  const b=read(inside(a.yes),`
    let @has=generics.params.iter().any(|@param|{
      !matches!(@param.kind,GenericParamKind::Lifetime)&&@param.ident.name==generic_param
    });
    if @has{FormatArg::GenericParam{generic_param,span}}
    else{
      let @warning=match @mode @@arms;
      @warnings.push((span,@warning));
      FormatArg::AsIs(Symbol::intern(&format!("{{{generic_param}}}")))
    }`,a);
  const arms=matchArms(inside(b.arms));
  const lines=arms.map(({pattern,value},i)=>{
    if(pattern[0]==="_"){
      need(pattern.length===1&&i===arms.length-1,"unreachable warning");read(value,"unreachable!()");
      return 'default: throw Error("unreachable");';
    }
    const m=read(pattern,"Mode::@m");
    need(k.modes.has(m.m[0]),"unknown warning mode");
    const r=read(inside(value),"FormatWarning::@warningKind{name:generic_param}",m);
    k.warnings.add(r.warningKind[0]);
    return print({...b,...r},"case Mode.@m: @warning = FormatWarning.@warningKind({ name: generic_param }); break;");
  });
  return print(b,`if (${tests.join(" || ")}) {
    let generics = @target.generics;
    let @has = generics.params.some(@param => @param.kind !== GenericParamKind.Lifetime && @param.ident.name === generic_param);
    if (@has) {
        @ret = { GenericParam: { generic_param, span } };
    } else {
        let @warning: FormatWarning;
        switch (@mode) ${braces(lines.join("\n")).replaceAll("\n","\n        ")}
        @warnings.push([span, @warning]);
        @ret = { AsIs: Symbol.intern("{" + generic_param + "}") };
    }
} else {
    @ret = { GenericParam: { generic_param, span } };
}`);
}
function arm(k:Keys,t:Row,p:Captures):string{
  const key=bind(t,"FormatArg::@variant",p);
  if(key)return print(key,'@ret = "@variant";');
  const alt=bind(t,"match @arg.format.ty @@arms",p);
  if(alt){
    const cases=matchArms(inside(alt.arms)).map(({pattern,value})=>{
      need(pattern.length===1,"invalid format spec");
      const s=stringToken(pattern[0]);
      if(pattern[0]==="_")return "default: "+arm(k,value,p);
      need(s!==undefined,"format spec literal");
      const a=read(inside(value),"@check=false;FormatArg::@kind",p);
      return "case "+JSON.stringify(s)+": "+print(a,'@check = false; @ret = "@kind"; break;');
    });
    return print(p,"switch (@arg.format.ty) ")+braces(cases.join("\n"));
  }
  if(bind(t,"FormatArg::GenericParam{generic_param,span}"))return print(p,"@ret = { GenericParam: { generic_param, span } };");
  const body=inside(t);
  if(body[0]==="if")return generic(k,body,p);
  const w=read(body,"@warnings.push((span,FormatWarning::@kind @@fields,));FormatArg::AsIs(Symbol::intern(&format!(\"{{{as_is}}}\")))",p);
  read(inside(w.fields),"span,attr:@mode.as_str(),allowed:@mode.allowed_format_arguments(),",w);
  k.warnings.add(w.kind[0]);
  return print(w,`@warnings.push([span, FormatWarning.@kind({ span, attr: @mode.as_str(), allowed: @mode.allowed_format_arguments() })]);
@ret = { AsIs: Symbol.intern("{" + as_is + "}") };`);
}
function named(k:Keys,t:Row,p:Captures){
  const a=read(t,"match (@mode,Symbol::intern(@name)) @@choices",p);
  const branches=matchArms(inside(a.choices)).map(({pattern,value})=>{
    const [m,s,...more]=parts(inside(pattern,"("));
    need(m&&s&&!more.length,"mode and symbol pattern");
    let test=modeTest(k,m,a.mode[0]),pre="";
    if(s.length===1)pre="let "+typeName(s[0])+" = symbol;\n";
    else test+=" && "+symbolTest(k,s,"symbol");
    return "if ("+test+") "+braces(pre+arm(k,value,p));
  });
  return print(a,'let symbol = Symbol.intern(@name);\n')+branches.join(" else ")+' else { throw Error("unreachable"); }';
}
function arg(items:Items,k:Keys){
  const h=fn(items,"parse_arg",`(@arg:&Argument<'_>,@mode:Mode,@target:AstTarget<'_>,@warnings:&mut Vec<(Span,FormatWarning)>,@input:Span,@literal:bool,)->FormatArg`,
    "(@arg:Argument, @mode:Mode, @target:AstTarget, @warnings:Vec<[Span, FormatWarning]>, @input:SourceSpan, @literal:bool):FormatArg");
  const a=read(h.body,`
    let span=slice_span(@input,@arg.position_span.clone(),@literal);
    let mut @check=true;
    let @ret=match @arg.position @@body;
    if @check { warn_on_format_spec(&@arg.format,@warnings,@input,@literal); }
    @ret`,h.a);
  const rows=inside(a.body);
  const [n,i,b,...more]=matchArms(rows);
  need(n&&i&&b&&!more.length,"position arms");
  const params=read(n.pattern,"Position::ArgumentNamed(@name)",a);
  read(i.pattern,"Position::ArgumentIs(idx)");
  read(b.pattern,"Position::ArgumentImplicitlyIs(_)");
  const second=read(inside(i.value),`
    @warnings.push((span,FormatWarning::@indexed{span}));
    FormatArg::AsIs(Symbol::intern(&format!("{{{idx}}}")))`,params);
  const q=read(inside(b.value),`
    @warnings.push((span,FormatWarning::@implicit{span}));
    FormatArg::AsIs(sym::@empty)`,second);
  k.warnings.add(q.indexed[0]);k.warnings.add(q.implicit[0]);k.symbols.add("sym."+q.empty[0]);
  return h.emit(print(q,`let span = slice_span(@input, @arg.position_span, @literal);
let @check = true;
let @ret: FormatArg;
const [tag, position] = @arg.position.data;
if (tag === "ArgumentNamed") {
    let @name = String(position);
    ${named(k,n.value,params).replaceAll("\n","\n    ")}
} else if (tag === "ArgumentIs") {
    let idx = Number(position);
    @warnings.push([span, FormatWarning.@indexed({ span })]);
    @ret = { AsIs: Symbol.intern("{" + idx + "}") };
} else {
    @warnings.push([span, FormatWarning.@implicit({ span })]);
    @ret = { AsIs: sym.@empty };
}
if (@check) warn_on_format_spec(@arg.format, @warnings, @input, @literal);
return @ret;`));
}
export function directiveFormat(items:Items,k:Keys){
  return [parse(items),arg(items,k),warn(items,k),slice(items)].join("\n\n");
}
