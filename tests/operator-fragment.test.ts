import {expect,test} from "bun:test";
import {operatorFragment} from "../src/operator-fragment";
import {astFragment} from "../src/ast-fragment";
import {AssocOp,Fixity,ExprPrecedence} from "../output/rustc_ast/src/util/parser.partial";
import {Token,TokenKind as K,type TokenKindValue} from "../output/rustc_ast/src/token.partial";
import {bin_as_str,assign_as_str,from_assign,bin_precedence,BinOpKind} from "../output/rustc_ast/src/ast.partial";

test("operator spelling, precedence and token arms come from both upstream modules",async()=>{
  const fragment=await operatorFragment();
  expect(fragment.ts).toBe(await Bun.file(fragment.target).text());
  const ast=await Bun.file("compiler/rustc_ast/src/ast.rs").text();
  expect((await astFragment(ast.replace("Add | Sub => ExprPrecedence::Sum","Add | Sub => ExprPrecedence::Product"))).ts)
    .toContain('"Add|Sub": ExprPrecedence.Product');
  const parser=await Bun.file("compiler/rustc_ast/src/util/parser.rs").text();
  const changed=await operatorFragment(parser.replace("Plus => Some(Binary(BinOpKind::Add","Plus => Some(Binary(BinOpKind::Sub"));
  expect(changed.ts).toContain("token.Plus, Some(Binary(BinOpKind.Sub))");
});

test("each associative token has Rust's precedence, fixity and spelling",()=>{
  let binary=0,assignment=0;
  for(let k=K.Eq;k<=K.ShrEq;k++){
    const op=AssocOp.from_token(Token.new(k as TokenKindValue,{lo:0,hi:1}));
    if(!op)continue;
    if(op.bin_op!==null){
      binary++;
      expect(op.fixity()).toBe(op.is_comparison()?Fixity.None:Fixity.Left);
      expect(op.precedence()).toBe(bin_precedence(op.bin_op));
      if(op.is_comparison())expect(op.precedence()).toBe(ExprPrecedence.Compare);
    }else{
      assignment++;
      expect(op.fixity()).toBe(Fixity.Right);
      expect(op.precedence()).toBe(ExprPrecedence.Assign);
      if(op.aop!==null)expect(String(assign_as_str(op.aop))).toBe(bin_as_str(from_assign(op.aop))+"=");
    }
  }
  expect([binary,assignment]).toEqual([18,11]);
  const {Mul,Add,Shl,BitAnd,BitXor,BitOr,Eq,And,Or}=BinOpKind;
  const prec=[Mul,Add,Shl,BitAnd,BitXor,BitOr,Eq,And,Or].map(bin_precedence);
  expect(prec.every((n,i)=>i===0||prec[i-1]>n)).toBeTrue();
});
