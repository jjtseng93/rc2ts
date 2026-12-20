import {test,expect} from "bun:test";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {lowerCrate} from "../src/driver";
import {sysrootMacros} from "../src/sysroot-macros";

test("std macro definitions and reexports regenerate from the local library",async()=>{
  const {target,ts}=await sysrootMacros();
  expect(await Bun.file(target).text()).toBe(ts);
  expect(ts).toContain("std::io::stdio::_print");
  expect(ts).toContain("core::macros::builtin::format_args_nl");
});

async function calls(file:string){
  const result=await lowerCrate(file);
  const calls=[];
  for(const {body,name,id} of result.functions){
    expect(body.value.hir_id).toEqual(id.hir_id);
    if(body.value.kind.tag!=="Block")throw Error("body");
    for(const stmt of body.value.kind.block.stmts){
      if(stmt.kind.tag!=="Semi" || stmt.kind.statement.kind.tag!=="Block")throw Error("expansion");
      const inner=stmt.kind.statement.kind.block.stmts[0].kind;
      if(inner.tag!=="Semi" || inner.statement.kind.tag!=="Call")throw Error("call");
      const {callee,args}=inner.statement.kind;
      if(callee.kind.tag!=="Path" || callee.kind.path.tag!=="Resolved")throw Error("path");
      const path=callee.kind.path.resolved;
      expect(path.segments.map(s=>s.res.tag)).toEqual(["Def","Def","Def"]);
      const formatted=args[0].kind;
      if(formatted.tag!=="Call" || formatted.args[0].kind.tag!=="Lit")throw Error("format");
      calls.push([name,path.res,formatted.args[0].kind.literal.node.first]);
    }
  }
  return calls;
}

const stdout={tag:"Def" as const,kind:"Fn",id:"std::io::stdio::_print"};
const stderr={tag:"Def" as const,kind:"Fn",id:"std::io::stdio::_eprint"};

test("single Rust input reaches the std function declaration through the io reexport",async()=>{
  expect(await calls("tests/fixtures/hello.rs")).toEqual([["main",stdout,"Hello, world!\n"]]);
});

test("resolve mixed macros, forwarded empty arguments and different owners",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"rc2ts-driver-"));
  try{
    const file=join(dir,"test.rs");
    await Bun.write(file,'fn other(){eprint!("錯誤");} fn main(){print!("👩🏽‍💻");println!();eprintln!("提示");eprintln!();}');
    expect(await calls(file)).toEqual([["other",stderr,"錯誤"],["main",stdout,"👩🏽‍💻"],["main",stdout,"\n"],["main",stderr,"提示\n"],["main",stderr,"\n"]]);
    await Bun.write(file,'fn main(){other::println!("no");}');
    await expect(lowerCrate(file)).rejects.toThrow();
    await Bun.write(file,'fn main(){unknown!("no");}');
    await expect(lowerCrate(file)).rejects.toThrow("unknown std macro");
  }finally{await rm(dir,{recursive:true,force:true});}
});
