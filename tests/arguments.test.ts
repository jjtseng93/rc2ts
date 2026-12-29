import {expect,test} from "bun:test";
import {translate} from "../src/translate";
import {checkSimilarity} from "../src/similarity";
import {withoutNativeLibrary} from "../src/argument-prelude";
import {execute} from "./execute";

test("every demo keeps the full Rust main caller above 60% excluding only its native library",async()=>{
  for(const file of new Bun.Glob("examples/*.rs").scanSync(".")){
    const rust=await Bun.file(file).text();
    const ts=withoutNativeLibrary(translate(rust));
    const source=rust.match(/fn main\(\) \{[^]*?\n\}/)?.[0];
    const output=ts.match(/(?:async )?function main\(\) \{[^]*?\n\}/)?.[0];
    if(!source||!output)throw Error(file);
    if(source.includes("args().nth("))expect(output).toContain("$std.env.args().nth(");
    if(source.includes("args().collect("))expect(output).toContain("args().collect(");
    checkSimilarity(file+" main",source,output);
  }
});

test("native argument readers preserve strings and parse only in-range decimal integers",async()=>{
  const source=`fn read(index: usize, fallback: i32) -> i32 {
    std::env::args().nth(index).and_then(|value| value.parse::<i32>().ok()).unwrap_or(fallback)
  }
  fn main(){
    let n=read(1,12);
    let m=std::env::args().nth(2).and_then(|s| s.parse::<u32>().ok()).unwrap_or(3);
    println!("{} {} {}",n,m,std::env::args().nth(3).as_deref().unwrap_or("world"));
  }`;
  await execute(source,"12 3 world\n");
  await execute(source,"-2147483648 4294967295 👩🏾‍💻\n",["-2147483648","+4294967295","👩🏾‍💻"]);
  await execute(source,"12 3 \n",["2147483648","4294967296",""]);
  await execute(source,"12 3 world\n",[" 12x","-0"]);
  await execute(source,"0 7 world\n",["-0","+0007"]);
},30000);

test("fib handles both u32 boundaries and reports an out-of-range index",async()=>{
  const source=await Bun.file("examples/control_flow.rs").text();
  await execute(source,"fib(0) = 0\ngcd(0, 17) = 17\n",["0","0","17"]);
  await execute(source,"fib(47) = 2971215073\ngcd(1071, 462) = 21\n",["47"]);
  await execute(source,"fib index must be 0..=47\ngcd(1071, 462) = 21\n",["48"]);
},30000);
