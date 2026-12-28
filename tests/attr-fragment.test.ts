import {functionItem} from "../src/ast";
import {expect,test} from "bun:test";
import {attrFragment,parserAttrFragment} from "../src/attr-fragment";
import {ParseSess} from "../src/parse-compat";
import {new_parser_from_source_str,StripTokens} from "../src/interface";
import {AttrId} from "../src/ast";
import {AttrStyle} from "../output/rustc_ast/src/ast.partial";
import {CommentKind} from "../output/rustc_ast/src/token.partial";
import {mk_doc_comment} from "../output/rustc_ast/src/attr/mod.partial";

test("attribute generator follows upstream counter and doc fields",async()=>{
  const {target,ts}=await attrFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_ast/src/attr/mod.rs").text();
  const changed=await attrFragment(source.replace("AttrIdGenerator(AtomicU32::new(0))","AttrIdGenerator(AtomicU32::new(4))")
    .replace("self.0.fetch_add(1, Ordering::Relaxed)","self.0.fetch_add(2, Ordering::Relaxed)"));
  expect(changed.ts).toContain("AtomicU32.new(4)");
  expect(changed.ts).toContain("fetch_add(2, Ordering.Relaxed)");
  expect(AttrId.from_u32(0xffff_ff00)).toBe(0xffff_ff00);
  expect(()=>AttrId.from_u32(0xffff_ff01)).toThrow(RangeError);
});

test("each parse session owns the ID sequence, doc text is not normalized",()=>{
  const a=new ParseSess(),b=new ParseSess(),text="e\u0301中文👨‍👩‍👧🇹🇼",span={lo:11,hi:11+Buffer.byteLength(text)+5};
  for(const [psess,id] of [[a,0],[a,1],[b,0],[a,2]] as const){
    const doc=mk_doc_comment(psess.attr_id_generator,CommentKind.Block,AttrStyle.Inner,text,span);
    expect(doc).toMatchObject({id,span,style:AttrStyle.Inner,kind:{first:CommentKind.Block,second:text}});
  }
});

function parser(source:string){
  return new_parser_from_source_str(new ParseSess(),"🦀.rs",source,StripTokens.Shebang);
}

test("the projected attribute loops follow upstream diagnostics and require the doc branch",async()=>{
  const {ts,target}=await parserAttrFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/attr.rs").text();
  const edited=source.replace("expected outer doc comment","expected outer 📖").replace("err.code(E0753)","err.code(E0123)");
  const changed=await parserAttrFragment(edited);
  expect(changed.ts).toContain('"expected outer 📖"');
  expect(changed.ts).toContain('err.code("E0123")');
  await expect(parserAttrFragment(source.replace("token::DocComment(","token::Other("))).rejects.toThrow(SyntaxError);
});

test("attach inner and outer docs to their own crate, item and macro in order",()=>{
  const {Line,Block}=CommentKind,{Inner,Outer}=AttrStyle;
  const docs=[
    ["//! 你好👩🏽‍💻",Line,Inner],["/*! 🇹🇼 /* 巢狀 */ */",Block,Inner],
    ["/// e\u0301",Line,Outer],["/** 🧑‍🚀 */",Block,Outer],
    ["//! 函式",Line,Inner],["/*! 📖 */",Block,Inner],
    ["/// 🦀",Line,Outer],["/** 🧡 */",Block,Outer],
  ] as const;
  const d=docs.map(entry=>entry[0]);
  const source=[d[0],"//普通",d[1],"/**/",d[2],"/*** 分隔 */",d[3],"fn main(){",
    d[4],d[5],"////",d[6],d[7],'println!("/// /* */");',"}","fn next() {}"].join("\n");
  const krate=parser(source.replaceAll("\n","\r\n")).parse_crate_mod();
  const main=krate.items[0],stmt=functionItem(main.kind).body?.stmts[0].kind;
  if(stmt?.tag!=="MacCall")throw Error("missing println");
  const expected=docs.map(([text,kind,style],id)=>{
    const lo=Buffer.byteLength(source.slice(0,source.indexOf(text)));
    const content=kind===Line?text.slice(3):text.slice(3,-2);
    return {kind:{first:kind,second:content},id,style,span:{lo,hi:lo+Buffer.byteLength(text)}};
  });
  expect(krate.attrs).toMatchObject(expected.slice(0,2));
  expect(main.attrs).toMatchObject(expected.slice(2,6));
  expect(stmt.data.attrs).toMatchObject(expected.slice(6));
  expect(krate.items[1].attrs).toEqual([]);
  expect(main.span.lo).toBe(Buffer.byteLength(source.split("fn main")[0]));
  expect(krate.spans.inject_use_span.lo).toBe(expected[2].span.lo);
});

