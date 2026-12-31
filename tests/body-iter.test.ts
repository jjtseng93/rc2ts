import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {Chars,Ok,Err} from "../src/compat";
import {Iter,utf8} from "../src/std-iter";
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

test("collect_result stops on Err and leaves the next value unread",()=>{
  const xs=Iter.results([Ok(1),Err(7),Ok(3)]);
  expect(xs.collect_result()).toEqual(Err(7));
  expect(xs.len()).toBe(1);
  expect(xs.next()).toEqual(Ok(3));
  expect(xs.collect_result()).toEqual(Ok([]));
  const ys=Iter.results([Ok(1),Err(7),Ok(3)]);
  const seen:number[]=[];
  const mapped=ys.map(v=>{seen.push(v.ok?v.value:-v.error);return v;});
  expect(mapped.collect_result()).toEqual(Err(7));
  expect(seen).toEqual([1,-7]);
  expect(mapped.next()).toEqual(Ok(3));
  expect(seen).toEqual([1,-7,3]);
  const one=Iter.option(false);
  expect(one.len()).toBe(1);
  expect(one.rev().next()).toBeFalse();
  expect(one.next_back()).toBeNull();
  expect(one.len()).toBe(0);
  expect(Iter.option<number>(null).collect()).toEqual([]);
});

