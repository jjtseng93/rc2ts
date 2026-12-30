import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {translateTree} from "../src/main";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

function fixture(dir:string,source:string,arch="arm64"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  const file=join(src,"lib.rs");
  writeFileSync(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"));
  const target=idx.target(file);
  const resolver=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),resolver.recordIndex!(),resolver);
  return {idx,ts,out,file,target};
}

const sample=`pub struct Totals {
    pub start: i32,
    pub end: i32,
}
impl Totals {
    pub fn sum(&self) -> i32 {
        let mut current = self.start;
        let mut total = 0;
        while current < self.end {
            total += current;
            current += 1;
        }
        total
    }
    pub fn step(&mut self, increment: i32) {
        self.start += increment;
    }
}
pub enum Query<T> { Empty, One(T), Two { first: T, second: T } }
impl<T> Query<T> {
    pub fn selected(self, default_value: T) -> T {
        match self {
            Self::Empty => default_value,
            Self::One(item) => item,
            Self::Two { first: _, second } => second,
        }
    }
}
pub fn choose(value: Option<i32>, alternate: i32) -> i32 {
    match value {
        Some(i) => i,
        None => alternate,
    }
}
pub fn sum_pairs(values: &[i32], from: i32, to: i32) -> i32 {
    let mut total = 0;
    for number in from..to { total += number; }
    for item in values { total += *item; }
    total
}
pub fn emoji(text: &str, code: char) -> usize {
    if code > '😄' { text.len() } else { 0 }
}
pub fn increment(pair: (i32, i32)) -> i32 {
    let (left, right) = pair;
    let value = apply(left, |v| v + 3);
    let value = value + right;
    value
}
fn apply(x: i32, callback: fn(i32) -> i32) -> i32 { callback(x) }
`;

test("checked whole bodies preserve places, matches, closures, loops and Unicode",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-emitter-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {ts,idx,out,file,target}=fixture(dir,sample,arch);
      expect(ts).toContain("this.start += increment");
      expect(ts).toContain("switch (this.tag)");
      expect(ts).toContain("let $value = value + right;");
      expect(ts).toContain("apply(left, v => v + 3)");
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      await Bun.write(entry,`import {Totals, Query, choose, sum_pairs, emoji, increment} from "./lib";
const x=new Totals({start:0,end:6});
console.log(x.sum());
x.step(2);
console.log(x.sum());
function at(q:Query<number>){return q.selected(11)}
console.log(at(Query.One(3)), at(Query.Empty), at(Query.Two({first:19,second:29})));
console.log(choose(null,3),choose(0,3));
console.log(sum_pairs([4,10],1,5),emoji("中文 👩🏽‍💻","🥳"),emoji("hello","😄"),increment([7,12]));
`);
      expect(auditProbe(dir,target,config).causes).toBe(0);
      const {probe,causes}=buildProbe(dir,entry,config);
      expect(causes).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.stderr.toString()).toBe("");
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString()).toBe("15\n14\n3 11 29\n3 0\n24 22 0 22\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("a missing body, incompatible binding, or unchecked attribute fails the whole module",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-invalid-"));
  try{
    for(const s of [
      "fn gone();", "fn wrong()->i32{false}", "fn nope(){missing();}",
      "fn bad(x:&mut i32){*x=2;}", "fn bad(x:i32){x=1;}",
      "fn bad(a:i32)->bool{let v: i32=if a>0{return 1i32}else{0}; v>0}",
      "fn bad(a:bool)->i32 { match a { true=>1, } }",
      "fn bad(a:i32)->i32 { apply(a, |x| false) }",
      "fn bad(a:i32)->i32 { let (x,y)=a; x+y }",
      "fn bad(a:i32)->u8 { a }", "fn bad()->u8 { 300u8 }",
      "fn bad()->i32{ let v:i32=12; }", "fn bad()->i32 { 1 + false }",
      "#[unknown] fn bad(){}", "#[repr(C)] pub struct Unhandled {pub x:i32}",
      "impl Totals { fn extra(&self) { self.start=12; } }",
    ])expect(()=>fixture(dir,sample+s)).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("the indexed translator accepts complete slice loops and rejects unknown callees",async()=>{
  const root=mkdtempSync(join(tmpdir(),"rc2ts-body-tree-"));
  try{
    const src=join(root,"input"),out=join(root,"out"),file=join(src,"src/lib.rs");
    await Bun.write(join(src,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    const rs=`
pub fn count_selected_numbers(numbers: &[i32], lower_bound: i32, upper_bound: i32) -> i32 {
    let mut selected_count = 0;
    for value in numbers {
        if lower_bound <= *value && *value < upper_bound {
            selected_count += 1;
        }
    }
    selected_count
}

pub fn count_selected_pairs(first: &[i32], second: &[i32], lower_bound: i32, upper_bound: i32) -> i32 {
    let selected_first = count_selected_numbers(first, lower_bound, upper_bound);
    let selected_second = count_selected_numbers(second, lower_bound, upper_bound);
    selected_first + selected_second
}
`;
    await Bun.write(file,rs);
    expect(await translateTree(src,out)).toEqual({written:1,errors:[]});
    const target=join(out,"src/lib.ts");
    const ts=await Bun.file(target).text();
    expect(ts).toContain("for (let value of numbers)");
    expect(ts).toContain("count_selected_numbers(second, lower_bound, upper_bound)");
    const entry=join(out,"src/test.ts");
    await Bun.write(entry,'import {count_selected_pairs} from "./lib"; console.log(count_selected_pairs([-1,2,5],[0,2,4],0,5));');
    const {probe,causes}=buildProbe(root,entry,join(out,"tsconfig.json"));
    expect(causes).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]])expect(Bun.spawnSync(cmd,{cwd:out}).stdout.toString()).toBe("4\n");
    await Bun.write(file,rs.replace("count_selected_numbers(first","unresolved(first"));
    expect((await translateTree(src,out)).written).toBe(0);
    expect(await Bun.file(target).exists()).toBeFalse();
  }finally{rmSync(root,{recursive:true,force:true});}
},30000);

