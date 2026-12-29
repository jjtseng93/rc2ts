import {LitKind} from "../output/rustc_ast/src/token.partial";
import {buildFragment} from "../src/build-fragment";
import {DUMMY_NODE_ID,Span} from "../src/ast";
import {Expr} from "../output/rustc_ast/src/ast.partial";
import {utilFragment} from "../src/util-fragment";
import {expr_to_spanned_string} from "../output/rustc_builtin_macros/src/util.partial";
import {test,expect} from "bun:test";
import {baseFragment} from "../src/base-fragment";
import {formatAstFragment} from "../src/format-ast-fragment";
import {formatFragment} from "../src/format-fragment";
import {ExtCtxt} from "../src/expand";
import {Session,CompilerInput,StripTokens,new_parser_from_source_str} from "../src/interface";
import {Ident} from "../src/ast";
import {span} from "../src/rules";
import {MacEager} from "../output/rustc_expand/src/base.partial";
import {FormatArgumentKind} from "../output/rustc_ast/src/format.partial";
import {expand_format_args,expand_format_args_nl,make_format_args,parse_args} from "../output/rustc_builtin_macros/src/format.partial";

function tokens(args:string){
  const input="("+args+")";
  const sess=new Session({input:CompilerInput.Str("input",input)});
  const parser=new_parser_from_source_str(sess.psess,"input",input,StripTokens.Nothing);
  const cx=new ExtCtxt(sess,{id:1,lint_node_id:1,is_trailing_mac:false});
  const body=parser.parse_delim_args();
  return {cx,body};
}

function parse(args:string){
  const {cx,body}=tokens(args);
  return {cx,...parse_args(cx,span(body.dspan),body.tokens)};
}

