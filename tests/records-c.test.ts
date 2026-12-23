import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {cast,index} from "../src/std-c";
import {itemEnd,rustTokens} from "../src/rust";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
function run(cmd:string[],args:string[],out:string,status=0){
  const p=Bun.spawnSync([...cmd,...args],{cwd:root});
  expect(p.exitCode,p.stderr.toString()).toBe(status);
  expect(p.stderr.toString()).toBe("");
  expect(p.stdout.toString()).toBe(out);
}

test("C entry points match the upstream stdout and preserve the argument count in Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-entry-"));
  try{
    for(const name of ["operations","structs","return-tuple","always_inline","array","ptr_cast","static","static_alloc_shapes","closure","condition","mut_ref","assign","fun_ptr"]){
      const path="rustc_codegen_gcc/tests/run/"+name;
      const rs=readFileSync(join(root,"compiler",path+".rs"),"utf8");
      const entry="output/"+path+".ts";
      const ts=readFileSync(join(root,entry),"utf8");
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      const lines=rs.match(/\/\/   stdout: (.*(?:\n\/\/     .*)*)/)?.[1];
      const output=lines?lines.replaceAll(/\n\/\/ +/g,"\n")+"\n":"";
      if(name==="assign")expect(ts.match(/unsafe: \{/g)).toHaveLength(3);
      if(name==="fun_ptr")expect(ts).toContain("func: (_: i16) => i8");
      if(lines){
        expect(ts).toContain("libc.printf(");
        expect(ts).toMatch(/as \$const<(?:u8|str)> as \$const<i8>/);
      }else expect(ts).toContain("intrinsics.abort_immediate()");
      const {probe,causes,log}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        run(cmd,[],output);
        if(name==="array"){
          run(cmd,["🍊"],"42\n7\n5\n5\n");
          const overflow=Bun.spawnSync([...cmd,"甲","乙"],{cwd:root});
          expect(overflow.exitCode).not.toBe(0);
          expect(overflow.stderr.toString()).toContain("index out of bounds");
        }else if(name==="condition"){
          for(let argc=2;argc<=7;argc++)run(cmd,Array(argc-1).fill("🍊"),(argc<=5?argc:"_")+"\n");
        }else if(name==="closure"){
          run(cmd,["🍊","繁體中文"],"Arg: 3\nArgument: 3\nString arg: 3\nInt argument: 4\nBoth args: 13\n");
        }else if(name==="mut_ref")run(cmd,["🍊","繁體中文"],"4\n9\n8\n13\n");
        else if(name==="assign")run(cmd,["🍊","繁體中文"],"4\n9 10\n10\n");
        else if(name==="fun_ptr"){
          run(cmd,["🍊","繁體中文"],"3\n");
          run(cmd,Array(127).fill("x"),"-128\n");
        }else run(cmd,["🍊","繁體中文"],name==="operations"?"43\n37\n30\n":
          name==="static"?"10\n14\n3\n12\n12\n3\n":output);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("item boundaries include the semicolon of braced initializers and exclude the next item",()=>{
  for(const source of ["static mut T: X = X { f: 1 };","pub(crate) static Y: X = { X { f: 2 } };",
    "const ITEM: X = X { f: 3 };","pub const fn f()->i32{0}","static V: &u8=unsafe{&DATA};"]){
    const tokens=rustTokens(source+" fn next(){}");
    expect(tokens.slice(0,itemEnd(tokens,0))).toEqual(rustTokens(source));
  }
});

test("integer indexing checks every boundary, including signed offsets cast to usize",()=>{
  const values=[0,255];
  expect(index(values,0)).toBe(0);
  expect(index(values,1)).toBe(255);
  for(const n of [-1,2,2.5,NaN,Infinity,Number.MAX_SAFE_INTEGER])expect(()=>index(values,n)).toThrow(RangeError);
});

test("integer casts truncate at the target width and preserve signed minima",()=>{
  for(const value of [-0x100000001,-65537,-32768,-255,-129,-128,0,127,128,255,65535,0x80000000,0x1ffffffff]){
    expect(cast(value,"u8")).toBe(new Uint8Array([value])[0]);
    expect(cast(value,"i8")).toBe(new Int8Array([value])[0]);
    expect(cast(value,"u16")).toBe(new Uint16Array([value])[0]);
    expect(cast(value,"i16")).toBe(new Int16Array([value])[0]);
    expect(cast(value,"u32")).toBe(new Uint32Array([value])[0]);
    expect(cast(value,"i32")).toBe(new Int32Array([value])[0]);
  }
});

const library=`pub mod screen {
  #[cfg_attr(all(), link(name="c"))]
  unsafe extern "C" {
    pub fn printf(fmt:*const i8, ...) -> i32;
    pub fn exit(code:i32);
  }
}`;
const app=String.raw`#![no_main]
extern crate device;
use device::screen as console_io;

// 顯示參數個數 🍋
#[unsafe(no_mangle)]
extern "C" fn main(n:i32, words:*const *const u8)->i32 {
    unsafe {
        console_io::printf(b"%d%%\n\0" as *const u8 as *const i8, n);
    }
    7
}`;
async function fixture(source:string,provider:string,check:(render:(rs:string)=>string,dir:string)=>void|Promise<void>){
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ffi-"));
  try{
    const src=join(dir,"src"),dest=join(dir,"output"),file=join(src,"app/src/main.rs");
    await Bun.write(join(src,"device/Cargo.toml"),'[package]\nname="device"\nedition="2024"');
    await Bun.write(join(src,"device/src/lib.rs"),provider);
    await Bun.write(join(src,"app/Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n[dependencies]\ndevice={path="../device"}');
    await Bun.write(file,source);
    const index=moduleIndex(src,dest);
    const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
    await check(rs=>translate(rs,target,resolver),dir);
  }finally{rmSync(dir,{recursive:true,force:true});}
}

test("a renamed C module resolves by declaration and runs as both a JIT script and an AOT executable",async()=>{
  await fixture(app,library,async(render,dir)=>{
    const text=render(app);
    expect(text).toContain("libc as console_io");
    expect(text).toContain("// 顯示參數個數 🍋");
    expect(text).toContain("console_io.printf(");
    const nested=render(app.replace("unsafe {","unsafe { unsafe {").replace("    }\n    7","    } }\n    7"));
    expect(nested.match(/unsafe: \{/g)).toHaveLength(1);
    expect(nested).toContain("// unsafe");
    const entry=join(dir,"app.ts");
    await Bun.write(entry,text);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]])
      run(cmd,["🦀","橙"],"3%\n",7);
    expect(()=>render(app.replace("unsafe {","{"))).toThrow("E0133");
    expect(()=>render(app.replace("%d%%","%s"))).toThrow();
    expect(()=>render(app.replace("\\0",""))).toThrow();
    expect(()=>render(app.replace(", n);",");"))).toThrow();
    expect(()=>render(app.replace("7\n}","words[0]\n}"))).toThrow();
  });
},60_000);

test("similar names, incompatible C declarations and symbol overrides cannot select a host function",async()=>{
  for(const bad of [
    library.replace('"c"','"other"'),library.replace('"C"','"system"'),
    library.replace("i8","u8"),library.replace(", ...",""),
    library.replace("pub fn printf",'#[link_name="emit"] pub fn printf'),
    library.replace("pub fn printf","fn printf"),
    "pub mod screen {pub fn printf() {}}"
  ])await fixture(app,bad,render=>expect(()=>render(app)).toThrow());
});

function program(items:string,body:string){
  return app.slice(0,app.indexOf("#[unsafe(no_mangle)]"))+items+`
    #[no_mangle]
    extern "C" fn main(n:i32, words:*const *const u8)->i32 { ${body} }
  `;
}

test("a shared scalar reference reads the original static, including through a field",async()=>{
  const src=program(`
    struct Container { ptr:&'static i32 }
    static mut DATA: i32 = -2147483648;
    static ALIAS: &i32 = unsafe { &DATA };
    static OBJECT: Container = Container { ptr: unsafe { &DATA } };
    static VALUES: [u8;3] = [0,2,255];
    fn lookup(s:&[u8],index:usize)->u8 { s[index] }
  `,String.raw`
    unsafe {
      console_io::printf(b"%d %d\n\0" as *const u8 as *const i8, *ALIAS, *OBJECT.ptr);
      DATA = n;
      console_io::printf(b"%d %d\n\0" as *const u8 as *const i8, *ALIAS, *OBJECT.ptr);
      console_io::printf(b"%d %d\n\0" as *const u8 as *const i8, VALUES[2], lookup(&VALUES, 1));
    }
    0
  `);
  await fixture(src,library,async(render,dir)=>{
    const text=render(src);
    expect(text).toContain("VALUES[2]");
    expect(text).toContain("index as $index");
    const entry=join(dir,"shared.ts");
    await Bun.write(entry,text);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]])
      run(cmd,["🦀","橙"],"-2147483648 -2147483648\n3 3\n255 2\n");
    expect(()=>render(src.replace("DATA = n","*ALIAS = n"))).toThrow("E0594");
    expect(()=>render(src.replace("DATA = n","*OBJECT.ptr = n"))).toThrow("E0594");
    expect(()=>render(src.replace("unsafe { &DATA }","&DATA"))).toThrow("E0133");
    expect(()=>render(src.replace("VALUES[2]","VALUES[3]"))).toThrow("out of bounds");
    expect(()=>render(src.replace("0,2,255","0,2,256"))).toThrow();
    expect(()=>render(src.replace("0,2,255","0,2"))).toThrow("E0308");
    expect(()=>render(src.replace("2147483648","2147483649"))).toThrow();
    expect(()=>render(src.replace("&DATA","&VALUES"))).toThrow();
  });
},60_000);

