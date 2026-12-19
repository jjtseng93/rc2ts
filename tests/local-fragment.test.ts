import {expect,test} from "bun:test";
import {CompilerInput,Session,StripTokens,new_parser_from_source_str} from "../src/interface";
import {BindingMode,AssignOpKind} from "../output/rustc_ast/src/ast.partial";
import {patFragment} from "../src/pat-fragment";

function block(text:string){
  const sess=new Session({input:CompilerInput.Str("input",text)});
  return new_parser_from_source_str(sess.psess,"input",text,StripTokens.Nothing).parse_block();
}

test("the let pattern projection checks the upstream binding mode",async()=>{
  const p=await patFragment();
  expect(await Bun.file(p.target).text()).toBe(p.ts);
  const rs=await Bun.file("compiler/rustc_parse/src/parser/pat.rs").text();
  await expect(patFragment(rs.replace("*m = Mutability::Mut;","*m = Mutability::Not;"))).rejects.toThrow("upstream");
});

test("typed mutable bindings, declarations, assignments and wildcard initializers keep byte spans",()=>{
  const a="{/*👩🏽‍💻*/",b="let /*字*/ mut 數量: i16 = -1;";
  const {stmts}=block(a+b+" let x; x = 數量; 數量 += 2; let _ = x; }");
  expect(stmts.map(s=>s.kind.tag)).toEqual(["Let","Let","Semi","Semi","Let"]);
  const [first,second,third,fourth,fifth]=stmts.map(s=>s.kind);
  if(first.tag!=="Let"||second.tag!=="Let"||third.tag!=="Semi"||fourth.tag!=="Semi"||fifth.tag!=="Let")throw Error();
  const {pat,ty,kind,colon_sp,span}=first.local;
  if(pat.kind.tag!=="Ident"||ty?.kind.tag!=="Path"||kind.tag!=="Init")throw Error();
  expect(pat.kind.ident.name).toBe("數量");
  expect(pat.kind.mode).toBe(BindingMode.MUT);
  expect(ty.kind.second.segments[0].ident.name).toBe("i16");
  expect(kind.init.kind.tag).toBe("Unary");
  expect(span).toEqual({lo:Buffer.byteLength(a),hi:Buffer.byteLength(a+b)});
  expect(colon_sp?.lo).toBe(Buffer.byteLength(a+b.split(":")[0]));
  expect(second.local.kind.tag).toBe("Decl");
  expect(third.expr.kind.tag).toBe("Assign");
  if(fourth.expr.kind.tag!=="AssignOp")throw Error();
  expect(fourth.expr.kind.one.node).toBe(AssignOpKind.AddAssign);
  expect(fifth.local.pat.kind.tag).toBe("Wild");
  for(const bad of ["let x = 1","let 1;","let fn = 1;","let mut mut x=0;","let x:;","let mut _;","let x += 1;"])
    expect(()=>block("{"+bad+"}")).toThrow();
});
