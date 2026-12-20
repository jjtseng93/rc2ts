import {test,expect} from "bun:test";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mirExprFragment} from "../src/mir-expr-fragment";
import {Builder} from "../output/rustc_mir_build/src/builder/expr/into.partial";
import {CallSource} from "../src/mir-builder";
import {lowerCrate} from "../src/driver";
import {TyCtxt} from "../src/thir-cx";
import {thir_body} from "../output/rustc_mir_build/src/thir/cx/mod.partial";

test("MIR generators preserve upstream call source and operand mutability",async()=>{
  for(const name of ["into","as_operand"] as const){
    const {target,ts}=await mirExprFragment(name);
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const path="compiler/rustc_mir_build/src/builder/expr/";
  const into=await Bun.file(path+"into.rs").text();
  const change=into.replaceAll("CallSource::Normal","CallSource::Misc");
  expect((await mirExprFragment("into",change)).ts).toContain("CallSource.Misc");
  await expect(mirExprFragment("into",into.replaceAll("target: Some(success)","target: None"))).rejects.toThrow();
  const operand=await Bun.file(path+"as_operand.rs").text();
  expect((await mirExprFragment("as_operand",operand.replaceAll("Mutability::Mut","Mutability::Not"))).ts).toContain("Mutability.Not");
});

async function build(file:string){
  const {functions:[fn]}=await lowerCrate(file);
  const {thir,expr}=thir_body(new TyCtxt(fn),fn.id.hir_id.owner.def_id);
  const builder=new Builder(thir);
  const {basic_blocks,local_decls}=builder.build(expr);
  function call(bb:number,symbol:string){
    const {kind,source_info}=basic_blocks.get(bb).terminator;
    if(kind.tag!=="Call" || kind.func.tag!=="Constant")throw Error("expected function call");
    expect(kind.func.data.const_).toEqual({ty:symbol,value:null});
    expect(kind.target).toBe(bb+1);
    expect(kind.call_source).toBe(CallSource.Normal);
    expect(kind.unwind.tag).toBe("Continue");
    expect(kind.args).toHaveLength(1);
    expect(kind.destination.projection).toEqual([]);
    expect(source_info.span).toEqual(kind.fn_span);
    return kind;
  }
  function pair(bb:number,name:string){
    const format=call(bb,"core::fmt::Arguments::from_str");
    const literal=format.args[0].node;
    if(literal.tag!=="Constant")throw Error("literal");
    expect(literal.data.span).toEqual(format.args[0].span);
    expect(literal.data.const_.ty).toBe("&str");
    const print=call(bb+1,"std::io::stdio::"+name);
    expect(print.args[0].node).toEqual({tag:"Move",data:format.destination});
    expect(local_decls[format.destination.local]).toBe("core::fmt::Arguments");
    expect(local_decls[print.destination.local]).toBe("()");
    return literal.data.const_.value;
  }
  expect(basic_blocks.raw.at(-1)?.terminator.kind.tag).toBe("Return");
  expect(builder.local_scope()).toBeNull();
  return {pair,basic_blocks,diverging:builder.diverging};
}

test("Hello World MIR moves the format result into the print call",async()=>{
  const {pair,basic_blocks,diverging}=await build("tests/fixtures/hello.rs");
  expect(basic_blocks.raw).toHaveLength(3);
  expect(diverging).toEqual([0,1]);
  expect(pair(0,"_print")).toBe("Hello, world!\n");
});

test("MIR preserves statement order, stderr, embedded NUL, Unicode and empty println",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"rc2ts-mir-"));
  try{
    const file=join(dir,"main.rs");
    await Bun.write(file,'fn main(){print!("中文\\0👩🏽‍💻"); eprintln!("🌞"); println!();}');
    const {pair,basic_blocks}=await build(file);
    expect(basic_blocks.raw).toHaveLength(7);
    expect(pair(0,"_print")).toBe("中文\0👩🏽‍💻");
    expect(pair(2,"_eprint")).toBe("🌞\n");
    expect(pair(4,"_print")).toBe("\n");
  }finally{await rm(dir,{recursive:true,force:true});}
});
