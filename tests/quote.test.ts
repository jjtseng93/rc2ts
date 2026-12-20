import { queryArguments } from "../src/query-imports";
import { procSections } from "../src/proc-imports";
import { characterConstructor, symbolTokens, symbolRanges } from "../src/symbol-imports";
import { moduleIndex } from "../src/modules";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { quoteExpander } from "../src/quote-imports";
import { traitExpander } from "../src/trait-imports";
import { groupEnd, rustTokens } from "../src/rust";

const indexSource=readFileSync("compiler/rustc_index_macros/src/newtype.rs","utf8");
const traits=readFileSync("compiler/rustc_macros/src/extension.rs","utf8");

test("syn reader uses the delegated parser and its returned template, including custom constants",()=>{
  const renamed=indexSource.replace("fn newtype(","fn define(")
    .replaceAll("from_u32","from_bits")
    .replace("0xFFFF_FF00","0xABCD");
  const expand=quoteExpander(rustTokens(renamed),"define")!;
  const result=expand(rustTokens(`#[derive(Extra)] #[debug_format="索引🦀{}"] #[default] #[orderable]
    pub(crate) struct Index {
      #[allow(dead_code)] const BASE = 7;
      const END = (1 + 8);
    }`))!.join(" ");
  expect(result).toContain("# [ derive ( Extra ) ]");
  expect(result).toContain("pub ( crate ) struct Index");
  expect(result).toContain("# [ allow ( dead_code ) ] pub ( crate ) const BASE : Index = Index :: from_bits ( 7 ) ;");
  expect(result).toContain("const END : Index = Index :: from_bits ( ( 1 + 8 ) ) ;");
  expect(result).toContain("MAX_AS_U32 : u32 = 0xABCD");
  expect(result).toContain("Default for Index");
  expect(result).toContain("Ord for Index");
  expect(result).not.toContain("Encodable");
  expect(result).toContain('"索引🦀{}"');
});

test("conditional quotes and input errors remain separate from unsupported programs",()=>{
  const expand=quoteExpander(rustTokens(indexSource),"newtype")!;
  const tokens=expand(rustTokens("#[max=0x7FFF_FFFF] #[encodable] #[gate_rustc_only] pub struct N {}"))!;
  expect(tokens.join(" ")).toContain('cfg ( feature = "nightly" )');
  expect(tokens.join(" ")).toContain("MAX_AS_U32 : u32 = 0x7FFF_FFFF");
  expect(tokens).toContain("Encodable");
  expect(tokens).not.toContain("Default");
  expect(tokens).not.toContain("Ord");
  expect(()=>expand(rustTokens("#[max=2] #[max=3] struct A {}"))).toThrow("重複屬性");
  expect(()=>expand(rustTokens("struct A { const B = ; }"))).toThrow("缺少常數值");
  expect(expand(rustTokens("struct A {} trailing"))).toBeUndefined();
  expect(quoteExpander(rustTokens(indexSource.replace("input.0.into()", "custom(input)")),"newtype")).toBeUndefined();
  expect(quoteExpander(rustTokens(indexSource.replace("Ok(Self(quote!", "change(); Ok(Self(quote!")),"newtype")).toBeUndefined();
});

test("trait template separates headers from implementations and keeps generics, where clauses and patterns",()=>{
  const expand=traitExpander(rustTokens(traits),"extension")!;
  const tokens=expand(rustTokens("pub(super) trait Methods<T>"),rustTokens(`impl<T> Wrapper<T> where T: Clone {
    const N: usize = 2;
    #[inline] #[must_use] fn get(mut self, (a,b): (T,T), ref mut key: T) -> T { key }
    fn set(&mut self, _: T) { }
  }`))!;
  const end=groupEnd(tokens,tokens.indexOf("{"));
  const declaration=tokens.slice(0,end).join(" ");
  expect(declaration).toContain("pub ( super ) trait Methods < T >");
  expect(declaration).toContain("const N : usize ;");
  expect(declaration).toContain("# [ must_use ] fn get ( self , __arg1 : ( T , T ) , key : T ) -> T ;");
  expect(declaration).toContain("fn set ( & mut self , __arg1 : T ) ;");
  expect(declaration).not.toContain("inline");
  const implementation=tokens.slice(end).join(" ");
  expect(implementation).toContain("impl < T > Methods < T > for Wrapper < T > where T : Clone");
  expect(implementation).toContain("const N : usize = 2 ;");
  expect(implementation).toContain("fn get ( mut self , ( a , b )");
  expect(expand(rustTokens("pub trait X"),rustTokens("impl Foo for Bar {}"))).toBeUndefined();
  expect(traitExpander(rustTokens(traits.replace("#vis trait #trait_", "trait Other")),"extension")).toBeUndefined();
});

