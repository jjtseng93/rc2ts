import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {Chars,Iter,utf8} from "../src/compat";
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

test("the next pull starts where a short-circuiting consumer stopped",()=>{
  const calls:number[]=[];
  const xs=new Iter([0,1,2,3,4,5]).map(n=>{calls.push(n);return n;});
  expect(xs.skip(2).take(0).collect()).toEqual([]);
  expect(calls).toEqual([]);
  expect(xs.any(n=>n===1)).toBeTrue();
  expect(calls).toEqual([0,1]);
  expect(xs.take_while(n=>n<3).collect()).toEqual([2]);
  expect(calls).toEqual([0,1,2,3]);
  expect(xs.next()).toBe(4);
  expect(xs.all(n=>n<5)).toBeFalse();
  expect(xs.next()).toBeNull();
  expect(xs.any(()=>true)).toBeFalse();
  expect(xs.all(()=>false)).toBeTrue();
  const ys=new Iter([2,3,5,7,11,13]);
  expect(ys.next_back()).toBe(13);
  expect(ys.rev().next()).toBe(11);
  expect(ys.nth(1)).toBe(3);
  expect(ys.len()).toBe(2);
  expect(ys.collect()).toEqual([5,7]);
  expect(ys.len()).toBe(0);
});

test("chain, zip, filter_map and flat_map consume only their requested inputs",()=>{
  const tail=new Iter([4,5]);
  const result=new Iter([1,2,3]).chain(tail).take(2).collect();
  expect(result).toEqual([1,2]);
  expect(tail.next()).toBe(4);
  const right=new Iter([3,4,5]);
  expect(new Iter([2]).zip(right).collect()).toEqual([[2,3]]);
  expect(right.next()).toBe(4);
  const log:number[]=[];
  const staged=new Iter([0,1,2,3,4]).filter_map(n=>n%2===0?n:null)
    .flat_map(n=>{log.push(n);return n===0?[]:[n,n+1];});
  expect(staged.next()).toBe(2);
  expect(log).toEqual([0,2]);
  expect(staged.find(n=>n>2)).toBe(3);
  expect(log).toEqual([0,2]);
  expect(staged.find_map(n=>n===4?false:null)).toBeFalse();
  expect(log).toEqual([0,2,4]);
  expect(staged.last()).toBe(5);
  expect(new Iter([false,true]).position(v=>!v)).toBe(0);
  expect(new Iter([1,2,3]).fold(0,(a,b)=>a+b)).toBe(6);
  const values:number[]=[];
  Iter.extend(values,new Iter([1,2]));
  new Iter([3,4]).for_each(n=>values.push(n));
  expect(values).toEqual([1,2,3,4]);
});

test("UTF-8 bytes retain the unread part of a scalar across consumers",()=>{
  const text="\0\x7f\u0080\u07ff\u0800\ud7ff\ue000\uffff𐀀🦀\u{10ffff}";
  const bytes=[...Buffer.from(text)];
  for(let i=0;i<=bytes.length;i++){
    const chars=new Chars(text),it=Iter.bytes(chars);
    expect(it.take(i).collect()).toEqual(bytes.slice(0,i));
    expect(it.len()).toBe(bytes.length-i);
    expect(it.collect()).toEqual(bytes.slice(i));
    expect(it.next()).toBeNull();
  }
  const chars=new Chars("🦀abc"),it=Iter.bytes(chars);
  expect(it.next()).toBe(240);
  expect(chars.as_str()).toBe("abc");
  expect(it.take(3).collect()).toEqual([159,166,128]);
  expect(chars.as_str()).toBe("abc");
});

