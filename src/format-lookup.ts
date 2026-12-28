import {item,parts,matchArms,top} from "./fragment";
import {groupEnd} from "./rust";
import {select} from "./projection";

// Keep the upstream split between explicit arguments (including named ones)
// and captured variables. Collect bad references before reporting them together.
export function formatLookup(b:string[]){
  const source=select(b,
    "let to_span=|inner_span:Range<usize>|{is_source_literal.then(||{fmt_span.from_inner(InnerSpan{start:inner_span.start,end:inner_span.end})})};",
    "let mut used=vec![false;args.explicit_args().len()];let mut invalid_refs=Vec::new();",
    "enum ArgRef<'a>{Index(usize),Name(&'a str,Option<Span>),}use ArgRef::*;",
    "let mut lookup_arg=|arg:ArgRef<'_>,span:Option<Span>,used_as:PositionUsedAs,kind:FormatArgPositionKind| -> FormatArgPosition {",
    "let index=match arg {Index(index)=>{if let Some(arg)=args.by_index(index){used[index]=true;",
    "Ok(index)}else{invalid_refs.push((index,span,used_as,kind));Err(index)}}",
    "Name(name,span)=>{let name=Symbol::intern(name);if let Some((index,_))=args.by_name(name){if index<args.explicit_args().len(){used[index]=true;} Ok(index)}else{",
    "let span=span.unwrap_or(fmt_span);let ident=Ident::new(name,span);let expr=if is_direct_literal{ecx.expr_ident(span,ident)}else{",
    "};Ok(args.add(FormatArgument{original_span:span,kind:FormatArgumentKind::Captured(ident),expr,}))}}};",
    "FormatArgPosition{index,kind,span}};");
  const code=[
    "let to_span = (inner_span: Range<usize>) => is_source_literal",
    "    ? from_inner(fmt_span, InnerSpan.new(inner_span.start, inner_span.end)) : null;",
    "let used = new Set<usize>();",
    "let invalid_refs: Vec<usize> = [];",
    "type ArgRef = usize | string;",
    "let lookup_arg = (arg: ArgRef, span: Option<Span>, kind: FormatArgPositionKind): FormatArgPosition => {",
    "    let index;",
    '    if (typeof arg === "number") {',
    "        if (args.by_index(arg)) {",
    "            used.add(arg);",
    "            index = indexOk(arg);",
    "        } else {",
    "            invalid_refs.push(arg);",
    "            index = Err(arg);",
    "        }",
    "    } else {",
    "        let name = Symbol.intern(arg);",
    "        let found = args.by_name(name);",
    "        if (found) {",
    "            if (found[0] < args.explicit_args().length) used.add(found[0]);",
    "            index = indexOk(found[0]);",
    "        } else {",
    "            let original_span = span ?? fmt_span;",
    "            let ident = Ident.new(name, original_span);",
    '            if (!is_direct_literal) invalid("FormatNoArgNamed " + name);',
    "            let expr = ecx.expr_ident(original_span, ident);",
    "            index = indexOk(args.add({ original_span, kind: FormatArgumentKind.Captured(ident), expr }));",
    "        }",
    "    }",
    "    return { index, kind, span };",
    "};"];
  return {code,source};
}