test("query signatures and modifiers are interpolated before the macro_rules match",()=>{
  const t=rustTokens(readFileSync("compiler/rustc_macros/src/query.rs","utf8"));
  const expand=(s:string)=>queryArguments(t,"rustc_queries",rustTokens(s),["queries","non_queries"]);
  const args=expand(`query one(k: (A, B),) -> Result<Vec<(A,B)>, ErrorGuaranteed> {
    desc { "項目 🦀 {}", k } cache_on_disk
  }
  query unit(_: DefId) { desc { "unit" } }
  non_query Other`)!.join(" ");
  expect(args).toContain("fn one ( ( A , B ) ) -> Result < Vec < ( A , B ) > , ErrorGuaranteed >");
  expect(args).toContain("cache_on_disk : true");
  expect(args).toContain("returns_error_guaranteed : true");
  expect(args).toContain('format ! ( "項目 🦀 {}" , k )');
  expect(args).toContain("fn unit ( DefId ) -> ( )");
  expect(args).toContain("non_queries { Other , }");
  expect(()=>expand('query q(_: A) { desc { "a" } feedable eval_always }')).toThrow("衝突");
  expect(()=>expand('query q(_: A) { desc { "a" } feedable feedable }')).toThrow("重複");
  expect(expand('query q(_: A) { desc { "a" } unknown }')).toBeUndefined();
});

test("real query callbacks generate modules, variants, and key/value type aliases",()=>{
  const m=moduleIndex("compiler","output");
  const file="compiler/rustc_middle/src/lib.rs";
  const get=(p:string)=>m.resolvePath(file,["crate",...p.split("::")]);
  const key=get("queries::type_of::Key");
  expect(key?.kind).toBe("type");
  expect(key?.inline).toEqual(["type_of"]);
  expect(key?.expansion?.origin).toContain("define_query_api");
  expect(get("queries::type_of::Value")?.kind).toBe("type");
  expect(get("queries::missing_query::Key")).toBeUndefined();
  const dep=get("dep_graph::DepKind");
  expect(dep?.expansion?.origin).toContain("define_dep_nodes");
  expect(dep?.expansion?.tokens).toContain("type_of");
  expect(dep?.expansion?.tokens).toContain("CompileCodegenUnit");
  const item=m.resolvePath("compiler/rustc_query_impl/src/lib.rs",["crate","query_vtables","make_query_vtables"]);
  expect(item?.expansion?.origin).toContain("define_queries");
},15000);

test("symbol expansion respects source order, reserved ASCII values and explicitly bound environment",()=>{
  const source=rustTokens(readFileSync("compiler/rustc_macros/src/symbols.rs","utf8"));
  const sections=procSections(source,"symbols");
  const args=rustTokens('Keywords { Start: "start", } Symbols { name, release: env!("VERSION"), last: "中文🦀", }');
  const bases=new Map<string,string>();
  expect(symbolTokens(source,sections,args,new Map(),undefined,bases)).toBeUndefined();
  expect([...bases.values()]).toEqual(["0123456789","ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz"]);
  const tokens=rustTokens(readFileSync("compiler/rustc_span/src/symbol.rs","utf8"));
  const at=tokens.findIndex((v,i)=>v==="fn" && tokens[i+1]==="ascii_letter_digit");
  const ranges=symbolRanges(tokens,at)!;
  expect(ranges.map(r=>bases.get(r.base))).toEqual([...bases.values()]);
  const wrong=tokens.slice();
  wrong[wrong.indexOf("-",at)]="+";
  expect(symbolRanges(wrong,at)).toBeUndefined();
  const ctor=tokens.findIndex((v,i)=>v==="fn"&&tokens[i+1]==="character");
  expect(characterConstructor(tokens,ctor)).toBe("ascii_letter_digit");
  const renamed=tokens.map(v=>v==="ascii_letter_digit"?"尋找":v==="buf"?"位元組":v==="c"?"字元":v);
  expect(characterConstructor(renamed,ctor)).toBe("尋找");
  for(const name of ["encode_utf8","intern","MAX_LEN_UTF8","unwrap_or_else"]){
    const changed=tokens.slice();
    changed[changed.indexOf(name,ctor)]="other";
    expect(characterConstructor(changed,ctor)).toBeUndefined();
  }
  const changed=source.slice();
  changed[changed.lastIndexOf("prefill_letters")]="other";
  const unverified=new Map<string,string>();
  symbolTokens(changed,sections,args,new Map(),undefined,unverified);
  expect(unverified.size).toBe(0);
  const expand=(version:string)=>symbolTokens(source,sections,args,new Map([["VERSION",version]]))!.join(" ");
  expect(expand("1.0.0")).toContain("const release : Symbol = Symbol :: new ( 65 )");
  expect(expand("1.0.0")).toContain("PREDEFINED_SYMBOLS_COUNT : u32 = 66");
  expect(expand("中文🦀")).toContain("const release : Symbol = Symbol :: new ( 2 )");
  expect(expand("中文🦀")).toContain("PREDEFINED_SYMBOLS_COUNT : u32 = 65");
  expect(()=>symbolTokens(source,sections,rustTokens('Keywords { A: "dup" } Symbols { dup }'),new Map())).toThrow("重複符號值");
});
