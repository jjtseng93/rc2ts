import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {BTreeMap} from "../src/compat";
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

async function indexed<T>(lib:string,modules:Record<string,string>,
    run:(index:ReturnType<typeof moduleIndex>,path:(name:string)=>string)=>Promise<T>){
  const root=mkdtempSync(join(tmpdir(),"rust-struct-"));
  const src=join(root,"src"),dst=join(root,"output"),path=(name:string)=>join(src,"data/src",name+".rs");
  try{
    await Bun.write(join(src,"data/Cargo.toml"),'[package]\nname="cart"\nedition="2021"\n');
    await Bun.write(path("lib"),lib);
    for(const [name,body] of Object.entries(modules))await Bun.write(path(name),body);
    return await run(moduleIndex(src,dst),path);
  }finally{rmSync(root,{recursive:true,force:true});}
}

test("enum-keyed collections retain order, duplicates, borrowed strings and private use bindings",async()=>{
  const source=`use std::borrow::Cow;
    use std::collections::BTreeMap;
    use crate::Day;
    pub type Schedule=BTreeMap<Day, Vec<Cow<'static,str>>>;
    pub(super) fn new(rows:&[(Day,&[&'static str])])->Schedule {
        rows.iter().map(|(day, line)| (*day, line.iter().map(|s| (*s).into()).collect())).collect()
    }
    pub fn weekdays()->Schedule {
        new(&[(Day::Friday, &["週末☕"]), (Day::Monday, &["早安"]), (Day::Friday, &["午餐🍱", "回家"])])
    }
    pub fn weekend()->Schedule { new(&[]) }
  `;
  await indexed("pub enum Day { Monday, Tuesday, Wednesday, Thursday, Friday } mod meals;",{meals:source},async(m,path)=>{
    const file=path("meals"),target=m.target(file);
    const emit=(rs:string)=>translate(rs,target,m.resolver(file,target,()=>undefined,true));
    const ts=emit(source);
    expect(ts).toContain("rows.map(([day, line])");
    expect(ts).toContain("import { Day }");
    await Bun.write(target,ts);
    await m.writePaths(new Map([[file,ts]]));
    const api=await import(target);
    expect([...api.weekdays()]).toEqual([[0,["早安"]],[4,["午餐🍱","回家"]]]);
    expect(api.weekend().size).toBe(0);
    expect(()=>emit(source.replace("Day::Monday","Day::Yesterday"))).toThrow();
    expect(()=>emit(source.replace("(*s).into()","(*day).into()"))).toThrow();
  });
  expect([...BTreeMap.collect([[11,"上"],[2,"下"],[11,"左"]])]).toEqual([[2,"下"],[11,"左"]]);
});