test("nullable payloads, wrong residuals and incomplete iterator targets fail closed",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-result-invalid-"));
  try{
    for(const source of [
      "fn bad(x:Option<()>)->bool{x.is_some()}",
      "fn bad(x:Option<Option<i32>>)->bool{x.is_none()}",
      "fn bad(x:Option<Option<i32>>)->Option<i32>{let v=x?;v}",
      "fn bad(x:Result<(),i32>)->Option<()>{x.ok()}",
      "fn bad(x:Result<i32,()>)->Option<()>{x.err()}",
      "fn bad(x:Option<i32>)->Option<i32>{x.or_else(||Some(false))}",
      "fn bad(x:Option<i32>)->Option<i32>{x.filter(|n|*n)}",
      "fn bad(x:Option<i32>)->Result<i32,u8>{let n=x.ok_or(false)?;Ok(n)}",
      "fn bad(x:Result<i32,bool>)->Result<i32,u8>{let n=x?;Ok(n)}",
      "fn bad(x:Result<i32,bool>)->Result<i32,u8>{x?;Ok(7)}",
      "fn bad(x:Option<i32>)->Result<i32,u8>{x?;Ok(7)}",
      "fn bad(x:Option<i32>)->Option<i32>{let k = 1 + {x?; 2};Some(k)}",
      "fn bad(x:Result<i32,bool>)->Result<i32,u8>{x.map_err(|_|false)}",
      "fn bad(x:Result<i32,bool>)->Result<i32,bool>{x.and_then(|n|n+1)}",
      "fn bad(x:Vec<i32>)->Vec<bool>{let y:Vec<_>=x.into_iter().collect();y}",
      "fn bad(x:Vec<i32>)->Vec<i32>{let y:Vec<_>=x.into_iter().collect::<Vec<bool>>();y}",
      "fn bad(x:Vec<i32>)->Result<Vec<i32>,bool>{x.into_iter().collect()}",
      "fn bad(x:Vec<Result<i32,u8>>)->Result<Vec<i32>,bool>{x.into_iter().collect()}",
      "fn bad(x:Vec<Result<i32,u8>>)->Result<Vec<bool>,u8>{x.into_iter().collect::<Result<Vec<_>,_>>()}",
      "fn bad(x:Vec<Result<i32,u8>>){let x=x.into_iter().collect::<Result<_,_>>();}",
      "fn bad(x:Vec<Result<i32,u8>>){let x=x.into_iter().collect::<Result<Vec<bool>,_>>();}",
      "struct Result<T,E>(T,E);fn bad(x:Result<i32,bool>)->Result<i32,bool>{let v=x?;x}",
      "struct Vec<T>(T);fn bad(x:&[i32]){let y=x.iter().copied().collect::<Vec<_>>();}",
    ])expect(()=>fixture(dir,source),source).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const results=`pub fn checked_pair(input:Option<i32>, bad:i32) -> Result<i32,i32> {
    let value = input.ok_or(bad)?;
    Ok(value + 1)
}
pub fn maybe_add(input:Option<i32>) -> Option<i32> {
    let value=input?;
    Some(value+1)
}
pub fn mark(log:&mut Vec<i32>, n:i32) -> i32 {
    log.push(n);
    n
}
pub fn order(input:Option<i32>, log:&mut Vec<i32>) -> i32 {
    let x = input.ok_or(mark(log, 1)).unwrap_or_else(|n|mark(log,n+10));
    let y = input.ok_or_else(||mark(log,2)).unwrap_or(mark(log,3));
    x+y
}
pub fn accepted(input:Option<i32>) -> Option<i32> {
    input.filter(|&n| n > 0).or_else(||Some(42))
}
pub fn fallback(input:Option<i32>, alt:Option<i32>) -> Option<i32> {
    input.or(alt)
}
pub fn view(input:&Option<String>) -> Option<&str> {
    input.as_deref()
}
pub fn maybe_values(input:Option<i32>) -> Vec<i32> {
    input.into_iter().collect()
}
pub fn optional_first(input:&Option<i32>) -> i32 {
    input.iter().next().copied().unwrap_or_default()
}
pub fn convert(input:Result<i32,i32>) -> Result<i32,i32> {
    let value=input.map_err(|e| e+5)?;
    Ok(value*3)
}
pub fn check(input:Result<i32,i32>) -> bool {
    input.is_ok_and(|n|n>0) || input.is_err_and(|e|e<0)
}
pub fn chain(input:Result<i32,i32>) -> Result<i32,i32> {
    input.map(|n|n+1).and_then(|n|Ok(n+1))
}
pub fn retry(input:Result<i32,i32>) -> Result<i32,bool> {
    input.or_else(|e|Err(e==0))
}
pub fn gather(values:Vec<Result<i32,i32>>) -> Result<Vec<i32>,i32> {
    let output=values.into_iter().collect::<Result<Vec<_>,_>>()?;
    Ok(output)
}
pub fn direct(values:Vec<Result<i32,i32>>) -> Result<Vec<i32>,i32> {
    values.into_iter().collect()
}
pub fn generic(values:Vec<Result<i32,i32>>) -> Result<Vec<i32>,i32> {
    values.into_iter().collect::<Result<_,_>>()
}
pub fn audit(values:Vec<Result<i32,i32>>,log:&mut Vec<i32>) -> Result<Vec<i32>,i32> {
    values.into_iter().map(|value| { log.push(1); value }).collect()
}
pub fn units(input:Result<(),i32>) -> Result<(),bool> {
    input.map_err(|n| n==0)
}
pub fn partial(xs:Vec<Result<i32,u8>>) -> Result<Vec<i32>,u8>{
    let data:Vec<_>=xs.into_iter().collect()?;
    Ok(data)
}
pub fn annotated(xs:Vec<Result<i32,u8>>) -> Result<Vec<i32>,u8>{
    let data:Vec<i32>=xs.into_iter().collect::<Result<_,_>>()?;
    Ok(data)
}
pub fn nested(xs:Vec<Result<i32,u8>>) -> Result<Vec<i32>,u8>{
    let data:Result<Vec<_>,_>=xs.into_iter().collect();
    data
}
pub fn simple(xs:&[i32]) -> Vec<i32>{
    let data:Vec<_>=xs.iter().copied().collect();
    data
}
pub fn direct_error(v:Option<i32>) -> Result<i32,u8>{
    let data = v.ok_or(27)?;
    Ok(data)
}
pub fn map_error(v:Result<i32,bool>) -> Result<i32,u8>{
    let data = v.map_err(|_|12)?;
    Ok(data)
}
pub fn halt(v:Result<(),u8>,log:&mut Vec<i32>) -> Result<i32,u8>{
    log.push(1);
    v?;
    log.push(2);
    Ok(3)
}
pub fn halt_none(v:Option<i32>) -> Option<i32>{
    v?;
    Some(4)
}
pub fn propagate_unit(v:Result<(),u8>) -> Result<(),u8>{
    let _ = v?;
    Ok(())
}
pub fn remember(mut v:Option<i32>) -> Option<i32>{
    v.filter(|_| { v=Some(9); true })
}
pub fn zero_default(value:Result<i32,i32>) -> i32 {
    value.unwrap_or_default()
}
pub fn inferred_chain(value:Result<i32,bool>) -> Result<i32,bool>{
    let result=value.and_then(|n|Ok(n+1));
    result
}
`;
const resultsCaller=`import {checked_pair,maybe_add,order,accepted,fallback,view,maybe_values,optional_first,convert,check,chain,retry,gather,direct,generic,audit,units} from "./lib";
import {Ok,Err} from "@rc2ts/compat";
const log:number[]=[];
console.log(JSON.stringify([checked_pair(0,6),checked_pair(null,7),maybe_add(2),maybe_add(null)]));
console.log(order(10,log),log.join(","),order(null,log),log.join(","));
console.log(accepted(3),accepted(-1),accepted(null),fallback(null,2),fallback(0,3),view("a"),view(null),maybe_values(0).length,maybe_values(null).length,optional_first(null),optional_first(3));
console.log(JSON.stringify([convert(Ok(3)),convert(Err(1)),chain(Ok(3)),chain(Err(1)),retry(Err(0)),retry(Ok(3))]));
console.log(check(Ok(4)),check(Err(-1)),check(Ok(0)),check(Err(1)));
console.log(JSON.stringify([gather([Ok(1),Ok(2)]),direct([]),generic([Err(2),Err(3)]),audit([Ok(1),Err(1),Err(2)],log)]),log.join(","));
console.log(units(Ok(undefined)).ok,units(Err(0)).ok);
import {partial,annotated,nested,simple,direct_error,map_error,propagate_unit} from "./lib";
console.log(JSON.stringify([partial([Ok(7)]),annotated([Err(2)]),nested([Ok(9)]),simple([1,2]),direct_error(null),map_error(Err(false))]));
console.log(propagate_unit(Ok(undefined)).ok,propagate_unit(Err(2)).ok);
import {halt,halt_none} from "./lib";
const path:number[]=[];
console.log(JSON.stringify([halt(Err(33),path),halt(Ok(undefined),path),halt_none(null),halt_none(1)]),path.join(","));
import {remember,zero_default,inferred_chain} from "./lib";
console.log(remember(3),remember(null),zero_default(Err(1)),zero_default(Ok(2)),JSON.stringify(inferred_chain(Err(true))));
`;

test("typed collections, residual inference and eager and lazy fallbacks work in JIT and native",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-result-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,ts,out,file,target}=fixture(dir,results,arch);
      expect(ts).toContain(".collect_result()");
      expect(ts).toContain("let data: Vec<i32>");
      expect(ts).toContain("let data: Result<Vec<i32>, u8>");
      expect(ts).not.toContain("Vec<_>");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,resultsCaller);
      const single=auditProbe(dir,target,config);
      expect(single.causes,single.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe([
          '[{"ok":true,"value":1},{"ok":false,"error":7},3,null]',
          "20 1,3 14 1,3,1,11,2,3",
          "3 42 42 2 0 a null 1 0 0 3",
          '[{"ok":true,"value":9},{"ok":false,"error":6},{"ok":true,"value":5},{"ok":false,"error":1},{"ok":false,"error":true},{"ok":true,"value":3}]',
          "true true false false",
          '[{"ok":true,"value":[1,2]},{"ok":true,"value":[]},{"ok":false,"error":2},{"ok":false,"error":1}] 1,3,1,11,2,3,1,1',
          "true false",
          '[{"ok":true,"value":[7]},{"ok":false,"error":2},{"ok":true,"value":[9]},[1,2],{"ok":false,"error":27},{"ok":false,"error":12}]',
          "true false",
          '[{"ok":false,"error":33},{"ok":true,"value":3},null,4] 1,1,2',
          '3 null 0 2 {"ok":false,"error":true}',""
        ].join("\n"));
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("nested ? keeps Rust operand order, short-circuiting and the correct return target",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-try-operands-"));
  const program=`
fn combine(a:i32,b:i32,c:i32)->i32{a*100+b*10+c}
fn record(xs:&mut Vec<i32>,x:i32)->i32{xs.push(x);x}
fn take(xs:&mut Vec<i32>,x:i32)->Option<i32>{
    xs.push(x);
    if x<0 {None} else {Some(x)}
}
pub fn ordered(xs:&mut Vec<i32>,b:i32)->Option<i32>{
    Some(combine(record(xs,1),take(xs,b)?,record(xs,3)))
}
pub fn arithmetic(xs:&mut Vec<i32>,b:i32)->Option<i32>{
    Some(take(xs,4)?+take(xs,b)?*take(xs,8)?)
}
pub fn first(a:bool,b:Option<bool>)->Option<bool>{Some(a&&b?)}
pub fn second(a:bool,b:Option<bool>)->Option<bool>{Some(a||b?)}
pub fn parts(value:Result<Vec<i32>,u8>)->Result<usize,u8>{
    Ok(value?.len())
}
pub fn lookup(input:Result<i32,u8>)->Result<i32,u8>{
    match input? {0=>Ok(7),n=>Ok(n+3)}
}
`;
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,ts,out,file,target}=fixture(dir,program,arch);
      expect(ts.indexOf("record(xs, 1)")).toBeLessThan(ts.indexOf("take(xs, b)"));
      expect(ts.indexOf("record(xs, 3)")).toBeGreaterThan(ts.indexOf("take(xs, b)"));
      expect(ts).toContain(": i32 = $0.value;");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`import {ordered,arithmetic,first,second,parts,lookup} from "./lib";
import {Ok,Err} from "@rc2ts/compat";
let xs:number[]=[];
console.log(ordered(xs,2),ordered(xs,-1),arithmetic(xs,2),arithmetic(xs,-3),xs.join(","));
console.log(first(false,null),first(true,null),second(true,null),second(false,null));
console.log(JSON.stringify([parts(Ok([5,6])),parts(Err(9)),lookup(Ok(0)),lookup(Ok(7)),lookup(Err(3))]));`);
      const single=auditProbe(dir,target,config);
      expect(single.causes,single.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe([
          "123 null 20 null 1,2,3,1,-1,4,2,8,4,-3","false null true null",
          '[{"ok":true,"value":2},{"ok":false,"error":9},{"ok":true,"value":7},{"ok":true,"value":10},{"ok":false,"error":3}]',
          "",
        ].join("\n"));
      }
    }
    for(const bad of [
      "fn bad(a:Option<i32>)->Result<i32,u8>{Ok(1+a?)}",
      "fn bad(a:Result<i32,u8>)->Option<i32>{Some(a?+1)}",
      "fn bad(a:Result<i32,u8>)->Result<i32,bool>{Ok(a?)}",
      "fn bad(a:Option<i32>)->Option<bool>{Some(true && a?)}",
    ])expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("forward and reverse searches share slices without running callbacks ahead of a pull",async()=>{
  const xs=new Iter([1,2,3,4]),log:number[]=[];
  const reverse=xs.rev(),events=reverse.filter_map(n=>{
    log.push(n);
    return n%2===1?false:null;
  });
  expect(log).toEqual([]);
  expect(events.next()).toBeFalse();
  expect(log).toEqual([4,3]);
  expect(xs.next()).toBe(1);
  expect(reverse.find_map(n=>n===2?0:null)).toBe(0);
  expect(events.next()).toBeNull();
  expect(log).toEqual([4,3]);
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iter-directions-"));
  const program=`
pub fn last_removed(values:&[String])->Option<usize>{
    values.iter().rev().find_map(|f| f.starts_with('-').then_some(f.len()))
}
pub fn additions(values:&[String])->Vec<String>{
    let mut out=Vec::new();
    for item in values.iter().filter_map(|f| f.strip_prefix('+')) {
        out.push(item.to_string());
    }
    out
}
pub fn newest(values:&[String])->Option<&str>{
    values.iter().rev().filter_map(|f| f.strip_prefix('+')).next()
}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,program,arch);
      expect(ts).toContain(".rev().find_map(");
      expect(ts).toContain(".rev().filter_map(");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {last_removed,additions,newest} from "./src/lib";
const values=["-a","+🦀","-界","+z"];
console.log(last_removed(values),additions(values).join("/"),newest(values));
console.log(last_removed([]),additions([]).length,newest([]));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("4 🦀/z z\nnull 0 null\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
