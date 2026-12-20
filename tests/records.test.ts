import {expect,test} from "bun:test";
import {recordInitializer} from "../src/record-syntax";
import {rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {auditExample} from "./example-audit";

test("struct updates preserve statement order, ownership of scalar fields and UTF-8",()=>{
  const source=`
    #[derive(Copy, Clone)]
    struct Pair { a:i32, b:i32 }
    fn make() -> Pair { println!("後面 🍋"); Pair {a:0, b:1} }
    fn first() -> i32 { println!("前面 🌱"); 20 }
    fn main(){
      let a = 40;
      let mut old = Pair { a, b: 1 };
      old.b = 2;
      let next = Pair { a: first(), ..make() };
      let last = Pair { b: next.a, ..old };
      println!("{} {} {} {}", old.a, old.b, next.b, last.b);
    }`;
  const {ts,passed}=auditExample(source);
  expect(passed).toBeTrue();
  expect(ts).toContain("{a, b: 1}");
  expect(ts).toContain("{...old, b: next.a}");
  const run=Bun.spawnSync([process.execPath,"-"],{stdin:Buffer.from(ts)});
  expect(run.stderr.toString()).toBe("");
  expect(run.stdout.toString()).toBe("前面 🌱\n後面 🍋\n40 2 1 20\n");
});

test("flat initializers split at field boundaries and require defaults for bare ..",()=>{
  const names=["x","y","z"];
  const row=rustTokens("x: n < m, y: G::<A,B>::new(1,2), ..source()");
  const {base,fields,remaining}=recordInitializer(row,names);
  expect(base).toEqual(rustTokens("source()"));
  expect(fields.map(f=>f.value)).toEqual([["n","<","m"],rustTokens("G::<A,B>::new(1,2)")]);
  expect([...remaining]).toEqual(["z"]);
  expect(recordInitializer(["x",",",".."],names,new Set(["y","z"])).base).toEqual([]);
  expect(()=>recordInitializer(["x",",",".."],names,new Set(["y"]))).toThrow("missing field z");
  expect(()=>recordInitializer(rustTokens("..a, x"),names)).toThrow("last");
  expect(()=>recordInitializer(rustTokens("..a,"),names)).toThrow("comma");
});

test("invalid struct construction and assignment stop before TypeScript emission",()=>{
  const program=(stmt:string)=>translate("struct A {x:i32, y:i32} fn main(){ let a=A{x:0,y:0}; "+stmt+" }");
  for(const [stmt,message] of [
    ["let b=A{x:1};","missing field y"],
    ["let b=A{x:1,x:2,..a};","duplicate field x"],
    ["let b=A{x:1,z:2,..a};","unknown or duplicate field z"],
    ["let b=A{x:1,..};","update base"],
    ["let b=A{x:1,..0};","E0308"],
    ["let b=A{x,..a};","unknown local x"],
    ["a.x=9;","E0594"],
    ["let mut c=A{..a};c.z=9;","E0609"],
  ])expect(()=>program(stmt)).toThrow(message);
});
