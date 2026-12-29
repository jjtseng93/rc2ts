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
import {FixupContext as Fix} from "../output/rustc_ast_pretty/src/pprust/state/fixup";
import {ExprKind as K,ExprPrecedence as P,type Expr,YieldKind as Y} from "../output/rustc_ast_pretty/src/pprust/state/fixup.api";
import {Delimiter} from "../output/rustc_ast/src/token.partial";
const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_ast_pretty/src/pprust/state/fixup",file=join(compiler,id+".rs");
const parser="rustc_ast/src/util/parser",classify="rustc_ast/src/util/classify";
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("expression contexts derive flags from local updates and resolve both expression classifiers",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-flags-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    const body=read(join(compiler,classify+".rs"));
    expect(similarity(body.slice(0,body.indexOf("pub fn leading_labeled_expr")),read(join(output,classify+".statement.ts"))))
      .toBeGreaterThanOrEqual(.6);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
      const dest=db.target(file);
      const render=(s:string,linked=true)=>translate(s,dest,db.resolver(file,dest,p=>
        linked&&p===join(compiler,parser+".rs")?read(join(output,parser+".ts")):undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(join(output,id+".ts"))).toEndWith(ts);
      if(arch==="x64")continue;
      expect(render(source.replaceAll("parenthesize_exterior_struct_lit","需括號"))).toContain("self.需括號 &&");
      expect(render(source.replaceAll("new_cond","new_condition"))).toContain("function new_condition()");
      expect(render(source.replace("stmt: true","stmt: false"))).toContain("stmt: false}");
      expect(()=>render(source,false)).toThrow();
      for(const [before,after] of [["stmt: bool","stmt: u8"],["..self.leftmost_subexpression()","..self.other()"],
        ["expr.precedence()","expr.other()"],["ExprKind::Ret(..)","ExprKind::Missing(..)"],
        ["YieldKind::Prefix(..)","YieldKind::Postfix(..)"],["struct FixupContext","struct Broken"],
        ["use rustc_ast::util::classify","use unknown::classify"],["expr: &Expr","expr: &str"]]){
        expect(()=>render(source.replace(before,after))).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120000);

function wrongTypes(){
  // @ts-expect-error Range needs the start operand
  const range:Expr["kind"]={tag:K.Range,xs:[]};
  // @ts-expect-error Yield carries its own discriminator
  const yieldExpr:Expr["kind"]={tag:K.Yield,xs:[],mode:Y.Prefix};
  // @ts-expect-error Invalid in DelimArgs
  const invalid:Expr["kind"]={tag:K.MacCall,xs:[],mac_call:{args:{delim:Delimiter.Invisible}}};
  // @ts-expect-error Binary needs both operands
  const binary:Expr["kind"]={tag:K.Binary,xs:[]};
}

test("statement boundaries, jumps and operator precedence preserve value semantics",()=>{
  const cond=Fix.new_cond(),left=Fix.leftmost_subexpression(Fix.new_stmt());
  expect(left.stmt).toBe(false);
  expect(left.leftmost_subexpression_in_stmt).toBe(true);
  expect(Fix.leftmost_subexpression_with_dot(left).stmt).toBe(true);
  expect(Fix.rightmost_subexpression(left).next_operator_can_continue_expr).toBe(true);
  expect(Fix.rightmost_subexpression(cond).parenthesize_exterior_struct_lit).toBe(true);
  const p=()=>P.Unambiguous;
  const prefix:Expr={kind:{tag:K.Yield,xs:[],yield_kind:Y.Prefix},precedence:p};
  const postfix:Expr={kind:{tag:K.Yield,xs:[],yield_kind:Y.Postfix},precedence:p};
  expect(Fix.precedence(cond,prefix)).toBe(P.Prefix);
  expect(Fix.precedence(cond,postfix)).toBe(P.Unambiguous);
  expect(Fix.precedence(left,prefix)).toBe(P.Unambiguous);
  expect(Fix.precedence(Fix.leftmost_subexpression_with_operator(left,true),prefix)).toBe(P.Jump);
  expect(Fix.precedence(cond,{kind:{tag:K.Range,xs:[],start:postfix},precedence:p})).toBe(P.Unambiguous);
  expect(Fix.would_cause_statement_boundary(left,{kind:{tag:K.MacCall,xs:[],mac_call:{args:{delim:Delimiter.Bracket}}},precedence:p})).toBe(false);
});

test("pretty printer, parser and statement projections run together under JIT and AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-expression-flags-"));
  try{
    const entry=join(import.meta.dir,"fixup-aot.ts"),native=buildProbe(dir,entry);
    expect(native.causes,native.log).toBe(0);
    const run=(cmd:string[])=>{
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      return result.stdout.toString().trim().split("\n");
    };
    const actual=run([process.execPath,entry]);
    expect(run([native.probe])).toEqual(actual);
    expect(actual).toHaveLength(10);
    expect(actual).toContain([K.If,true,true,false,P.Unambiguous,P.Unambiguous,P.Unambiguous,false].join(" "));
    expect(actual).toContain([K.MacCall,true,false,false,P.Unambiguous,P.Unambiguous,P.Unambiguous,false].join(" "));
    expect(actual).toContain([K.Yield,false,false,false,P.Prefix,P.Jump,P.Unambiguous,false].join(" "));
    expect(actual).toContain([K.Binary,false,false,true,P.Product,P.Product,P.Product,false].join(" "));
  }finally{rmSync(dir,{recursive:true,force:true});}
},240000);