export function placeholder(b:string[]){
  const traits=b.indexOf("format_trait"),open=top(b,"{",traits),end=groupEnd(b,open);
  const variants=matchArms(b.slice(open+1,end-1));
  const fallback=variants.pop()!;
  select(fallback.value,"invalid_placeholder_type_error(ecx,format.ty,format.ty_span,fmt_span);");
  const branch=select(b,
    "parse::Piece::NextArgument(parse::Argument{position,position_span,format})=>{",
    "if !unfinished_literal.is_empty(){template.push(FormatArgsPiece::Literal(Symbol::intern(&unfinished_literal)));unfinished_literal.clear();}",
    "let span=parser.arg_places.get(placeholder_index).and_then(|s|to_span(s.clone()));placeholder_index+=1;",
    "let position_span=to_span(position_span);let argument=match position{",
    "parse::ArgumentImplicitlyIs(i)=>lookup_arg(Index(i),position_span,Placeholder(span),FormatArgPositionKind::Implicit,),",
    "parse::ArgumentIs(i)=>lookup_arg(Index(i),position_span,Placeholder(span),FormatArgPositionKind::Number,),",
    "parse::ArgumentNamed(name)=>lookup_arg(Name(name,position_span),position_span,Placeholder(span),FormatArgPositionKind::Named,),};",
    "let alignment=match format.align{parse::AlignUnknown=>None,parse::AlignLeft=>Some(FormatAlignment::Left),parse::AlignRight=>Some(FormatAlignment::Right),parse::AlignCenter=>Some(FormatAlignment::Center),};",
    "let format_trait=match format.ty{");
  const rest=select(b.slice(end),";",
    "let precision=match format.precision{parse::CountIs(n)=>Some(FormatCount::Literal(n)),","parse::CountImplied=>None,};",
    "let width=match format.width{parse::CountIs(n)=>Some(FormatCount::Literal(n)),","parse::CountImplied=>None,};",
    "template.push(FormatArgsPiece::Placeholder(FormatPlaceholder{argument,span,format_trait,format_options:FormatOptions{fill:format.fill,alignment,sign:format.sign.map(|s|match s{parse::Sign::Plus=>FormatSign::Plus,parse::Sign::Minus=>FormatSign::Minus,}),alternate:format.alternate,zero_pad:format.zero_pad,debug_hex:format.debug_hex.map(|s|match s{parse::DebugHex::Lower=>FormatDebugHex::Lower,parse::DebugHex::Upper=>FormatDebugHex::Upper,}),precision,width,},}));}");
  const source=[...branch,...variants.flatMap(a=>a.tokens),"_","=>","{",...select(fallback.value,"invalid_placeholder_type_error(ecx,format.ty,format.ty_span,fmt_span);"),"}","}",...rest];
  const code=[
    'if (typeof piece.data === "string") {',
    "    unfinished_literal.push_str(piece.data);",
    "    continue;",
    "}",
    "let { position, position_span, format } = piece.data;",
    "if (!unfinished_literal.is_empty()) {",
    "    template.push(FormatArgsPiece.Literal(Symbol.intern(unfinished_literal)));",
    "    unfinished_literal.clear();",
    "}",
    "let place = parser.arg_places[placeholder_index];",
    "let span = place ? to_span(place) : null;",
    "placeholder_index += 1;",
    "let pos = to_span(position_span);",
    "let argument;",
    "switch (position.data[0]) {",
    '    case "ArgumentImplicitlyIs": argument = lookup_arg(position.data[1], pos, FormatArgPositionKind.Implicit); break;',
    '    case "ArgumentIs": argument = lookup_arg(position.data[1], pos, FormatArgPositionKind.Number); break;',
    '    case "ArgumentNamed": argument = lookup_arg(position.data[1], pos, FormatArgPositionKind.Named); break;',
    "}",
    "let alignment = format.align === parse.Alignment.AlignLeft ? FormatAlignment.Left",
    "    : format.align === parse.Alignment.AlignRight ? FormatAlignment.Right",
    "    : format.align === parse.Alignment.AlignCenter ? FormatAlignment.Center : null;",
    "let format_trait = (traits ??= new Map([",
    ...variants.map(({pattern,value})=>{
      if(pattern.length!==1 || value.length!==3 || value[0]!=="FormatTrait")throw SyntaxError("format trait");
      return "    ["+pattern[0]+", FormatTrait."+value[2]+"],";
    }),
    "])).get(format.ty) ?? invalid_placeholder_type_error(ecx, format.ty, format.ty_span, fmt_span);",
    'let precision = format.precision === "CountImplied" ? null : format.precision[0] === "CountIs" ? FormatCount.Literal(format.precision[1]) : invalid("unsupported precision");',
    'let width = format.width === "CountImplied" ? null : format.width[0] === "CountIs" ? FormatCount.Literal(format.width[1]) : invalid("unsupported width");',
    "template.push(FormatArgsPiece.Placeholder({",
    "    argument, span, format_trait,",
    "    format_options: {",
    "        fill: format.fill, alignment,",
    "        sign: format.sign === null ? null : format.sign === parse.Sign.Plus ? FormatSign.Plus : FormatSign.Minus,",
    "        alternate: format.alternate, zero_pad: format.zero_pad,",
    "        debug_hex: format.debug_hex === null ? null : format.debug_hex === parse.DebugHex.Lower ? FormatDebugHex.Lower : FormatDebugHex.Upper,",
    "        precision, width,",
    "    },",
    "}));"];
  return {source,code};
}

export function unknownTrait(t:string[],source:string[]){
  const fn=item(t,"fn","invalid_placeholder_type_error"),b=fn.body;
  const open=top(b,"{"),entries=parts(b.slice(open+2,groupEnd(b,open+1)-1));
  const arms=entries.map(v=>{
    if(v.length!==5 || v[0]!=="(" || v[2]!=="," || v[4]!==")")throw SyntaxError("format suggestion");
    return "        ["+v[1]+", "+v[3]+"],";
  });
  const used=select(b,
    "let sp=ty_span.map(|sp|fmt_span.from_inner(InnerSpan::new(sp.start,sp.end)));let suggs=if let Some(sp)=sp{",
    b.slice(open+1,groupEnd(b,open+1)).join(" "),
    ".into_iter().map(|(fmt,trait_name)|diagnostics::FormatUnknownTraitSugg{span:sp,fmt,trait_name}).collect()}else{vec![]};",
    "ecx.dcx().emit_err(diagnostics::FormatUnknownTrait{span:sp.unwrap_or(fmt_span),ty,suggs});");
  source.push(fn.head.join(" ")+" { "+used.join(" ")+" }");
  return ["function invalid_placeholder_type_error(ecx: ExtCtxt, ty: string, ty_span: Option<Range<usize>>, fmt_span: Span): never {",
    "    let sp = ty_span && from_inner(fmt_span, InnerSpan.new(ty_span.start, ty_span.end));",
    "    let suggs = sp ? [",...arms,
    "    ].map(([fmt, trait_name]) => diagnostics.FormatUnknownTraitSugg({ span: sp, fmt, trait_name })) : [];",
    "    throw diagnostics.FormatUnknownTrait({ span: sp ?? fmt_span, ty, suggs });","}",""];
}