test("format AST, context and macro code regenerate from upstream",async()=>{
  for(const run of [buildFragment,baseFragment,formatAstFragment,formatFragment,utilFragment]){
    const {target,ts}=await run();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const ast=await Bun.file("compiler/rustc_ast/src/format.rs").text();
  expect((await formatAstFragment(ast.replace("pub alternate: bool","pub different: bool"))).ts).toContain("different: bool");
  const source=await Bun.file("compiler/rustc_builtin_macros/src/format.rs").text();
  expect((await formatFragment(source.replace("FormatDuplicateArg","DuplicateName"))).ts).toContain('invalid("DuplicateName")');
});

test("direct format strings preserve escaped text and UTF-8 positions",()=>{
  const text='"嗨👩🏽‍💻\\n"';
  const input=parse(text+",");
  expect(input.is_direct_literal).toBe(true);
  expect(input.fmtstr.span).toEqual({lo:1,hi:1+Buffer.byteLength(text)});
  if(input.fmtstr.kind.tag!=="Lit")throw Error("literal");
  expect(input.fmtstr.kind.lit.symbol).toBe("嗨👩🏽‍💻\\n");
  expect(input.args.all_args()).toEqual([]);
  expect(parse('other!("abc")').is_direct_literal).toBe(false);
});

test("argument lookup keeps positional, named and captured boundaries",()=>{
  const text='"{} {名字}", "🙂", 名字 = f(x)';
  const {args,fmtstr}=parse(text);
  expect(args.unnamed_args()).toHaveLength(1);
  expect(args.named_args()).toHaveLength(1);
  expect(args.by_index(0)).toBe(args.unnamed_args()[0]);
  expect(args.by_name("名字")).toEqual([1,args.by_index(1)!]);
  expect(args.by_name("missing")).toBeNull();
  const start=text.lastIndexOf("名字");
  expect(args.named_args()[0].original_span).toEqual({lo:1+Buffer.byteLength(text.slice(0,start)),hi:1+Buffer.byteLength(text)});
  const ident=Ident.new("captured",fmtstr.span);
  const captured={original_span:fmtstr.span,expr:fmtstr,kind:FormatArgumentKind.Captured(ident)};
  expect(args.add(captured)).toBe(2);
  expect(args.explicit_args()).toHaveLength(2);
  expect(args.all_args()).toHaveLength(3);
  expect(args.by_index(2)).toBeNull();
  expect(args.by_name("captured")).toEqual([2,captured]);
  expect(()=>args.add({...captured,kind:FormatArgumentKind.Normal})).toThrow("captured arguments must be added last");
});

test("malformed format argument lists cannot silently drop input",()=>{
  expect(()=>parse("")).toThrow("FormatRequiresString");
  expect(()=>parse('"a" "b"')).toThrow();
  expect(()=>parse('"", x=a, x=b')).toThrow("FormatDuplicateArg");
  expect(()=>parse('"", x=a, b')).toThrow("PositionalAfterNamed");
  expect(()=>parse('"", x=')).toThrow();
});

test("MacEager turns the result expression into a statement retaining its span",()=>{
  const {fmtstr}=parse('"text"');
  const result=MacEager.expr(fmtstr);
  expect(result.make_expr()).toBe(fmtstr);
  expect(result.make_ty()).toBeNull();
  expect(result.make_items()).toBeNull();
  const stmt=result.make_stmts()![0];
  expect(stmt.span).toEqual(fmtstr.span);
  expect(stmt.kind.tag).toBe("Expr");
});

test("macro conversion retains the original token alongside decoded text",()=>{
  const raw="嗨👩🏽‍💻\\n\\u{1f600}";
  const {cx,fmtstr}=parse('"'+raw+'"');
  const fmt=expr_to_spanned_string(cx,fmtstr,"literal");
  expect(fmt.symbol).toBe("嗨👩🏽‍💻\n😀");
  expect(fmt.style).toBeNull();
  expect(fmt.uncooked_symbol[1]).toBe(raw);
  expect(fmt.span).toEqual({lo:1,hi:3+Buffer.byteLength(raw)});
  expect(()=>expr_to_spanned_string(cx,parse('other!("abc")').fmtstr,"literal")).toThrow("literal");
});

test("macro conversion rejects changes to the upstream literal pattern",async()=>{
  const source=await Bun.file("compiler/rustc_builtin_macros/src/util.rs").text();
  await expect(utilFragment(source.replace("Str(s, style)","Other(s, style)"))).rejects.toThrow("不支援");
});

function template(text:string,nl:boolean){
  const input=parse(text);
  return make_format_args(input.cx,input,nl,input.fmtstr.span);
}

test("literal templates add exactly the requested newline after decoding",()=>{
  const hello=template('"Hello, world!"',true);
  expect(hello.template).toEqual([{tag:"Literal",text:"Hello, world!\n"}]);
  expect(hello.uncooked_fmt_str[1]).toBe("Hello, world!");
  expect(hello.is_source_literal).toBe(false);
  expect(template('""',false).template).toEqual([]);
  expect(template('""',true).template).toEqual([{tag:"Literal",text:"\n"}]);
  const text='嗨👩🏽‍💻{{💡}}$&\\n';
  for(const nl of [false,true]){
    const fmt=template('"'+text+'"',nl);
    expect(fmt.template).toEqual([{tag:"Literal",text:"嗨👩🏽‍💻{💡}$&\n"+(nl?"\n":"")}]);
    expect(fmt.uncooked_fmt_str[1]).toBe(text);
    expect(fmt.span).toEqual({lo:1,hi:3+Buffer.byteLength(text)});
  }
});

test("template errors cannot silently discard arguments or unmatched braces",()=>{
  expect(()=>template('"x","extra"',true)).toThrow("unused format argument");
  expect(()=>template('"x",y="extra"',true)).toThrow("unused format argument");
  expect(()=>template('"🙂}"',false)).toThrow("unmatched `}` found");
  expect(()=>template('"{}"',true)).toThrow("no arguments were given");
  expect(()=>template('"{2}{2}{1}", "one"',false)).toThrow("arguments 1, 2");
  expect(()=>template('"{:bad}", 1',false)).toThrow("unknown format trait");
  expect(()=>template('"x",1,2',true)).toThrow("unused format arguments");
});

test("template extraction checks the upstream newline and preserves the diagnostic",async()=>{
  const source=await Bun.file("compiler/rustc_builtin_macros/src/format.rs").text();
  const {ts}=await formatFragment(source.replace("format argument must be a string literal","expected a literal"));
  expect(ts).toContain('expr_to_spanned_string(ecx, efmt, "expected a literal")');
  await expect(formatFragment(source.replace('format!("{}\\n", fmt.symbol)','format!("{}!", fmt.symbol)'))).rejects.toThrow();
});

test("translated format macro wrappers return expressions for insertion into calls",()=>{
  const text='"你好{{🙂}}\\n"';
  for(const [expand,nl] of [[expand_format_args,false],[expand_format_args_nl,true]] as const){
    const {cx,body}=tokens(text);
    const sp=span(body.dspan);
    const result=expand(cx,sp,body.tokens);
    const expr=result.make_expr();
    if(!(expr instanceof Expr) || expr.kind.tag!=="FormatArgs")throw Error("expression");
    expect(expr.id).toBe(DUMMY_NODE_ID);
    expect(expr.attrs).toEqual([]);
    expect(expr.tokens).toBeNull();
    expect(Span.ctxt(expr.span)).toBe(cx.current_expansion.id);
    expect(Span.ctxt(sp)).toBe(0);
    expect(Span.with_ctxt(expr.span,0)).toEqual(sp);
    expect(expr.kind.fmt.span).toEqual({lo:1,hi:1+Buffer.byteLength(text)});
    expect(expr.kind.fmt.template).toEqual([{tag:"Literal",text:"你好{🙂}\n"+(nl?"\n":"")}]);
    const fn=cx.expr_name(sp,"display");
    const call=cx.expr_call(sp,fn,[expr]);
    if(call.kind.tag!=="Call" || fn.kind.tag!=="Path")throw Error("call");
    expect(call.kind.args[0]).toBe(expr);
    expect(fn.kind.second.segments[0].ident.name).toBe("display");
    const block=cx.block_expr(call);
    expect(block.stmts[0].kind.tag).toBe("Expr");
    expect(block.stmts[0].span).toEqual(sp);
  }
});

test("upstream wrapper flags and builder calls drive generated TypeScript",async()=>{
  const fmt=await Bun.file("compiler/rustc_builtin_macros/src/format.rs").text();
  const changed=fmt.replace("expand_format_args_impl(ecx, sp, tts, true)","expand_format_args_impl(ecx, sp, tts, false)");
  expect((await formatFragment(changed)).ts).not.toContain("tts, true)");
  const build=await Bun.file("compiler/rustc_expand/src/build.rs").text();
  expect((await buildFragment(build.replace("UnOp::Deref, e","UnOp::Not, e"))).ts).toContain("Unary(UnOp.Not, e)");
});

test("format expansion reuses explicit and captured arguments and keeps argument expressions",()=>{
  const fmt=template('"🎈{{{0}}}: {sum} {甲} {甲} {}", a + b, sum = 42',true);
  expect(fmt.arguments.all_args().map(a=>a.kind.tag)).toEqual(["Normal","Named","Captured"]);
  expect(fmt.arguments.all_args()[0].expr.kind.tag).toBe("Binary");
  const captured=fmt.arguments.all_args()[2].expr;
  if(captured.kind.tag!=="Path")throw Error("captured path");
  expect(captured.kind.second.segments[0].ident.name).toBe("甲");
  expect(fmt.template.map(p=>{
    if(p.tag==="Literal")return p.text;
    const i=p.placeholder.argument.index;
    return i.ok?i.value:-1;
  })).toEqual(["🎈{",0,"}: ",1," ",2," ",2," ",0,"\n"]);
});

test("boolean builders use Bool tokens and the requested span",async()=>{
  const {cx}=tokens("");
  const sp={lo:8,hi:12};
  for(const value of [true,false]){
    const e=cx.expr_bool(sp,value);
    if(e.kind.tag!=="Lit")throw Error("expected a literal");
    expect(e.span).toEqual(sp);
    expect(e.kind.lit.kind).toBe(LitKind.Bool);
    expect(e.kind.lit.symbol).toBe(String(value));
    expect(e.kind.lit.suffix).toBe(null);
  }
  const text=await Bun.file("compiler/rustc_expand/src/build.rs").text();
  const swapped=text.replace("if value { kw::True } else { kw::False }","if value { kw::False } else { kw::True }");
  expect((await buildFragment(swapped)).ts).toContain("value ? kw.False : kw.True");
},20000);
