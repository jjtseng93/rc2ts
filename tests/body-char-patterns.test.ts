import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {to_digit,is_digit} from "../src/compat";
import {utf8} from "../src/std-iter";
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

test("char lists split on scalars in both directions, and find returns UTF-8 offsets",()=>{
  const chars=["🚧","é"],view=utf8("a🚧中éz");
  expect(view.find(chars)).toBe(1);
  expect(view.rfind(chars)).toBe(8);
  expect(view.rsplit_once(chars)).toEqual(["a🚧中","z"]);
  expect(view.split_once(chars)).toEqual(["a","中éz"]);
  const cursor=view.split(chars);
  expect(cursor.next_back()).toBe("z");
  expect(cursor.next()).toBe("a");
  expect(cursor.next_back()).toBe("中");
  expect(cursor.next()).toBeNull();
  expect(view.rsplit(chars).collect()).toEqual(["z","中","a"]);
  expect(utf8("🚧é🚧中é").trim_matches(chars)).toBe("中");
  expect(utf8("🚧é").strip_prefix(chars)).toBe("é");
  expect(utf8("é🚧").strip_suffix(chars)).toBe("é");
  expect(utf8("🚧").split(chars).collect()).toEqual(["",""]);
  expect(utf8("").split(chars).collect()).toEqual([""]);
  expect(utf8("").starts_with(chars)).toBeFalse();
  expect(utf8("").ends_with(chars)).toBeFalse();
  expect(view.split([]).collect()).toEqual(["a🚧中éz"]);
  expect(view.split("").collect()).toEqual(["","a","🚧","中","é","z",""]);
  expect(utf8("aaa").split("aa").collect()).toEqual(["","a"]);
  expect(utf8("aaaab").rsplit("aa").collect()).toEqual(["b","",""]);
});

test("digit conversion preserves zero and checks the radix before inspecting the scalar",()=>{
  for(const x of [0,1,37,-1,3.5]){
    const lazy=is_digit(x);
    expect(()=>lazy("a")).toThrow();
    expect(()=>to_digit("🚧",x)).toThrow();
  }
  expect(to_digit("0",2)).toBe(0);
  expect(to_digit("F",16)).toBe(15);
  expect(to_digit("f",15)).toBeNull();
  expect(to_digit("Z",36)).toBe(35);
  expect(to_digit("４",10)).toBeNull();
  expect(is_digit(16)("f")).toBeTrue();
});