test("collection methods refuse invalid borrows, loose callback types and unsupported adapters",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iter-negative-"));
  try{
    for(const source of [
      "fn bad(v:Vec<i32>){v.push(0);}",
      "fn bad(v:&mut Vec<i32>){v.push(false);}",
      "fn bad(v:&mut Vec<i32>){v.extend(v);}",
      "fn bad(v:&mut [i32]){v.iter_mut();}",
      "fn bad(v:&[i32])->Vec<i32>{v.iter().collect()}",
      "fn bad(v:Vec<i32>)->Vec<bool>{v.into_iter().map(|n|n).collect::<Vec<bool>>()}",
      "fn bad(v:&[i32])->bool{v.iter().any(|n:bool|n)}",
      "fn bad(v:&[i32])->bool{v.iter().all(|n|1)}",
      "fn bad(v:&[i32])->usize{v.iter().filter(|_|true).len()}",
      "fn bad(v:&[i32])->Option<&i32>{let it=v.iter();it.next()}",
      "fn bad(v:&[i32])->Option<i32>{v.first::<bool>().copied()}",
      "fn bad(v:Option<i32>)->Option<Option<i32>>{v.map(|n|Some(n))}",
      "fn bad(v:Option<i32>)->Option<i32>{v.and_then(|n|n)}",
      "fn bad(s:&str)->usize{s.chars().len()}",
      "fn bad(s:&str)->usize{s.split('/').len()}",
      'fn bad(s:&str)->Option<&str>{s.split("aba").next_back()}',
      "fn bad(s:&str)->Option<&char>{s.chars().peek()}",
      "fn bad(s:&str)->usize{s.lines().len()}",
      "fn bad(v:&[i32],b:bool)->usize{let it=if b{v.iter()}else{v.iter().filter(|_|true)};it.len()}",
      'fn bad(s:&str)->&str{s.trim_matches("ab")}',
      "struct Vec<T>(T);fn bad(v:Vec<i32>)->bool{v.contains(&1)}",
    ])expect(()=>fixture(dir,source),source).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("split cursors preserve scalar boundaries, empty fields, byte offsets and CRLF",()=>{
  expect(utf8("a🦀界").split("").collect()).toEqual(["","a","🦀","界",""]);
  expect(utf8("a🦀界").rsplit("").collect()).toEqual(["","界","🦀","a",""]);
  expect(utf8("").split("").collect()).toEqual(["",""]);
  expect(utf8("").split("/").collect()).toEqual([""]);
  expect(utf8("ababa").split("aba").collect()).toEqual(["","ba"]);
  expect(utf8("ababa").rsplit("aba").collect()).toEqual(["","ab"]);
  expect(utf8("🦀a🦀🦀").split("🦀").rev().collect()).toEqual(["","","a",""]);
  const pieces=utf8("a/b//c/").split("/");
  expect(pieces.next_back()).toBe("");
  expect(pieces.next()).toBe("a");
  expect(pieces.next_back()).toBe("c");
  expect(pieces.collect()).toEqual(["b",""]);
  expect(utf8("🦀:界:").find(":")).toBe(4);
  expect(utf8("🦀:界:").rfind(":")).toBe(8);
  expect(utf8("abc").find("d")).toBeNull();
  expect(utf8("æ").split_once("")).toEqual(["","æ"]);
  expect(utf8("æ").rsplit_once("")).toEqual(["æ",""]);
  expect(utf8("abc").strip_suffix("")).toBe("abc");
  expect(utf8("abc").strip_suffix("d")).toBeNull();
  expect(utf8("🦀🦀a🦀").trim_matches("🦀")).toBe("a");
  expect(utf8("\n\r\nend\r").lines().collect()).toEqual(["","","end\r"]);
  expect(utf8("a\r\n").lines().collect()).toEqual(["a"]);
  expect(utf8("").lines().collect()).toEqual([]);
});

test("peek, windows, chunks and slice splitting consume only the requested range",()=>{
  let calls=0;
  const it=new Iter([false,true]).map(v=>{calls++;return v;}).peekable();
  expect(it.peek()).toBeFalse();
  expect(it.peek()).toBeFalse();
  expect(it.next()).toBeFalse();
  expect(calls).toBe(1);
  expect(it.next()).toBeTrue();
  expect(it.peek()).toBeNull();
  expect(it.next()).toBeNull();
  expect(calls).toBe(2);
  const slices=Iter.windows([1,2,3],2);
  expect(slices.len()).toBe(2);
  expect(slices.next()).toEqual([1,2]);
  expect(slices.len()).toBe(1);
  expect(slices.collect()).toEqual([[2,3]]);
  expect(Iter.chunks([1,2,3],2).collect()).toEqual([[1,2],[3]]);
  expect(Iter.windows([1,2],3).collect()).toEqual([]);
  expect(()=>Iter.windows([1],0)).toThrow(RangeError);
  expect(()=>Iter.chunks([1],0)).toThrow(RangeError);
  const seen:number[]=[];
  const segments=Iter.split([1,0,0,3,0],n=>{seen.push(n);return n===0;});
  expect(segments.next()).toEqual([1]);
  expect(seen).toEqual([1,0]);
  expect(segments.collect()).toEqual([[],[3],[]]);
  expect(seen).toEqual([1,0,0,3,0]);
});

const source=`pub fn pick_last(left:&[i32],right:&[i32],choose:bool)->i32 {
    let mut iter=if choose {left.iter()} else {right.iter()};
    iter.next_back().copied().unwrap_or_default()
}
pub fn edit(values:&mut Vec<i32>, extra:&[i32], needle:i32) -> i32 {
    values.push(needle);
    values.extend_from_slice(extra);
    values.pop().unwrap_or(0)
}
pub fn find(values:&[i32], key:usize) -> i32 {
    values.get(key).copied().unwrap_or_default()
}
pub fn check(values:&[i32], key:i32) -> bool {
    !values.is_empty() && values.contains(&key)
}
pub fn clone(values:&[i32]) -> Vec<i32> {
    let mut items = values.to_vec();
    items.reverse();
    items
}
pub fn profile(value:Option<i32>, fallback:i32) -> i32 {
    value.map(|n| n + 1).unwrap_or_else(|| fallback)
}
pub fn maybe(value:Option<i32>) -> bool {
    value.is_some_and(|n| n > 0)
}
pub fn map_value(value:Option<i32>, fallback:i32) -> i32 {
    value.map_or(fallback, |n| n - 1)
}
pub fn choose(value:Option<i32>) -> Option<i32> {
    value.and_then(|n| (n > 0).then_some(n))
}
pub fn on_branch(take:bool, log:&mut Vec<i32>) -> Option<i32> {
    take.then(|| { log.push(7); 4 })
}
pub fn flag(value:Result<i32,bool>) -> Option<bool> { value.err() }
pub fn unicode(input:&str, suffix:&str) -> bool {
    input.trim().ends_with(suffix) && input.contains('🦀')
}
pub fn size(input:&str) -> usize { input.as_bytes().len() }
pub fn key(input:&str, prefix:&str) -> bool { input.strip_prefix(prefix).is_some() }
pub fn words(v:&[String]) -> String { v.join("/") }
pub fn transformed(xs:&[i32], log:&mut Vec<i32>) -> Vec<i32> {
    let mut it = xs.iter().filter(|&&n| n > 0).map(|&n| -> i32 { log.push(n); n * 2 });
    let mut result = it.by_ref().take(2).collect::<Vec<_>>();
    let tail = it.next().unwrap_or(-1);
    result.push(tail);
    result
}
pub fn paired(items:&[i32], labels:&[i32]) -> i32 {
    let mut sum = 0;
    for (i, (x,y)) in items.iter().zip(labels).enumerate() {
        sum += *x + *y + i as i32;
    }
    sum
}
pub fn text(input:&str) -> String {
    input.chars().skip(1).take(2).collect()
}
pub fn bytes(input:&str) -> Vec<u8> {
    input.bytes().collect::<Vec<_>>()
}
pub fn reverse(xs:&[i32]) -> Vec<i32> {
    xs.iter().copied().rev().collect()
}
pub fn filtered(xs:Vec<i32>) -> Vec<i32> {
    xs.into_iter().filter_map(|x| (x > 0).then_some(x)).collect()
}
pub fn pair_sum(xs:&[i32]) -> i32 {
    xs.iter().copied().fold(0, |a,b| a + b)
}
pub fn repo(url:&str) -> String {
    let name = url.split('/').next_back().unwrap();
    match name.strip_suffix(".git") {
        Some(n) => n.to_string(),
        None => name.to_string(),
    }
}
pub fn numeric(input:&str) -> bool {
    input.chars().all(|c:char| c.is_ascii_digit())
}
pub fn position(text:&str) -> Option<usize> { text.rfind(':') }
pub fn separator(text:&str) -> Option<(&str,&str)> { text.split_once("界") }
pub fn strip(text:&str) -> &str { text.trim_matches('🦀') }
pub fn lines(text:&str) -> Vec<&str> { text.lines().collect() }
pub fn lookahead(s:&str) -> Option<char> {
    let mut it=s.chars().peekable();
    let _=it.peek();
    it.next()
}
pub fn spaces(values:&[u8]) -> usize {
    values.split(|&byte| byte.is_ascii_whitespace()).count()
}
pub fn windows(values:&[i32]) -> usize { values.windows(3).len() }
pub fn chunks(values:&[i32]) -> usize { values.chunks(3).len() }
pub fn match_start(input:char) -> bool { input.is_ascii_alphabetic() || input.is_ascii_digit() }
`;
const caller=String.raw`import {edit,find,check,clone,profile,maybe,map_value,choose,on_branch,flag,unicode,size,key,words} from "./lib";
const values=[1,2,3];
import {pick_last} from "./lib";
if(pick_last(values,[],true)!==3||pick_last(values,[],false)!==0)throw Error("iterator branch");
console.log(edit(values,[5,6],4),find(values,4),find(values,9),check(values,5),check([],1),clone(values).join(","),values.join(","));
console.log(profile(null,7),profile(0,7),maybe(1),maybe(null),map_value(0,99),map_value(null,99),choose(2),choose(0));
const log:number[]=[];
console.log(on_branch(false,log),log.length,on_branch(true,log),log.length,log[0]);
console.log(flag({ok:true,value:3}),flag({ok:false,error:false}));
console.log(unicode("\u0085🦀界\u0085","界"),unicode("🦀界\ufeff","界"),size("a🦀界"),key("🦀","🦀"),key("🦀","q"),words(["a","界"]));
import {transformed,paired,text,bytes,reverse,filtered,pair_sum} from "./lib";
const audit:number[]=[];
console.log(transformed([-1,3,0,2,5,6],audit).join(","),audit.join(","));
console.log(transformed([0],audit).join(","),audit.join(","));
console.log(paired([1,3,7],[5,7]),text("a🦀界b"),bytes("🦀").join(","));
console.log(reverse([2,4,6]).join(","),filtered([1,0,-2,5]).join(","),pair_sum([1,4,8]));
import {repo,numeric,position,separator,strip,lines,lookahead,spaces,windows,chunks,match_start} from "./lib";
console.log(repo("repo/碼.git"),repo("project/alpha"),repo("root/")==="",numeric("101"),numeric("１２"),numeric(""));
console.log(position("🦀:界:"),position("界"),separator("a界b界c")?.join("-"),strip("🦀🦀a🦀"),lines("a\r\n\nb\r").join("|"));
console.log(lookahead("🦀abc"),lookahead(""),spaces([10,11,12,13,32]),windows([1,2]),windows([1,2,3,4]),chunks([1,2,3,4]));
console.log(match_start("X"),match_start("4"),match_start("_"),match_start("漢"));
`;

test("whole collection bodies preserve values, effects and UTF-8 in JIT and native AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iter-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,ts,out,file,target}=fixture(dir,source,arch);
      expect(ts).toContain(".filter(");
      expect(ts).toContain(".map(");
      expect(ts).toContain(".take(2).collect()");
      expect(ts).toContain(".zip(new Iter(labels)).enumerate()");
      expect(ts).toContain("Iter.bytes(str(input).chars())");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,caller);
      const single=auditProbe(dir,target,config);
      expect(single.causes,single.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const args of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(args,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe([
          "6 5 0 true false 5,4,3,2,1 1,2,3,4,5","7 1 true false -1 99 2 null",
          "null 0 4 1 7","null false","true false 8 true false a/界",
          "6,4,10 3,2,5","-1 3,2,5","17 🦀界 240,159,166,128","6,4,2 1,5 13",
          "碼 alpha true true false true","8 null a-b界c a a||b\r","🦀 null 5 0 2 2","true true false false",""
        ].join("\n"));
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
