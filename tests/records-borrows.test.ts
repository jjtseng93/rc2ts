import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

async function execute(rs:string,stdout:string){
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-borrows-"));
  try{
    const text=translate(rs),entry=join(dir,"program.ts");
    await Bun.write(entry,text);
    const {probe,causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const proc=Bun.spawnSync(cmd);
      expect(proc.exitCode,proc.stderr.toString()).toBe(0);
      expect(proc.stdout.toString()).toBe(stdout);
    }
    return text;
  }finally{rmSync(dir,{recursive:true,force:true});}
}

test("scalar borrows work across normal Rust calls with no foreign ABI",async()=>{
  await execute(`
    fn read(n:&i32)->i32 { *n }
    fn inc(n:&mut i32, amount:i32)->i32 {
        *n = *n + amount;
        *n + 1
    }
    fn forward(n:&mut i32)->i32 { inc(n,5) }
    fn main(){
        let mut initial=2;
        let after=forward(&mut initial);
        let r=&mut initial;
        let next=inc(r,3);
        println!("🦀 {} {} {}", after, next, read(&initial));
    }`,"🦀 8 11 10\n");
},60_000);

test("the borrowed field belongs to the resolved type, not to every field of the same name",async()=>{
  const text=await execute(`
    struct Score { count:i32, weight:i32 }
    struct Other { count:i32 }
    fn score(n:i32)->Score { Score { count:n, weight:10 } }
    fn add(n:&mut i32) { *n += 5; }
    fn run(mut n:i32) {
        let mut score=score(n);
        let other=Other {count:n};
        add(&mut score.count);
        add(&mut n);
        let r=&mut n;
        *r = *r + 5;
        println!("🍊 {} {} {} {}", score.count, score.weight, n, other.count);
    }
    fn main() { run(1); }
  `,"🍊 6 10 11 1\n");
  expect(text).toContain("type Other = { count: i32 }");
  expect(text).toContain("weight: i32");
},60_000);

test("shared arguments reject writes, duplicate mutable places, mismatched types and immutable owners",()=>{
  const program=(body:string)=>`
    struct Metric { value:i32 }
    fn update(n:&mut i32){ *n += 1; }
    fn both(n:&mut i32,b:&mut i32){ *n += 1; *b += 1; }
    fn main(){ ${body} }
  `;
  expect(()=>translate(program("let n=1; update(&mut n);"))).toThrow("E0596");
  expect(()=>translate(program("let mut n:u32=1; update(&mut n);"))).toThrow("E0308");
  expect(()=>translate(program("let mut n=1; both(&mut n,&mut n);"))).toThrow("E0499");
  expect(()=>translate(program("let mut n=1; let r=&mut n; both(r,&mut n);"))).toThrow("E0499");
  expect(()=>translate(program("let a=Metric{value:1}; update(&mut a.value);"))).toThrow("E0596");
  expect(()=>translate(program("let mut a=Metric{value:1}; update(&mut a.missing);"))).toThrow();
  expect(()=>translate("fn invalid(n:&i32){*n += 1;} fn main(){}")).toThrow("E0594");
});
