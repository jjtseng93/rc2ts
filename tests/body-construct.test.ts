import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {$String,vecOps,repeatVec,repeatRows,replaceStr} from "../src/compat";
import {auditProbe,buildProbe} from "./native-audit";

function fixture(dir:string,source:string,arch="arm64"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  const file=join(src,"lib.rs");
  writeFileSync(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux")),target=idx.target(file);
  const resolver=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),resolver.recordIndex!(),resolver);
  return {idx,out,file,target,ts};
}
test("vector edits preserve identity, source order and checked boundaries",()=>{
  const values=[1,2,3];
  expect(()=>vecOps.swap(values,1,3)).toThrow(RangeError);
  expect(()=>vecOps.remove(values,3)).toThrow(RangeError);
  expect(()=>vecOps.swap_remove(values,3)).toThrow(RangeError);
  expect(()=>vecOps.insert(values,4,1)).toThrow(RangeError);
  expect(()=>vecOps.split_off(values,-1)).toThrow(RangeError);
  expect(()=>vecOps.append(values,values)).toThrow();
  expect(values).toEqual([1,2,3]);
  vecOps.insert(values,3,4);
  vecOps.swap(values,0,0);
  expect(vecOps.swap_remove(values,0)).toBe(1);
  expect(values).toEqual([4,2,3]);
  expect(vecOps.remove(values,1)).toBe(2);
  const seen:number[]=[];
  vecOps.retain(values,n=>{seen.push(n);return n!==4;});
  expect(seen).toEqual([4,3]);
  expect(values).toEqual([3]);
  vecOps.truncate(values,100);
  expect(values).toEqual([3]);
  vecOps.resize(values,3,0);
  expect(values).toEqual([3,0,0]);
  vecOps.dedup(values);
  expect(values).toEqual([3,0]);
  const floats=[NaN,NaN,-0,0,1,1,0];
  vecOps.dedup(floats);
  expect(floats).toEqual([NaN,NaN,-0,1,0]);
  const rows=repeatRows([1,2],3);
  rows[0].push(3);
  expect(rows).toEqual([[1,2,3],[1,2],[1,2]]);
  expect(()=>repeatVec("a",-1)).toThrow(RangeError);
  expect(()=>repeatRows([],1.5)).toThrow(RangeError);
});
test("String mutators operate on UTF-8 boundaries and remove complete scalars",()=>{
  const s=$String.from("a🦀界");
  for(const i of [2,3,4,6,7]){
    expect(()=>s.truncate(i)).toThrow(RangeError);
    expect(()=>s.remove(i)).toThrow(RangeError);
    expect(()=>s.insert(i,"!")).toThrow(RangeError);
    expect(()=>s.split_off(i)).toThrow(RangeError);
    expect(s.text).toBe("a🦀界");
  }
  expect(()=>s.remove(8)).toThrow(RangeError);
  expect(()=>s.insert_str(9,"b")).toThrow(RangeError);
  s.truncate(90);
  expect(s.text).toBe("a🦀界");
  expect(s.pop()).toBe("界");
  expect(s.pop()).toBe("🦀");
  expect(s.pop()).toBe("a");
  expect(s.pop()).toBeNull();
  expect(replaceStr("a🦀","","-")).toBe("-a-🦀-");
  expect(replaceStr("aaa","aa","$&")).toBe("$&a");
  expect(()=>$String.with_capacity(-1)).toThrow(RangeError);
});
test("unresolved element types, invalid mutations and shadowed constructors fail closed",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-construct-invalid-"));
  try{
    for(const source of [
      "fn bad(){let mut v=Vec::new();v.clear();}",
      "fn bad(){let v=vec![];v.len();}",
      "fn bad(){let mut v=Vec::new();v.push(2);v.push(false);}",
      "fn bad()->Vec<i32>{let v=Vec::new();v.push(3);v}",
      "fn bad()->Vec<i32>{Vec::<bool>::new()}",
      "fn bad()->Vec<i32>{Vec::new(1)}",
      "fn bad()->Vec<i32>{Vec::with_capacity(false)}",
      "fn bad()->Vec<i32>{vec![1,false]}",
      "fn bad()->Vec<i32>{vec![2;false]}",
      "fn bad()->Vec<i32>{vec![3;1;1]}",
      "struct Cell(i32);fn bad(x:Cell)->Vec<Cell>{vec![x;2]}",
      "fn bad(v:&[i32]){v.swap(0,1);}",
      "fn bad(v:&mut Vec<i32>){v.append(v);}",
      "fn bad(v:&mut Vec<i32>){v.insert(false,1);}",
      "fn bad(v:&mut Vec<i32>){v.resize(2,false);}",
      "fn bad(v:&mut Vec<f32>){v.sort();}",
      "fn bad(v:&mut Vec<i32>){v.retain(|_|0);}",
      "fn bad()->Box<i32>{Box::new(false)}",
      "fn bad(x:&mut Box<i32>){x.as_mut();}",
      "fn bad(x:&String){x.clear();}",
      "fn bad(x:&mut String){x.push(2);}",
      "fn bad(x:&mut String){x.push_str('a');}",
      "fn bad()->String{String::from(123)}",
      "fn bad(s:String)->String{s+1}",
      "fn bad()->Result<i32,u8>{Result::<i32,bool>::Ok(1)}",
      "fn bad()->Option<i32>{Some::<bool>(true)}",
      "fn bad()->Option<Option<i32>>{Option::<Option<i32>>::None}",
      "fn bad()->Option<i32>{Option::None(1)}",
      "struct Vec<T>(T);fn bad()->Vec<i32>{Vec::new()}",
      "struct String(i32);fn bad()->String{String::new()}",
      "struct Option<T>(T);fn bad()->Option<i32>{Option::Some(1)}",
    ])expect(()=>fixture(dir,source),source).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const source=`pub fn numbers() -> Vec<i32> {
    let mut numbers = Vec::new();
    numbers.push(1);
    numbers.push(2);
    numbers
}
pub fn bytes() -> Vec<u8> {
    let mut data = vec![];
    data.push(42);
    data
}
pub fn accumulated(xs:&[i32]) -> Vec<i32> {
    let mut output = Vec::with_capacity(xs.len());
    for &n in xs { output.push(n + 1); }
    output
}
pub fn count(xs:&[i32])->usize{
    let mut v = Vec::new();
    for &n in xs { if n>0 { v.push(n); } }
    v.len()
}
pub fn copy(xs:&[i32])->usize{
    let mut v = vec![];
    v.extend_from_slice(xs);
    v.len()
}
pub fn pushed<T>(x:T) -> Vec<T> {
    let mut data=Vec::new();
    data.push(x);
    data
}
pub fn empty() -> Vec<u32> { Vec::<u32>::new() }
pub fn capacity(n:usize) -> Vec<i32> { Vec::with_capacity(n) }
pub fn repeat(n:usize) -> Vec<i32> { vec![3; n] }
pub fn matrix(n:usize) -> Vec<Vec<i32>> { vec![vec![1,2,3]; n] }
pub fn cloned() -> Vec<i32> { Vec::from([1,2,3]) }
pub fn boxed(x:i32)->Box<i32> { Box::new(x) }
pub fn unbox(x:Box<i32>)->i32 { *x }
pub fn opt(x:i32)->Option<i32> { Option::Some(x) }
pub fn none()->Option<i32> { Option::<i32>::None }
pub fn some(x:i32)->Option<i32> { Some::<i32>(x) }
pub fn fallible(x:i32)->Result<i32,u8> { Result::<i32,u8>::Ok(x) }
pub fn problem(e:u8)->Result<i32,u8> { Err::<_,u8>(e) }
pub fn text(input:&str)->String { String::from(input) }
pub fn add(text:&mut String, ch:char) { text.push(ch); text.push_str("!"); }
pub fn finish() -> String {
    let mut output = String::with_capacity(10);
    output.push_str("a");
    add(&mut output,'🦀');
    output
}
pub fn take_tail(s:&str) -> Option<char> {
    let mut output=String::from(s);
    output.pop()
}
pub fn hello() -> String {
    let mut s=String::new();
    s.push_str("x");
    s.clear();
    s.push('界');
    s
}
pub fn consume(data:&mut Vec<String>) -> usize {
    data.push("a".to_string());
    data.len()
}
pub fn temporary() -> usize {
    let a = consume(&mut Vec::new());
    let b = consume(&mut vec![String::from("b"), String::from("c")]);
    a + b
}
pub fn append(prefix:&str, text:&str)->String{
    let mut output = prefix.to_string() + text;
    output += "!";
    output
}
pub fn with_owned(prefix:String,suffix:String)->String{
    prefix + &suffix
}
pub fn vector_edits(v:&mut Vec<i32>,rhs:&mut Vec<i32>)->Vec<i32>{
    v.insert(1,7);
    v.swap(0,2);
    v.remove(1);
    v.swap_remove(1);
    v.resize(5,4);
    v.append(rhs);
    v.truncate(7);
    v.retain(|&n| n>0);
    v.sort();
    v.dedup();
    v.split_off(2)
}
pub fn sort_text(v:&mut Vec<String>){ v.sort_unstable();v.dedup(); }
pub fn string_edits(data:&str)->String{
    let mut v=String::new();
    v.extend(data.chars());
    v.insert(0,'🦀');
    v.insert_str(4,"美");
    v.remove(0);
    v.truncate(4);
    v.split_off(3)
}
pub fn replace(text:&str)->String{
    text.replace('a',"$&").replace("",":")
}
pub fn chat(s:&str)->String{
    s.to_ascii_lowercase()
}
pub fn into_owned(s:&str)->String{ s.into() }
pub fn append_derived(v:&[i32])->usize{
    let mut out=Vec::new();
    for &n in v { out.push(Some(n)); }
    out.len()
}
pub struct Point{pub x:i32,pub y:i32}
pub fn read(p:&Point)->i32 { p.x+p.y }
pub fn indirect() -> i32 {
    let point = Box::new(Point{x:2,y:3});
    point.x + read(&point) + point.as_ref().y
}
pub fn copied(x:&[i32])->Vec<i32>{Vec::from(x)}
pub fn traffic()->Vec<u8>{Vec::from([10,12])}
pub fn literal_ref()->Vec<i32>{copied(&[1,2,3])}
fn mark(log:&mut Vec<i32>)->i32{log.push(1);7}
fn size(log:&mut Vec<i32>,len:usize)->usize{log.push(2);len}
pub fn order(log:&mut Vec<i32>,len:usize)->Vec<i32>{
    vec![mark(log);size(log,len)]
}
pub fn optional_default()->Option<i32>{Option::default()}
pub fn namespaced()->Vec<i32>{std::vec::Vec::<i32>::new()}
`;
const caller=`import {numbers,bytes,accumulated,count,copy,pushed,empty,capacity,repeat,matrix,cloned,boxed,unbox,opt,none,some,fallible,problem,text,finish,take_tail,hello} from "./lib";
console.log(numbers().join(","),bytes().join(","),accumulated([1,2,3]).join(","),count([-1,0,1,2]),copy([1,2,3]),pushed(true).join(),empty().length,capacity(10).length);
console.log(repeat(3).join(","),cloned().join(","),unbox(boxed(7)),opt(3),none(),some(4),JSON.stringify(fallible(5)),JSON.stringify(problem(6)));
const m=matrix(3);m[0].push(4);console.log(m[0].join(","),m[1].join(","),m[2].join(","));
console.log(text("rust"),finish(),take_tail("🦀"),take_tail(""),hello());
import {temporary,append,with_owned} from "./lib";
console.log(temporary(),append("rust","acean"),with_owned("a","🦀"));
import {vector_edits,sort_text,string_edits,replace,chat,into_owned,append_derived} from "./lib";
const lhs=[2,6,8,1],rhs=[-3,5,10],other=["🦀","a","界","𐀀","a"];
console.log(vector_edits(lhs,rhs).join(","),lhs.join(","),rhs.length);
sort_text(other);
console.log(other.join(","),string_edits("abc"),replace("a🦀"),chat("AB/Ä"),into_owned("go"),append_derived([1,2]));
import {indirect,copied,traffic,literal_ref} from "./lib";
console.log(indirect(),copied([2,3]).join(","),traffic().join(","),literal_ref().join(","));
import {order,optional_default,namespaced} from "./lib";
const log:number[]=[];
console.log(order(log,0).length,log.join(","),order(log,2).join(","),log.join(","),optional_default(),namespaced().length);
`;

test("collection constructors, mutable text and vector operations share a checked native entry",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-construct-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,ts,out,file,target}=fixture(dir,source,arch);
      expect(ts).toContain("let v: Vec<i32> = Vec.new()");
      expect(ts).toContain("Vec.with_capacity");
      expect(ts).toContain("repeatRows");
      expect(ts).toContain("text: $String");
      expect(ts).not.toContain("Vec<_>");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,caller);
      const single=auditProbe(dir,target,config);
      expect(single.causes,single.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe([
          "1,2 42 2,3,4 2 3 true 0 0",
          '3,3,3 1,2,3 7 3 null 4 {"ok":true,"value":5} {"ok":false,"error":6}',
          "1,2,3,4 1,2,3 1,2,3",
          "rust a🦀! 🦀 null 界",
          "4 rustacean! a🦀",
          "5,6,8 1,4 0",
          "a,界,𐀀,🦀 a :$:&:🦀: ab/Ä go 2",
          "10 2,3 10,12 1,2,3",
          "0 1,2 7,7 1,2,1,2 null 0",""
        ].join("\n"));
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("an absent local takes its checked payload from a later write, argument or return",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-none-"));
  const rs=`pub fn last(input:&str)->Option<char>{
    let mut previous = None;
    for ch in input.chars() {
        previous = Some(ch);
    }
    previous
}
pub fn changed(input:bool)->bool{
    let mut current = None;
    if input { current = Some(23u16); }
    current.is_some()
}
pub fn required(code:Option<u32>)->bool{code.is_some()}
pub fn missing()->bool{let saved=None;required(saved)}
pub fn symbol()->char{let tag=Option::None;tag.unwrap_or('🗺')}
pub fn empty()->Option<bool>{let flag=None;flag}
pub fn sequential(n:u8)->Option<u8>{
    let mut current = None;
    if n > 0 { current=Some(n); }
    if n > 2 { current=None; }
    current
}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,rs,arch);
      expect(ts).toContain("current = None as Option<u16>");
      expect(ts).toContain("saved = None as Option<u32>");
      expect(ts).toContain("tag = None as Option<char>");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {last,changed,missing,symbol,empty,sequential} from "./src/lib";
console.log(last(""),last("字🦀"),changed(false),changed(true),missing(),symbol(),empty());
console.log(sequential(0),sequential(2),sequential(5));`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,main],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      const mod=auditProbe(dir,target,cfg);
      expect(mod.causes,mod.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(command,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("null 🦀 false true false 🗺 null\nnull 2 null\n");
      }
    }
    for(const code of [
      "fn bad(){let missing=None;}",
      "fn bad(){let maybe=None;maybe.is_none();}",
      "fn bad(){let mut a=None;a=Some(1u16);a=Some(2u32);}",
      "fn bad(){let a=None;a=Some(false);}",
      "fn bad(){let mut a=None;a=Some(Some(1u32));}",
      "fn bad(){let mut a=None;a=Some(a);}",
      "fn bad<T>(v:T){let mut a=None;a=Some(v);}",
      "fn bad(){let mut a=None;a=2u8;}",
      "fn bad()->Option<u32>{let a=Option::<u8>::None;a}",
    ])expect(()=>fixture(dir,code),code).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
},60000);
