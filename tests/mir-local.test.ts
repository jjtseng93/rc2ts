import {expect,test} from "bun:test";
import {mirStmtFragment} from "../src/mir-stmt-fragment";
import {mirBindingsFragment} from "../src/mir-bindings-fragment";
import {mirBlockFragment} from "../src/mir-block-fragment";
import {CompilerInput,Session} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {CompilerQueries} from "../src/rustc";
import {BinOp,Copy,Move,LocalPlace} from "../src/mir-builder";
import {ByteSymbol} from "../src/format-bytes";

test("regenerate MIR bindings, statements and lexical blocks",async()=>{
  for(const make of [mirStmtFragment,mirBindingsFragment,mirBlockFragment]){
    const {target,ts}=await make();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const path="compiler/rustc_mir_build/src/builder/expr/stmt.rs";
  const source=await Bun.file(path).text();
  await expect(mirStmtFragment(source.replace("Operand::Copy(lhs)","Operand::Move(lhs)"))).rejects.toThrow();
});
async function build(source:string){
  const session=new Session({input:CompilerInput.Str("main.rs","fn main(){"+source+"}")});
  return new CompilerQueries(session,await parse(session)).mir_built();
}
test("Phase 2 MIR ties the two local reads to the checked add and its result to the format tuple",async()=>{
  const body=await build('let a=10; let b=20; println!("{}",a+b);');
  expect(body.var_debug_info.map(v=>[v.name,v.value.local])).toEqual([["a",1],["b",2]]);
  const [start,format,print,done]=body.basic_blocks.raw;
  const stmts=start.statements.map(s=>s.kind);
  expect(stmts.map(k=>k.tag)).toEqual(["StorageLive","Assign","StorageLive","Assign","Assign","Assign","Assign"]);
  for(let i=0;i<2;i++){
    const init=stmts[i*2+1],read=stmts[4+i];
    if(init.tag!=="Assign" || read.tag!=="Assign")throw Error("local");
    expect(init.data[0]).toBeInstanceOf(LocalPlace);
    expect(init.data[1]).toMatchObject({tag:"Use",operand:{data:{const_:{ty:"i32",value:i?"20":"10"}}}});
    expect(read.data[1]).toMatchObject({tag:"Use",operand:{tag:"Copy",data:init.data[0]}});
  }
  const add=stmts[6];
  if(add.tag!=="Assign" || add.data[1].tag!=="BinaryOp")throw Error("add");
  expect(add.data[1].op).toBe(BinOp.AddWithOverflow);
  expect(add.data[1].operands.every(o=>o instanceof Copy)).toBe(true);
  expect(start.terminator.kind).toMatchObject({tag:"Assert",cond:{data:{local:add.data[0].local,projection:[{index:1}]}},expected:false});
  const [sum,tuple]=format.statements.map(s=>s.kind);
  if(sum.tag!=="Assign" || tuple.tag!=="Assign" || tuple.data[1].tag!=="Aggregate")throw Error("tuple");
  expect(sum.data[1]).toMatchObject({tag:"Use",operand:{data:{local:add.data[0].local,projection:[{index:0}]}}});
  expect(tuple.data[1].operands.raw[0]).toEqual(new Move(sum.data[0]));
  const newArgs=format.terminator.kind;
  if(newArgs.tag!=="Call" || newArgs.args[0].node.tag!=="Constant")throw Error("format");
  expect(newArgs.args[0].node.data.const_.value).toBeInstanceOf(ByteSymbol);
  expect(newArgs.args[1].node).toEqual(new Move(tuple.data[0]));
  expect(print.terminator.kind).toMatchObject({tag:"Call",args:[{node:{data:newArgs.destination}}]});
  expect(done.statements.map(s=>s.kind.data)).toEqual([2,1]);
});
test("shadowing, delayed initialization, compound assignment, wildcard evaluation",async()=>{
  const body=await build("let 初=4u8; let mut 初=初; 初+=初; let x:bool; x=初>0; let _=x;");
  const [a,b,x]=body.var_debug_info.map(info=>info.value.local);
  expect(a).not.toBe(b);
  expect(body.local_decls[x]).toBe("bool");
  const statements=body.basic_blocks.raw.flatMap(bb=>bb.statements.map(s=>s.kind));
  const read=statements.find(k=>k.tag==="Assign" && k.data[0].local===b);
  expect(read).toMatchObject({data:[{local:b},{tag:"Use",operand:{tag:"Copy",data:{local:a}}}]});
  expect(statements.filter(k=>k.tag==="StorageLive").map(k=>k.data)).toEqual([a,b,x]);
  expect(statements.filter(k=>k.tag==="StorageDead").map(k=>k.data)).toEqual([x,b,a]);
  expect(statements.some(k=>k.tag==="Assign" && k.data[0].local===x && k.data[1].tag==="BinaryOp" && k.data[1].op===BinOp.Gt)).toBe(true);
});
test("an invalid format trait fails analysis even when codegen is not requested",async()=>{
  await expect(build('let x=true;println!("{x:x}");')).rejects.toThrow("E0277");
});
test("logical operators branch around RHS checks and converge at the same destination",async()=>{
  for(const op of ["&&","||"]){
    const {basic_blocks}=await build(`let z=0;let a=${op==="||"} ${op} (1/z>0);`);
    const branch=basic_blocks.get(0).terminator.kind;
    if(branch.tag!=="SwitchInt")throw Error("conditional");
    const [zero,no,yes]=branch.targets.as_static_if();
    expect(zero).toBe(0);
    const short=basic_blocks.get(op==="&&"?no:yes);
    const rhs=basic_blocks.get(op==="&&"?yes:no);
    expect(short.terminator.kind.tag).toBe("Goto");
    expect(short.statements[0].kind).toMatchObject({tag:"Assign",data:[{},{tag:"Use",operand:{data:{const_:{ty:"bool",value:String(op==="||")}}}}]});
    expect(rhs.terminator.kind).toMatchObject({tag:"Assert",msg:{tag:"DivisionByZero"}});
  }
});
