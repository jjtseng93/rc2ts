import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {AssocOp,Assign,Cast,Binary,AssignOp,Range,Fixity,ExprPrecedence} from "../output/rustc_ast/src/util/parser";
import {bin_is_comparison,ExprKind,MatchKind,RangeLimits,AssignOpKind,BinOpKind,type Expr} from "../output/rustc_ast/src/ast.expr";
import {Token,TokenKind,IdentKind} from "../output/rustc_ast/src/token.partial";
import {TokenPair} from "../src/token-compat";
const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_ast/src",file=join(compiler,id,"util/parser.rs");
const target=join(output,id,"util/parser.ts"),read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("operator declarations follow their enum order and resolved match arms",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-operators-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
      const dest=db.target(file);
      const render=(s:string)=>translate(s,dest,db.resolver(file,dest,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(target)).toEndWith(ts);
      if(arch==="x64")continue;
      const changed=render(source.replaceAll(/\bt\b/g,"運算子").replace("Binary(BinOpKind::Add)","Binary(BinOpKind::Sub)"));
      expect(changed).toContain("operators.get(運算子.kind)");
      expect(changed).toContain("[token.Plus, Some(Binary(BinOpKind.Sub))]");
      const reordered=render(source.replace("Binary(BinOpKind),","AssignOp(AssignOpKind),").replace("AssignOp(AssignOpKind),\n    /// `=`","Binary(BinOpKind),\n    /// `=`"));
      expect(reordered).toContain("AssignOp = AssocOp.at(0), Binary = AssocOp.at(1)");
      expect(()=>render(source.replace("Binary(BinOpKind),","Binary(AssignOpKind),"))).toThrow();
      expect(()=>render(source.replace("token::Plus ","token::PlusEq "))).toThrow();
      expect(()=>render(source.replace("token::Plus ","token::Ident "))).toThrow();
      expect(()=>render(source.replace("BinOpKind::Add)","BinOpKind::Missing)"))).toThrow();
      expect(()=>render(source.replace("MatchKind::Postfix","MatchKind::Prefix"))).toThrow();
      expect(()=>render(source.replace("binop.is_comparison()","false"))).toThrow();
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

function wrongTypes(expr:Expr){
  // @ts-expect-error unit variant
  AssocOp.at(2);
  // @ts-expect-error payload required
  AssocOp.of(4);
  // @ts-expect-error separate operator types
  Binary(AssignOpKind.AddAssign);
  // @ts-expect-error binary discriminants only
  bin_is_comparison(AssignOpKind.AddAssign);
  // @ts-expect-error match requires a mode
  const x:Expr={kind:{tag:ExprKind.Match,xs:[expr]}};
  // @ts-expect-error only matches have a mode
  const y:Expr={kind:{tag:ExprKind.Cast,xs:[expr],mode:MatchKind.Postfix}};
}

test("Rust cast keyword, comparison and range operators remain distinct",()=>{
  const sp={lo:0,hi:1};
  const kw=(s:string,k:IdentKind)=>AssocOp.from_token(Token.new(new TokenPair(TokenKind.Ident,s,k),sp));
  expect(kw("as",IdentKind.Raw)).toBeNull();
  expect(kw("運算子",IdentKind.Normal)).toBeNull();
  expect(kw("as",IdentKind.Normal)?.eq(Cast)).toBe(true);
  expect(AssocOp.from_token(Token.new(TokenKind.DotDotEq,sp))?.eq(Range(RangeLimits.Closed))).toBe(true);
  expect(AssocOp.from_token(Token.new(TokenKind.LArrow,sp))?.eq(Binary(BinOpKind.Lt))).toBe(true);
  expect(Assign.eq(AssignOp(AssignOpKind.AddAssign))).toBe(false);
  expect(AssocOp.of(3).precedence()).toBe(ExprPrecedence.Cast);
  expect(AssocOp.of(2).fixity()).toBe(Fixity.Right);
});

test("full parser and shared legacy operator caller on JIT and native",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-operators-probe-"));
  try{
    for(const path of [target,join(output,id,"ast.expr.ts"),join(output,id,"ast.edges.ts")])
      expect(auditProbe(work,path).causes).toBe(0);
    for(const [name,expected] of [["operators","4 0 false false 2 2\n4 1 false false 2 2\n0 13 true false 5 2\n3 null false false 12 0\n2 null false true 1 1\n1 9 false true 1 1\n0 0 false false 10 0\nnone\nfalse true\ntrue false\ntrue true true true 1"],["operators-shared","29"]]){
      const caller=join(import.meta.dir,name+"-aot.ts"),native=buildProbe(work,caller);
      expect(native.causes,native.log).toBe(0);
      const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
      expect(jit.exitCode,jit.stderr.toString()).toBe(0);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe(jit.stdout.toString());
      expect(run.stdout.toString().trim()).toBe(expected);
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("a standalone parser emits the real keyword table and token operations into an empty output",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-operators-empty-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    const db=moduleIndex(compiler,work,hostCfg("arm64","linux"),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
    const dest=db.target(file),config=join(work,"tsconfig.json");
    const ts=translate(source,dest,db.resolver(file,dest,()=>undefined,true));
    const files=new Map([[file,ts]]);
    await Bun.write(dest,ts);
    await db.writePaths(files);
    const token=join(work,id,"token.partial.ts"),kw=join(work,"rustc_span/src/symbol.kw.ts");
    const symbols=read(join(output,"rustc_span/src/symbol.partial.ts"));
    expect(symbols).toContain(read(kw).replace(/^\/\/ Generated by rc2ts\.\n/,""));
    expect(read(token)).toEndWith(read(join(output,id,"token.partial.ts")).replace(/^\/\/ Generated by rc2ts\.\n/,"")
      .replace('"../../../src/token-compat"','"@rc2ts/token-compat"'));
    expect(read(config)).toContain('"@rc2ts/token-compat"');
    for(const entry of [kw,token,dest])expect(auditProbe(work,entry,config).causes).toBe(0);
    await db.writePaths(files,true);
    await Bun.write(token,"// local token\n");
    await expect(db.writePaths(files,true)).rejects.toThrow();
    expect(read(token)).toBe("// local token\n");
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);
