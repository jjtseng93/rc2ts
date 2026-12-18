import {expect,test} from "bun:test";
import {macroSource} from "../src/macro-source";
import {quotedFragment} from "../src/quoted-fragment";
import {CompilerInput,Session,StripTokens,new_parser_from_source_str} from "../src/interface";
import {Edition,token,kw} from "../src/quoted";
import {KleeneOp} from "../output/rustc_expand/src/mbe.partial";
import {parse_one_tt,RulePart} from "../output/rustc_expand/src/mbe/quoted.partial";
import {compute_locs} from "../output/rustc_expand/src/mbe/macro_parser.partial";

function quote(input:string,part=RulePart.Pattern) {
  const sess=new Session({input:CompilerInput.Str("test",input)});
  const p=new_parser_from_source_str(sess.psess,"test",input,StripTokens.Nothing);
  const tree=parse_one_tt(p,part,sess,null,Edition.Edition2024);
  expect(p.token.kind).toBe(token.Eof);
  if(tree.tag!=="Delimited")throw Error("expected delimited rule");
  return tree.delimited.tts;
}

test("quoting follows the source Kleene operator mapping",async()=>{
  const {ts,target}=await quotedFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const input=await Bun.file("compiler/rustc_expand/src/mbe/quoted.rs").text();
  const modified=await quotedFragment(input.replace("token::Star => Some(KleeneOp::ZeroOrMore)","token::Star => Some(KleeneOp::OneOrMore)"));
  expect(modified.ts).toContain("case token.Star: return KleeneOp.OneOrMore;");
});

test("extract top-level rules without accepting matches inside nested modules or comments",()=>{
  const def='macro_rules! m { () => { "中🙂}" }; }';
  expect(macroSource('mod a { '+def+' } // '+def+'\n'+def,"m")).toBe(def);
  expect(()=>macroSource(def+def,"m")).toThrow("ambiguous");
  expect(()=>macroSource(def,"missing")).toThrow("missing");
});

test("repetition declaration tracks the symbol and UTF-8 span",()=>{
  const input='($($參數:tt),+)';
  const trees=quote(input);
  const repeat=trees[0];
  if(repeat.tag!=="Sequence")throw Error("missing repetition");
  expect(repeat.seq.num_captures).toBe(1);
  expect(repeat.seq.separator?.kind).toBe(token.Comma);
  expect(repeat.seq.kleene.op).toBe(KleeneOp.OneOrMore);
  const decl=repeat.seq.tts[0];
  if(decl.tag!=="MetaVarDecl")throw Error("missing declaration");
  expect(decl.decl.name.name).toBe("參數");
  expect(decl.decl.span).toEqual({lo:3,hi:3+Buffer.byteLength("$參數:tt")});
  expect(compute_locs(trees).at(0).data).toMatchObject({num_metavar_decls:1,idx_first_after:4});
});

test("macro body distinguishes $crate from a repeated capture",()=>{
  const body=quote('{$crate::emit!($($arg)*)}',RulePart.Body);
  const first=body[0],args=body[4];
  if(first.tag!=="Token" || args.tag!=="Delimited")throw Error("body");
  expect(first.token.ident()?.id.name).toBe(kw.DollarCrate);
  const repeat=args.delimited.tts[0];
  if(repeat.tag!=="Sequence")throw Error("repeat");
  expect(repeat.seq.num_captures).toBe(0);
  expect(repeat.seq.tts[0].ident?.name).toBe("arg");
  expect(repeat.seq.kleene.op).toBe(KleeneOp.ZeroOrMore);
});

test("reject missing fragments, unsupported fragments and invalid repetition",()=>{
  for(const source of ["($a)","($a:expr)","($a:)","($($a:tt))","($($a:tt),?)","($($a:tt),;)"])
    expect(()=>quote(source)).toThrow();
  expect(quote("($($a:tt)?)")[0].seq?.kleene.op).toBe(KleeneOp.ZeroOrOne);
});
