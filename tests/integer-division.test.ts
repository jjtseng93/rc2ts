import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translate} from "../src/translate";
import {auditExample} from "./example-audit";
import {execute} from "./execute";
import {buildProbe} from "./native-audit";

// The array selects the structured program translator even for the
// ordinary integer helpers above main. Both paths must truncate each /.
const arithmetic=`fn quotient(numerator: i32, divisor: i32) -> i32 {
    numerator / divisor
}

fn rounded_product(value: i32) -> i32 {
    value / -2 * 3 + value * 2 / 3
}

fn nested(value: i32) -> i32 {
    let adjustment = 2 + value / 5;
    (value + adjustment) / (9 / 4) / 2
}

fn main() {
    let values = [17, -17, 7, -7, 0, 1, -1];
    for value in values {
        println!("{} {} {} {} {}", value, quotient(value, -3), rounded_product(value), nested(value), value / 2);
    }
}
`;
const expected=`17 -5 -13 5 8
-17 5 13 -4 -8
7 -2 -5 2 3
-7 2 5 -1 -3
0 0 0 0 0
1 0 0 0 0
-1 0 0 0 0
`;
const calls=`fn observe(value: i32) -> i32 {
    println!("📢 {}", value);
    value
}
fn main() {
    let values = [17, -3];
    let answer = observe(values[0]) / observe(values[1]);
    println!("{}", answer);
}
`;

for(const [description,source,stdout] of [
  ["signed quotients, precedence and nested divisors",arithmetic,expected],
  ["left and right operands evaluated exactly once",calls,"📢 17\n📢 -3\n-5\n"]
]){
  test("structured integer division: "+description,async()=>{
    const {score,ts}=auditExample(source);
    expect(score).toBeGreaterThanOrEqual(.60);
    const ir=await execute(source,stdout);
    expect(ir).toContain("sdiv i32");
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-quotient-"));
    try{
      const file=join(dir,"input.ts");
      await Bun.write(file,ts);
      const {causes,probe,log}=buildProbe(dir,file,null);
      expect(causes,log).toBe(0);
      const run=Bun.spawnSync([probe],{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe(stdout);
    }finally{rmSync(dir,{recursive:true,force:true});}
  },120_000);
}

test("integer division rejects literal and runtime zero divisors",()=>{
  expect(()=>translate(arithmetic.replace("value / 5","value / 0"))).toThrow("整數除數不可為零");
  const input=translate(calls.replace("[17, -3]","[17, 0]"));
  const run=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(input)});
  expect(run.exitCode).not.toBe(0);
  expect(run.stderr.toString()).toContain("RangeError");
  expect(run.stdout.toString()).toBe("📢 17\n📢 0\n");
});

test("floating division stays fractional",()=>{
  const source='fn ratio(a:f64,b:f64)->f64{a / b} fn main(){println!("{}",ratio(7.0,2.0));}';
  expect(translate(source)).toContain("return a / b;");
});
