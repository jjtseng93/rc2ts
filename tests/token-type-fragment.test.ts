import {test,expect} from "bun:test";
import {tokenTypeFragment} from "../src/token-type-fragment";
import {TokenType as T,TokenTypeSet,exp} from "../output/rustc_parse/src/parser/token_type.partial";
import {TokenKind as K} from "../output/rustc_ast/src/token.partial";

test("expectation rules regenerate and preserve macro arm order", async()=>{
  const {target,ts}=await tokenTypeFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  // The current Rust source has two Pin arms. Its first one names KwMut.
  expect(exp.Pin).toEqual({kw:"pin",token_type:T.KwMut});
  const rs=await Bun.file("compiler/rustc_parse/src/parser/token_type.rs").text();
  const other=await tokenTypeFragment(rs.replace(/(@kw, Pin,\s*)KwMut/,"$1KwPin"));
  expect(other.ts).toContain('Pin: exp(kw, "pin", T.KwPin)');
},20000);

test("exp resolves punctuators and looks up spellings in rustc_span",()=>{
  expect(exp.OpenParen).toEqual({tok:K.OpenParen,token_type:T.OpenParen});
  expect(exp.Eof).toEqual({tok:K.Eof,token_type:T.Eof});
  expect(exp.Fn.kw).toBe("fn");
  expect(exp.SelfUpper.kw).toBe("Self");
  expect(exp.MacroRules.kw).toBe("macro_rules");
  expect(exp.Underscore.kw).toBe("_");
  expect(exp.MayUnwind.kw).toBe("may_unwind");
  for(const [key,pair] of Object.entries(exp)) {
    if("tok" in pair && pair.tok!==undefined) {
      expect(K[pair.tok as K]).toBe(key);
      expect(T[pair.token_type]).toBe(key);
    } else if("kw" in pair) expect(pair.kw.length).toBeGreaterThan(0);
    else throw Error("missing expectation "+key);
  }
});

test("TokenTypeSet tracks all 114 discriminants independently",()=>{
  const set=TokenTypeSet.new();
  const keys=Object.values(T).filter(k=>typeof k==="number");
  expect(keys.length).toBe(114);
  for(const key of keys) {
    expect(set.is_empty()).toBe(true);
    set.insert(key);
    set.insert(key);
    expect(keys.filter(k=>set.contains(k))).toEqual([key]);
    set.clear();
  }
  for(const key of keys) set.insert(key);
  expect(keys.every(k=>set.contains(k))).toBe(true);
});
