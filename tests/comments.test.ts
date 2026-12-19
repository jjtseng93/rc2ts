import {expect,test} from "bun:test";
import {Cursor,DocStyle,FrontmatterAllowed,TokenKind as K,strip_shebang,tokenize} from "../output/rustc_lexer/src/lib.partial";

const scan=(source:string)=>[...tokenize(source,FrontmatterAllowed.Yes)];
const unicode="臺灣👩🏽‍💻🇹🇼e\u0301🧑‍🚀";
const {Inner,Outer}=DocStyle;

test("low-level lexer distinguishes all doc markers, longer separators and empty comments",()=>{
  for(const [prefix,doc_style] of [["//",null],["///",Outer],["//!",Inner],["////",null],["/////",null]] as const){
    for(const suffix of [""," "+unicode,' "/*" \0 */ \r']){
      const text=prefix+suffix;
      const line={kind:{tag:K.LineComment,doc_style},len:Buffer.byteLength(text)};
      expect(scan(text)).toEqual([line]);
      expect(scan(text+"\nx")).toEqual([line,{kind:K.Whitespace,len:1},{kind:K.Ident,len:1}]);
    }
  }
  for(const [text,doc_style] of [["/**/",null],["/***/",null],["/****/",null],["/*!*/",Inner],
    ["/* "+unicode+" */",null],["/** "+unicode+" */",Outer],["/*! "+unicode+" */",Inner],
    ["/*** "+unicode+" */",null],["/**! text */",Outer],["/*/**/*/",null]] as const){
    expect(scan(text+"+")).toEqual([
      {kind:{tag:K.BlockComment,doc_style,terminated:true},len:Buffer.byteLength(text)},
      {kind:K.Plus,len:1}
    ]);
  }
});

test("nested comments track depth independently of contents, byte length and termination",()=>{
  for(const [prefix,doc_style] of [["/* ",null],["/** ",Outer],["/*! ",Inner]] as const){
    const body=prefix+unicode+' " // /* one /*! two */ /** three */ */';
    for(const terminated of [true,false]){
      const text=body+(terminated?" */":"");
      expect(scan(text)).toEqual([{kind:{tag:K.BlockComment,doc_style,terminated},len:Buffer.byteLength(text)}]);
    }
  }
  const depth=5000,block="/*".repeat(depth)+unicode+"*/".repeat(depth);
  expect(scan(block+"*/")).toEqual([
    {kind:{tag:K.BlockComment,doc_style:null,terminated:true},len:Buffer.byteLength(block)},
    {kind:K.Star,len:1},{kind:K.Slash,len:1}
  ]);
  expect(scan(block.slice(0,-2))[0].kind).toMatchObject({terminated:false});
});

test("UTF-8 line scanning preserves absolute byte counts and the next Unicode scalar",()=>{
  const line="// "+unicode+"\r\n";
  const cursor=Cursor.new(line.repeat(1024)+"函式",FrontmatterAllowed.No);
  for(let i=0;i<1024;i++){
    expect(cursor.advance_token().len).toBe(Buffer.byteLength(line)-1);
    expect(cursor.advance_token().kind).toBe(K.Whitespace);
  }
  expect(cursor.first()).toBe("函");
  expect(cursor.advance_token()).toEqual({kind:K.Ident,len:6});
  expect(cursor.is_eof()).toBeTrue();
});

test("shebang lookahead skips ordinary comments but keeps documentation significant",()=>{
  expect(strip_shebang("#!/* "+unicode+" */ [cfg(test)]")).toBeNull();
  expect(strip_shebang("#! // "+unicode+"\n [cfg(test)]")).toBeNull();
  const withDoc="#! /*! "+unicode+" */ [x]";
  expect(strip_shebang(withDoc)).toBe(Buffer.byteLength(withDoc));
});