test("integer addresses permit only an opaque round trip",async()=>{
  const src=program("static OFFSET:usize=4;","let ptr=OFFSET as *mut u32; let value=ptr as usize; value as i32");
  await fixture(src,library,async(render,dir)=>{
    const ts=render(src);
    expect(ts).toContain("OFFSET as $mut<u32>");
    const entry=join(dir,"address.ts");
    await Bun.write(entry,ts);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    run([probe],[],"",4);
    run([process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[],"",4);
    expect(()=>render(src.replace("ptr as usize","*ptr"))).toThrow();
    expect(()=>render(src.replace("ptr as usize","ptr + 1"))).toThrow();
    expect(()=>render(src.replace("OFFSET:usize","OFFSET:i32"))).toThrow();
  });
});

test("only an actual safe diverging intrinsic resolves, with the original module alias",async()=>{
  const declaration="pub mod screen { #[cfg_attr(all(),rustc_intrinsic)] pub fn abort_immediate() -> !; }";
  const src=program("fn fail()->! {console_io::abort_immediate()}","if n==0 { fail(); } 0");
  await fixture(src,declaration,render=>{
    const text=render(src);
    expect(text).toContain("intrinsics as console_io");
    expect(text).toContain("function fail(): never");
    expect(()=>render(src.replace("abort_immediate()","abort_immediate(1)"))).toThrow("E0061");
  });
  for(const bad of [
    declaration.replace("all()","any()"),
    declaration.replace("-> !","-> i32"),
    declaration.replace("fn abort","unsafe fn abort"),
    declaration.replace("!;","! { loop {} }"),
    "pub mod screen { pub fn abort_immediate() -> ! {loop {}} }"
  ])await fixture(src,bad,render=>expect(()=>render(src)).toThrow());
});

test("a defined C helper keeps its own body and an ordinary call",async()=>{
  const src=program('#[no_mangle] extern "C" fn stop(status:i32){ unsafe{ console_io::exit(status); } }',"stop(42); 0");
  await fixture(src,library,async(render,dir)=>{
    const text=render(src);
    expect(text).toContain("export function stop(status: i32)");
    const entry=join(dir,"stop.ts");
    await Bun.write(entry,text);
    run([process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[],"",42);
    expect(()=>render(src.replace("status:i32","status:*mut i32"))).toThrow();
  });
});

test("shadowed closures preserve UTF-8, infer format parameters and validate each call",async()=>{
  const src=program("",String.raw`
    let fmt = "🦀 中文 %d\n\0";
    let f = || unsafe {
      console_io::printf(fmt as *const str as *const i8, n);
    };
    f();
    let f = |fmt, x:i32| unsafe {
      console_io::printf(fmt as *const str as *const i8, x);
    };
    f("👨‍👩‍👧‍👧 一家 %d\n\0", n + 1);
    f("👍🏾 %d\n\0", n + 2);
    let f = |s: &str| unsafe {
      console_io::printf(s as *const str as *const i8, n);
    };
    f("💡 %d\n\0");
    0
  `);
  await fixture(src,library,async(render,dir)=>{
    const text=render(src);
    expect(text).toContain("(fmt: str, x: i32)");
    expect(text).toContain("f$3(");
    const entry=join(dir,"utf8.ts");
    await Bun.write(entry,text);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]])
      run(cmd,["🦀"],"🦀 中文 2\n👨‍👩‍👧‍👧 一家 3\n👍🏾 4\n💡 2\n");
    for(const invalid of [
      src.replace("👍🏾 %d","👍🏾 %s"),src.replace("👍🏾 %d","👍🏾 %d%d"),
      src.replace("👍🏾 %d\\n\\0","👍🏾 %d"),src.replace(", n + 2);",");"),
      src.replace("let fmt","let mut fmt"),src.replace("|| unsafe","||"),
      src.replace("f();","let alias=f; alias();")
    ])expect(()=>render(invalid)).toThrow();
  });
},60_000);