test("a branch initializer infers one type and still returns from the enclosing function",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-branch-"));
  const source=`
pub fn compute(start: i32, readings: &[i32], override_value: Option<i32>) -> i32 {
    let previous = if start < 0 {
        return -1;
    } else {
        let start = start + 1;
        start
    };
    let chosen = match override_value {
        Some(value) => value,
        None => previous,
    };
    let mut sum = 0;
    for v in readings {
        let step = if *v == 0 { continue; } else { *v };
        sum += step;
    }
    sum + chosen
}
pub fn early_exit(a: i32) -> bool {
    let v: i32 = if a > 0 { return true } else { 0 };
    v > 0
}
`;
  try{
    const {ts,idx,out,file,target}=fixture(dir,source);
    expect(ts).toContain("let previous: i32;");
    expect(ts).toContain("let chosen: i32;");
    expect(ts).toContain("return true;");
    expect(ts).not.toContain("=>");
    const cfg=join(out,"tsconfig.json");
    await Bun.write(target,ts);
    await idx.writePaths(new Map([[file,ts]]));
    const entry=join(out,"main.ts");
    await Bun.write(entry,`import {compute,early_exit} from "./src/lib";
console.log(compute(-1,[2,3],null), compute(3,[11,0,4],null), compute(10,[-9],7), early_exit(9), early_exit(-2));`);
    const {probe,causes,log}=buildProbe(dir,entry,cfg);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(cmd,{cwd:out});
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString()).toBe("-1 19 -2 true false\n");
    }
    for(const bad of [
      source.replace("None => previous","None => false"),
      source.replace("return -1;","return false;"),
      source.replace("Some(value) => value,",""),
    ])expect(()=>fixture(dir,bad)).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