test("only char arrays and valid numeric branch widths are accepted",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-chars-invalid-"));
  try{
    for(const source of [
      "fn bad(s:&str,patterns:&[u8])->bool{s.starts_with(patterns)}",
      "fn bad(s:&str,patterns:Vec<char>)->bool{s.starts_with(patterns)}",
      "fn bad(s:&str,patterns:&[&char])->bool{s.contains(patterns)}",
      "fn bad(s:&str)->bool{s.contains([1,2])}",
      "fn bad(c:char,n:usize)->Option<u32>{c.to_digit(n)}",
      "fn bad(c:char)->Option<u32>{let n=match c{'a'=>2i32,_=>return None};c.to_digit(n)}",
      "fn bad(c:char)->u8{let n=match c{'a'=>2,'b'=>256,_=>return 1};n}",
      "fn bad(c:char)->u8{let n=if c=='a'{2}else{256};n}",
      "fn bad(c:char)->u8{let n=if c=='a'{2i32}else{3};n}",
    ])expect(()=>fixture(dir,source)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});


test("nested upstream predicates and changed algorithms translate to runnable JIT and AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-char-pattern-"));
  try{
    const source=readFileSync(join(import.meta.dir,"../compiler/rustc_session/src/diagnostics.rs"),"utf8");
    const begin=source.indexOf("fn looks_like_width_suffix"),mid=source.indexOf("fn fix_base_capitalisation",begin);
    const end=source.indexOf("let dcx = psess.dcx();",mid);
    expect(begin>0&&mid>begin&&end>mid).toBeTrue();
    const nested=source.slice(begin,end);
    const changed=source.slice(mid,end).replace("fix_base_capitalisation","convert")
      .replace("'B' => 2","'D' => 10").replace("'O' => 8","'A' => 11")
      .replace("prefix == \"0\"","prefix == \"9\"").replace("'_'","':'");
    const fixtureSource=`
pub fn suffix(s:&str)->Option<String>{
    ${nested}
    if looks_like_width_suffix(&['i','u'],s){return None;}
    fix_base_capitalisation("0",s)
}
pub fn alter(s:&str)->Option<String>{
    ${changed}
    convert("9",s)
}
pub fn has(s:&str)->bool{s.contains(['λ','🚧'])}
pub fn end(s:&str)->bool{s.ends_with(&['λ','🚧'])}
pub fn none(s:&str)->bool{s.starts_with([])||s.ends_with(&[])}
pub fn first(s:&str)->Option<usize>{s.find(['🚧','中'])}
pub fn last(s:&str)->Option<usize>{s.rfind(['🚧','中'])}
pub fn trim(s:&str,c:&[char])->String{s.trim_matches(c).to_string()}
pub fn pieces(s:&str)->Vec<String>{s.split(['🚧','é']).map(|x|x.to_string()).collect()}
pub fn reverse(s:&str)->Vec<String>{s.rsplit(['🚧','é']).map(|x|x.to_string()).collect()}
pub fn before(s:&str)->Option<&str>{s.strip_suffix(['🚧','é'])}
pub fn after(s:&str)->Option<&str>{s.strip_prefix(['🚧','é'])}
pub fn upper(c:char)->char{c.to_ascii_uppercase()}
pub fn check(c:char,radix:u32)->bool{c.is_digit(radix)}
pub fn select(c:char)->u8{let n=if c=='a'{2}else{3};n}
pub fn calls(c:char,log:&mut Vec<i32>)->i32{
    let out=match c{'a'=>{log.push(8);1},'b'=>2,_=>return 3};
    out
}
`;
    const caller=`
import * as f from "./lib";
function check(valid:boolean){if(!valid)throw Error("wrong char pattern or integer inference");}
check(f.suffix("B01_1i32")==="0b01_1i32"&&f.suffix("B2")===null);
check(f.suffix("XFa")==="0xFa"&&f.suffix("O8")===null&&f.suffix("i123")===null);
check(f.alter("D1:9")==="0d1:9"&&f.alter("A0a")==="0a0a"&&f.alter("B1")===null);
check(!f.has("a")&&f.has("木🚧")&&f.end("λ")&&!f.none("🚧"));
check(f.first("λ中a🚧")===2&&f.last("λ中a🚧")===6&&!f.end("abc"));
check(f.trim("é🚧木é",["é","🚧"])==="木"&&f.trim("abc",[])==="abc");
check(f.pieces("éa🚧中").join("/") === "/a/中"&&f.reverse("éa🚧中").join("/")==="中/a/");
check(f.after("🚧木")==="木"&&f.before("🚧木")===null&&f.before("木🚧")==="木");
check(f.upper("ß")==="ß"&&f.upper("b")==="B"&&f.upper("🚧")==="🚧");
check(f.check("0",2)&&f.check("B",12)&&!f.check("C",12)&&f.select("x")===3);
const log:number[]=[];
check(f.calls("b",log)===2&&!log.length&&f.calls("x",log)===3&&!log.length);
check(f.calls("a",log)===1&&log[0]===8);
console.log("ok");
`;
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,fixtureSource,arch);
      expect(ts).toContain("function convert(");
      expect(ts).toContain("['D', 10]");
      expect(ts).toContain("['B', 2]");
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      await Bun.write(entry,caller);
      const checked=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,entry],{cwd:out});
      expect(checked.exitCode,checked.stdout.toString()+checked.stderr.toString()).toBe(0);
      const solo=auditProbe(dir,target,config);
      expect(solo.causes,solo.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const args of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(args,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("ok\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