test("the C runtime follows the active consumers in generated module paths",async()=>{
  await fixture(app,library,async(render,dir)=>{
    const src=join(dir,"src"),dest=join(dir,"output"),file=join(src,"app/src/main.rs");
    const modules=moduleIndex(src,dest),entry=modules.target(file),ts=render(app);
    await Bun.write(entry,ts);
    await modules.writePaths(new Map([[file,ts]]));
    const config=()=>JSON.parse(readFileSync(join(dest,"tsconfig.json"),"utf8"));
    expect(config().compilerOptions.paths["@rc2ts/c"][0]).toEndWith("src/std-c.ts");
    expect(config().compilerOptions.paths["@rc2ts/compat"]).toBeUndefined();
    run([process.execPath,entry],[],"1%\n",7);
    await moduleIndex(src,dest).writePaths(new Map(),true);
    expect(config().compilerOptions.paths["@rc2ts/c"]).toBeDefined();
    await moduleIndex(src,dest).writePaths(new Map([[file,"function main(){}\nmain();\n"]]),true);
    expect(config().compilerOptions.paths["@rc2ts/c"]).toBeUndefined();
  });
});

test("integer matches need disjoint, checked, side-effect-free formats and a final wildcard",async()=>{
  const src=program("",String.raw`
    let chosen = match n { 0x1 => b"A%d\n\0", 5 => b"B%d\n\0", _ => b"C%d\n\0", };
    unsafe {
      console_io::printf(chosen as *const u8 as *const i8, n);
    }
    0
  `);
  await fixture(src,library,async(render,dir)=>{
    const text=render(src);
    expect(text).toContain("match(n, {");
    const entry=join(dir,"subject.ts");
    await Bun.write(entry,text);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      run(cmd,[],"A1\n");
      run(cmd,["🍊"],"C2\n");
      run(cmd,["甲","乙","丙","丁"],"B5\n");
    }
    for(const invalid of [
      src.replace("0x1 =>","5 =>"),src.replace("5 =>","1 =>"),src.replace("_ =>","6 =>"),
      src.replace("0x1 =>","_ =>"),src.replace("0x1 =>","0x80000000 =>"),
      src.replace("A%d","A"),src.replace("B%d","B%s"),src.replace("B%d\\n\\0","B%d"),
      src.replace("5 =>","5 if n==0 =>"),src.replace("let chosen","let mut chosen"),
      src.replace("as *const i8, n","as *const i8")
    ])expect(()=>render(invalid)).toThrow();
  });
},60_000);
