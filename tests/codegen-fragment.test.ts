import {test,expect} from "bun:test";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {codegenFragment} from "../src/codegen-fragment";
import {compileRust} from "../src/rustc";

test("regenerate the rustc SSA and LLVM backend fragments",async()=>{
  for(const name of ["block","builder"] as const){
    const {target,ts}=await codegenFragment(name);
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const source=await Bun.file("compiler/rustc_codegen_ssa/src/mir/block.rs").text();
  await expect(codegenFragment("block",source.replaceAll("self.codegen_return_terminator(bx);","bx.unreachable();"))).rejects.toThrow();
  const llvm=await Bun.file("compiler/rustc_codegen_llvm/src/builder.rs").text();
  await expect(codegenFragment("builder",llvm.replaceAll("LLVMBuildCallWithOperandBundles","other"))).rejects.toThrow();
});

test("translated rustc merges the three MIR blocks and passes the SSA value to print",async()=>{
  const ir=await compileRust("tests/fixtures/hello.rs");
  const main=ir.split("define internal void @rust_main() {")[1].split("\n}")[0];
  expect(main.match(/^bb\d+:/gm)).toEqual(["bb0:"]);
  expect(main).toContain('%v0 = call %slice @"core::fmt::Arguments::from_str"(%slice { ptr @str.0, i64 14 })');
  expect(main).toContain('call void @"std::io::stdio::_print"(%slice %v0)\n  ret void');
  expect(ir).toContain('[14 x i8] c"Hello\\2C\\20world!\\0A"');
});

test("reject non-entry functions instead of silently treating them as main",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"rc2ts-entry-"));
  try{
    const file=join(dir,"wrong.rs");
    await Bun.write(file,"fn other() {}");
    await expect(compileRust(file)).rejects.toThrow("missing main");
  }finally{await rm(dir,{recursive:true,force:true});}
});

const clang=Bun.which("clang")??Bun.which("clang-19");
const assembler=Bun.which("llvm-as-19")??Bun.which("llvm-as");
function run(cmd:string[]){
  const result=Bun.spawnSync(cmd);
  if(result.exitCode!==0)throw Error(cmd.join(" ")+"\n"+result.stderr.toString());
  return result;
}
test.skipIf(!clang || !assembler)("assemble, link and run generated IR with exact stdout and stderr",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"rc2ts-llvm-"));
  try{
    const ll=join(dir,"main.ll"),bc=join(dir,"main.bc"),exe=join(dir,"main");
    async function verify(file:string,out:string,err:string){
      await Bun.write(ll,await compileRust(file));
      run([assembler!,ll,"-o",bc]);
      run([clang!,bc,"-o",exe]);
      const result=run([exe]);
      expect(result.stdout).toEqual(Buffer.from(out));
      expect(result.stderr).toEqual(Buffer.from(err));
    }
    await verify("tests/fixtures/hello.rs","Hello, world!\n","");
    const file=join(dir,"input.rs");
    await Bun.write(file,String.raw`fn main(){print!("測試👩🏽‍💻\0END"); eprintln!("🌞"); println!(); print!("%\"\\");}`);
    await verify(file,'測試👩🏽‍💻\0END\n%"\\',"🌞\n");
    await Bun.write(file,"fn main() {}");
    await verify(file,"","");
  }finally{await rm(dir,{recursive:true,force:true});}
},20000);
