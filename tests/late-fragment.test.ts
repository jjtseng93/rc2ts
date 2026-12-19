import {FormatTrait} from "../output/rustc_ast/src/format.partial";
import {ByteSymbol} from "../src/format-bytes";
import {expect,test} from "bun:test";
import {lateFragment} from "../src/late-fragment";
import {lowerParsed} from "../src/driver";
import {CompilerInput,Session} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {Mutability} from "../output/rustc_ast_ir/src/lib.partial";
import {PrimTy,type Expr} from "../output/rustc_hir/src/hir.partial";

test("regenerate late resolution and detect a changed binding order",async()=>{
  const {target,ts}=await lateFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_resolve/src/late.rs").text();
  await expect(lateFragment(source.replace("self.resolve_pattern_top(&local.pat", "self.resolve_pattern_top(&other.pat")))
    .rejects.toThrow("upstream");
  expect(PrimTy.ALL.length).toBe(19);
  for(const name of PrimTy.ALL)expect(PrimTy.from_name(name)).toBe(name);
  expect(PrimTy.from_name("i24")).toBeNull();
});

async function stmts(src:string){
  const sess=new Session({input:CompilerInput.Str("scope.rs","fn main() { "+src+" }")});
  const krate=lowerParsed(sess,await parse(sess));
  const expr=krate.functions[0].body.value;
  if(expr.kind.tag!=="Block")throw Error("no block");
  return expr.kind.block.stmts.map(s=>s.kind);
}

function binding(e:Expr<unknown>){
  const k=e.kind;
  if(k.tag!=="Path" || k.path.tag!=="Resolved")throw Error("expected resolved path");
  const {res,segments}=k.path.resolved;
  expect(segments[0].res).toEqual(res);
  if(res.tag!=="Local")throw Error("expected local");
  return res.id;
}

test("an initializer sees the previous local, later assignments see the new binding",async()=>{
  const [a,b,c,d,e,w]=await stmts("let 變數: (i32) = 4; let mut 變數 = 變數 + 2; 變數 *= -3; let b: bool; b = 變數 < 0; let _ = b;");
  if(a.tag!=="Let" || b.tag!=="Let" || c.tag!=="Semi" || d.tag!=="Let" || e.tag!=="Semi" || w.tag!=="Let")throw Error("stmts");
  const first=a.local.pat.kind,second=b.local.pat.kind,ty=a.local.ty?.kind;
  if(first.tag!=="Binding" || second.tag!=="Binding" || ty?.tag!=="Path" || ty.path.tag!=="Resolved")throw Error("local");
  expect(first.annotation).toBe(Mutability.Not);
  expect(second.annotation).toBe(Mutability.Mut);
  expect(ty.path.resolved.res).toMatchObject({tag:"PrimTy",name:"i32"});
  expect(first.binding_id).not.toEqual(second.binding_id);
  const add=b.local.init?.kind,mul=c.statement.kind,assign=e.statement.kind;
  if(add?.tag!=="Binary" || mul.tag!=="AssignOp" || assign.tag!=="Assign")throw Error("ops");
  expect(binding(add.lhs)).toEqual(first.binding_id);
  expect(binding(mul.lhs)).toEqual(second.binding_id);
  expect(mul.rhs.kind.tag).toBe("Unary");
  expect(d.local.init).toBeNull();
  expect(binding(assign.lhs)).toEqual(d.local.pat.hir_id);
  expect(w.local.pat.kind.tag).toBe("Wild");
  expect(binding(w.local.init!)).toEqual(d.local.pat.hir_id);
});

test("local and type namespaces are distinct and captured references are checked",async()=>{
  await stmts("let i32 = 1; let x: i32 = i32;");
  await stmts("let café=1; let x=cafe\u0301; let _=x;");
  await expect(stmts("let x=x;")).rejects.toThrow("E0425");
  await expect(stmts("let x: Bad = 2;")).rejects.toThrow("E0412");
  await expect(stmts("let x=1; let y:x=2;")).rejects.toThrow("E0412");
  await expect(stmts('println!("👋 {沒有}");')).rejects.toThrow("E0425");
  await expect(stmts("let x:f16 = 1.0;")).rejects.toThrow("E0658");
});

async function formatted(src:string){
  const statements=await stmts(src);
  const last=statements[statements.length-1];
  if(last.tag!=="Semi" || last.statement.kind.tag!=="Block")throw Error("macro");
  const call=last.statement.kind.block.stmts[0].kind;
  if(call.tag!=="Semi" || call.statement.kind.tag!=="Call")throw Error("print");
  const fmt=call.statement.kind.args[0].kind;
  if(fmt.tag!=="Call" || fmt.callee.kind.tag!=="Path")throw Error("format");
  const path=fmt.callee.kind.path;
  if(path.tag!=="TypeRelative" || path.segment.ident.name!=="new")throw Error("Arguments::new");
  const template=fmt.args[0].kind,args=fmt.args[1].kind;
  if(template.tag!=="Lit" || template.literal.node.tag!=="ByteStr" || args.tag!=="Tup")throw Error("arguments");
  const data=template.literal.node.first;
  expect(data).toBeInstanceOf(ByteSymbol);
  return {data,values:args.tuple};
}

test("format lowering indexes unique argument and trait pairs, retaining evaluation order",async()=>{
  const {data,values}=await formatted('let a=10; let b=20; println!("{1}{0}{1}{1:x}{0}",a+b,b);');
  expect(values.map(x=>x.kind.tag)).toEqual(["Binary","Path"]);
  expect(data.arguments_.map(x=>[x.index,x.ty])).toEqual([
    [1,FormatTrait.Display],[0,FormatTrait.Display],[1,FormatTrait.LowerHex]
  ]);
  expect(Array.from(data.bytes)).toEqual([192,192,200,0,0,200,2,0,200,1,0,1,10,0]);
});

test("long format literals split on UTF-8 boundaries including multibyte emoji",async()=>{
  const prefix="x".repeat(65534),end="👩🏽‍💻臺灣";
  const {data}=await formatted('print!("'+prefix+end+'{}",1);');
  const bytes=data.bytes;
  expect(Array.from(bytes.subarray(0,3))).toEqual([128,254,255]);
  const offset=3+65534;
  expect(bytes[offset]).toBe(Buffer.byteLength(end));
  expect(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(offset+1,-2))).toBe(end);
  expect(Array.from(bytes.subarray(-2))).toEqual([192,0]);
},20000);