export function invalidReferences(t:string[],source:string[]){
  const fn=item(t,"fn","report_invalid_references");
  // The no-snippet branch cannot mark each bad position in the original
  // source. Keep the ordered, deduplicated index list and argument count.
  const used=select(fn.body,
    'let num_args_desc=match args.explicit_args().len(){0=>"no arguments were given".to_string(),1=>"there is 1 argument".to_string(),n=>format!("there are {n} arguments"),};',
    "let mut indexes: Vec<_> = invalid_refs.iter().map(|&(index, _, _, _)| index).collect(); indexes.sort(); indexes.dedup();",
    "let span=if !parser.is_source_literal || parser.arg_places.is_empty(){MultiSpan::from_span(fmt_span)}",";",
    'let arg_list=format!("argument{} {}",pluralize!(indexes.len()),listify(&indexes,|i:&usize|i.to_string()).unwrap_or_default());',
    'e=ecx.dcx().struct_span_err(span,format!("invalid reference to positional {arg_list} ({num_args_desc})"),);e.note("positional arguments are zero-based");',
    "e.emit();");
  source.push(fn.head.join(" ")+" { "+used.join(" ")+" }");
  return ["function report_invalid_references(ecx: ExtCtxt, invalid_refs: Vec<usize>, template: Vec<FormatArgsPiece>, fmt_span: Span, args: FormatArguments, parser: parse.Parser): never {",
    "    let n = args.explicit_args().length;",
    '    let num_args_desc = n === 0 ? "no arguments were given" : n === 1 ? "there is 1 argument" : "there are " + n + " arguments";',
    "    let indexes = indices(invalid_refs);","    indexes.sort();","    indexes = dedup(indexes);",
    "    let span = fmt_span;",
    '    let arg_list = (indexes.length === 1 ? "argument " : "arguments ") + indexes.join(", ");',
    '    let e = ecx.dcx().struct_span_err(span, `invalid reference to positional ${arg_list} (${num_args_desc})`);',
    '    e.note("positional arguments are zero-based");',"    throw e.emit_err();",
    "}",""];
}

export function missingPlaceholders(t:string[],source:string[]){
  const fn=item(t,"fn","report_missing_placeholders");
  const used=select(fn.body,
    "let mut diag=if let &[(span,named)]=&unused[..]{ecx.dcx().create_err(diagnostics::FormatUnusedArg{span,macro_call,named})}else{",
    "let unused_labels=unused.iter().map(|&(span,named)| diagnostics::FormatUnusedArg{span,named,macro_call}).collect();",
    "let unused_spans=unused.iter().map(|&(span,_)| span).collect();",
    "ecx.dcx().create_err(diagnostics::FormatUnusedArgs{fmt:fmt_span,unused:unused_spans,unused_labels,macro_call,})};",
    "diag.emit();");
  source.push(fn.head.join(" ")+" { "+used.join(" ")+" }");
  return ["function report_missing_placeholders(",
    "    ecx: ExtCtxt, unused: Vec<{span: Span, named: bool}>, used: Set<usize>, args: FormatArguments,",
    "    pieces: Vec<parse.Piece>, invalid_refs: Vec<usize>, str_style: Option<usize>, fmt_str: string,",
    "    uncooked_fmt_str: string, fmt_span: Span, macro_call: Span, is_source_literal: bool,",
    "): never {","    let diag;","    if (unused.length === 1) {","        let { span, named } = unused[0];",
    "        diag = ecx.dcx().create_err(diagnostics.FormatUnusedArg({ span, macro_call, named }));",
    "    } else {",
    "        let unused_labels = unused.map(({span, named}) => diagnostics.FormatUnusedArg({ span, named, macro_call }));",
    "        let unused_spans = unused.map(({span}) => span);",
    "        diag = ecx.dcx().create_err(diagnostics.FormatUnusedArgs({ fmt: fmt_span, unused: unused_spans, unused_labels, macro_call }));",
    "    }","    throw diag;","}",""];
}