test("outer attribute parsing leaves the next token in place and remembers the token index",()=>{
  const p=parser("//!\n/*!*/\n///\n/** */fn main(){}");
  expect(p.parse_inner_attributes().map(a=>a.kind.second)).toEqual(["",""]);
  const before=p.num_bump_calls;
  const {attrs,start_pos}=p.parse_outer_attributes();
  expect(start_pos).toBe(before);
  expect(attrs.map(a=>a.kind.second)).toEqual([""," "]);
  expect(p.num_bump_calls).toBe(before+2);
  expect(p.token.ident()?.id.name).toBe("fn");
  expect(p.parse_outer_attributes().attrs).toEqual([]);
  expect(p.num_bump_calls).toBe(before+2);
});

test("large Unicode doc sections keep all text and byte positions",()=>{
  const line="//! 甲🇹🇼e\u0301\n",block="/*! 👩🏽‍💻 /* nested */ */",prefix=(line+block).repeat(2048);
  const krate=parser(prefix+"fn main() {}").parse_crate_mod();
  expect(krate.attrs.length).toBe(4096);
  const end=Buffer.byteLength(prefix);
  expect(krate.attrs[4094].kind.second).toBe(line.slice(3,-1));
  expect(krate.attrs[4095].kind.second).toBe(block.slice(3,-2));
  expect(krate.attrs[4095].span).toEqual({lo:end-Buffer.byteLength(block),hi:end});
  expect(krate.items[0].span.lo).toBe(end);
});

test("misplaced and dangling docs report the last relevant UTF-8 byte position",()=>{
  for(const [before,bad,after,message] of [
    ["/// 外👩🏽‍💻\n","//! 內","\nfn main() {}","E0753"],
    ['fn main(){println!("é");',"/*! 🤔 */","}","E0753"],
    ["fn main() {}\n/// 第一行\n","/** 🦀 */","","expected item after doc comment"],
    ["fn main(){\n/// e\u0301\n","/// 🦀","\n}","E0585"],
    ["fn main(){","/** 無 */",";}","E0585"],
  ]){
    const run=()=>parser(before+bad+after).parse_crate_mod();
    expect(run).toThrow(message);
    expect(run).toThrow("at byte "+Buffer.byteLength(before));
  }
  expect(()=>parser("{//! misplaced\n}").parse_block()).toThrow("inner attribute");
  for(const source of ["fn /*! wrong */ main() {}","#[test] fn main() {}","/// doc\n#[cfg(any())] fn f(){}"])
    expect(()=>parser(source).parse_crate_mod()).toThrow();
});

test("streams and the parser can initialize independently with doc attributes",()=>{
  // Each import must run in a fresh module graph, before any other test loads it.
  for(const first of ["./src/token-compat","./src/stream","./src/ast","./output/rustc_ast/src/tokenstream.partial","./src/parse-compat"]){
    const result=Bun.spawnSync([process.execPath,"-e",`
      await import(${JSON.stringify(first)});
      const {ParseSess}=await import("./src/parse-compat");
      const {StripTokens,new_parser_from_source_str}=await import("./src/interface");
      const p=new_parser_from_source_str(new ParseSess(),"註解.rs","//! 👩🏽‍💻\\nfn main() {}",StripTokens.Shebang);
      console.log(p.parse_crate_mod().attrs[0].kind.second);
    `]);
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe(" 👩🏽‍💻\n");
  }
});