test("let chains and match guards bind left to right and do not repeat the fallback",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-conditions-"));
  try{
    const source=`pub fn next_value(items:&mut Vec<i32>) -> Option<i32> { items.pop() }
pub fn paired(items: &mut Vec<i32>, allow: bool) -> i32 {
    let result = if allow && let Some(left) = next_value(items)
        && left > 0 && let Some(right) = next_value(items) && right > 0 {
        left + right
    } else {
        -1
    };
    result
}
pub fn while_positive(items: &mut Vec<i32>) -> i32 {
    let mut total = 0;
    while let Some(x) = next_value(items) && x > 0 {
        if x == 2 { continue; }
        total += x;
    }
    total
}
pub fn guarded(original:Option<i32>, items:&mut Vec<i32>) -> i32 {
    let selected = match original {
        Some(x) if let Some(y) = next_value(items) && y > x => y,
        Some(x) => x,
        None => -1,
    };
    selected
}
pub fn statement(items: &mut Vec<i32>, arg: Option<i32>, acc:&mut Vec<i32>) {
    if let Some(a) = arg && let Some(b) = next_value(items) && a > b {
        acc.push(a);
    } else {
        acc.push(0);
    }
    match arg {
        Some(a) if a > 0 => acc.push(a),
        _ => acc.push(-1),
    }
}
pub fn shadow(x: i32, item: Option<i32>) -> i32 {
    if let Some(x) = item && x > 0 { x } else { x }
}
pub fn sequential(items:&mut Vec<i32>) -> i32 {
    let mut result = 0;
    if let Some(i) = next_value(items) && i > 0 { result += i; }
    if let Some(i) = next_value(items) && i < 0 { result -= i; }
    while let Some(i) = next_value(items) && i > 0 {
        match i {
            j if j == 1 => continue,
            j if j > 5 => break,
            j => result += j,
        }
    }
    result
}`;
    for(const arch of ["arm64","x64"]){
      const {idx,ts,out,file,target}=fixture(dir,source,arch);
      expect(ts).toContain("next_value(items)");
      expect(ts).not.toContain("(() =>");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"src/caller.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`import {paired,while_positive,guarded,statement,shadow,sequential} from "./lib";
const values=[1,0,4,2,3,-2,6,2];
console.log(paired(values,false),values.length,paired(values,true),values.length,paired(values,true),values.length);
console.log(while_positive(values),values.length);
const extra=[2,5],record:number[]=[];
console.log(guarded(null,extra),extra.length,guarded(3,extra),guarded(3,extra),extra.length);
statement([1],3,record);
statement([7],3,record);
statement([],null,record);
console.log(record.join(","),shadow(7,0),shadow(7,2),shadow(7,null));
const sequence=[99,6,3,1,-2,4];
console.log(sequential(sequence),sequence.length);
`);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const args of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(args,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("-1 8 8 6 -1 5\n7 1\n-1 2 5 3 0\n3,3,0,3,0,-1 7 2 7\n9 1\n");
      }
    }
    for(const bad of [
      source.replace("left + right","left + false"),
      source.replace("result\n}","right\n}"),
      source.replace("&& x > 0","&& x"),
      source.replace("Some(x) => x","Some(x) => y"),
      source.replace("allow && let","allow || let"),
    ])expect(()=>fixture(dir,bad)).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("data-only modules retain constant dependencies, field types and derived methods",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-data-only-"));
  try{
    const source=`
pub const OFFSET: u32 = 19;
pub const LIMIT: u32 = OFFSET + 23;
pub type Label<'s> = &'s str;
#[derive(Clone, Default)]
pub struct Limits { pub start: u32, pub end: u32 }
pub enum Mode { Disabled, Enabled }
`;
    for(const arch of ["arm64","x64"]){
      const {idx,ts,out,file,target}=fixture(dir,source,arch);
      expect(ts).toContain("LIMIT: u32 = OFFSET + 23;");
      expect(ts).toContain("type Label<$s> = str;");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`
import {Mode, Limits, LIMIT, type Label} from "./src/lib";
const label: Label<"static">="區間🦀";
const item=Limits.default();
item.end=LIMIT;
console.log(label,item.clone().end,Mode.Enabled);
`);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("區間🦀 42 1\n");
      }
    }
    for(const bad of ["pub struct A{pub x: Unresolved}", "pub static mut N: i32=0;",
        "pub const X:u32=unknown();", "pub type R=Unknown;", "pub const X:u32=Y;pub const Y:u32=0;"])
      expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
