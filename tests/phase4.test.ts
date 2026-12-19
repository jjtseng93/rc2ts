import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translate} from "../src/translate";
import {compileRust} from "../src/rustc";

const clang=Bun.which("clang")??Bun.which("clang-19");
async function execute(source:string,expected:string){
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-data-"));
  try {
    const rs=join(dir,"input.rs"),ts=join(dir,"input.ts");
    await Bun.write(rs,source);
    await Bun.write(ts,translate(source));
    const js=Bun.spawnSync([process.execPath,ts],{cwd:dir,timeout:3000});
    expect(js.exitCode).toBe(0);
    expect(js.stdout.toString()).toBe(expected);
    const ir=await compileRust(rs);
    if(clang){
      const build=Bun.spawnSync([clang,"-x","ir","-","-Wno-override-module","-o","prog"],{cwd:dir,stdin:Buffer.from(ir)});
      if(build.exitCode)throw Error(build.stderr.toString());
      const run=Bun.spawnSync([join(dir,"prog")],{cwd:dir,timeout:3000});
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString()).toBe(expected);
    }
    return ir;
  }finally{rmSync(dir,{recursive:true,force:true});}
}
test("repr(C) offsets stay in declaration order, initializers run in source order",async()=>{
  await execute(`
    #[repr(C)]
    struct Header { kind:u8, length:u32, flags:u16 }
    impl Header { fn double(&self)->u32 { self.length * 2 } }
    fn probe(n:u32)->u32 { println!("{}", n); n }
    fn main(){
      let h = Header { flags: 5, length: probe(21), kind: 7 };
      println!("📦 {} {} {}", h.kind, h.double(), h.flags);
      println!("{} {} {}", std::mem::size_of::<Header>(), std::mem::align_of::<Header>(), std::mem::offset_of!(Header, length));
    }`,"21\n📦 7 42 5\n12 4 4\n");
});

test("borrowed slice iteration, byte boundaries and emoji",async()=>{
  const source=await Bun.file("examples/slices.rs").text();
  const ir=await execute(source,"3 42 🌱\n10 true false\n");
  expect(ir).toContain("br i1");
  expect(ir).toContain('call i32 @"crate::twice"');
});
test("mutable and raw aliases refer to the same local",async()=>{
  await execute(await Bun.file("examples/pointers.rs").text(),"18\n");
});
test("reject partial UTF-8 scalars, invalid ranges and unsafe dereferences",()=>{
  for(const [stmt,err] of [
    ['let t="🌱";let s=&t[0..2];',"UTF-8"],
    ["let a=[1,2];let s=&a[2..3];","bounds"],
    ["let mut x=2;let p=&raw mut x;*p=0;","E0133"],
    ["let mut x=2;let p=&x;*p=0;","E0594"]
  ])expect(()=>translate("fn main(){"+stmt+"}")).toThrow(err);
});

test("Copy snapshots, destructuring, explicit drop and moved locals",async()=>{
  await execute(await Bun.file("examples/drops.rs").text(),"moved 2\ndrop 2\ndrop 3\n5 8 13\ndrop 1\n");
  expect(()=>translate("struct T { n:i32 } fn main(){let a=T{n:1};let b=a;println!(\"{}\",a.n);}")).toThrow("E0382");
});
test("record fields drop in declaration order after the owner",async()=>{
  await execute(`
    struct Item(i32);
    impl Drop for Item { fn drop(&mut self){println!("{}",self.0);} }
    struct Both { first:Item, second:Item }
    impl Drop for Both { fn drop(&mut self){println!("owner");} }
    fn main(){let pair=Both{second:Item(2),first:Item(1)};}
  `,"owner\n1\n2\n");
});

test("borrowed tree, recursive methods and tagged enum alignment",async()=>{
  const source=await Bun.file("examples/tree.rs").text();
  const ir=await execute(source,"🌳 42\n12 4 4\n24 8\n");
  expect(ir).toContain('call i32 @"crate::double"');
  await execute(source.replace("double(5)","double(50)").replace("&pair, &right","&pair, &middle"),"🌳 124\n12 4 4\n24 8\n");
  expect(()=>translate(source.replace("Tree::Leaf(value) => *value,",""))).toThrow("E0004");
});

test("slice references, tuple captures and wide pointer size",async()=>{
  await execute(`
    use std::mem::{size_of, align_of};
    fn main(){
      let mut n=0;
      let values=[2,3,4];
      for x in &values { n+=*x; }
      let (a,b)=(n,12);
      let s="樹🍋木";
      let fruit=&s[3..7];
      println!("{a} {b} {fruit} {} {} {}", &s[7..],size_of::<&[i32]>(),align_of::<usize>());
    }`,"9 12 🍋 木 16 8\n");
});
