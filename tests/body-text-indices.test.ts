import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {utf8,whileSome} from "../src/std-iter";
import {auditProbe,buildProbe} from "./native-audit";

const utils=readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/build_system/src/utils.rs"),"utf8");
const split=utils.slice(utils.indexOf("pub fn split_args("),utils.indexOf("pub fn remove_file<"));
async function fixture(dir:string,arch:string,code:string){
  const base=join(dir,"sample"),out=join(dir,"out",arch),file=join(base,"src/client.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(join(base,"src/lib.rs"),"pub mod utils; pub mod client;");
  await Bun.write(join(base,"src/utils.rs"),utils);
  await Bun.write(file,code);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux")),target=idx.target(file);
  const emit=()=>{
    const r=idx.resolver(file,target,()=>undefined,true);
    return bodyModule(rustTokens(code,true),r.recordIndex!(),r);
  };
  return {idx,target,file,out,emit};
}

test("UTF-8 byte ranges and character offsets retain the original byte position",()=>{
  const text=utf8("é🦀漢a"),it=text.char_indices();
  expect(it.next_back()).toEqual([9,"a"]);
  expect(it.next()).toEqual([0,"é"]);
  expect(it.next_back()).toEqual([6,"漢"]);
  expect(it.next()).toEqual([2,"🦀"]);
  expect(it.next_back()).toBeNull();
  expect(it.next()).toBeNull();
  for(const [a,b] of [[-1,0],[0,1],[1,2],[2,4],[9,6],[10,11],[1.5,6]]){
    expect(text.get(a,b)).toBeNull();
    expect(()=>text.slice(a,b)).toThrow(RangeError);
  }
  expect(text.get(2,2)).toBe("");
  expect(text.get(10)).toBe("");
  expect(text.slice(2,9)).toBe("🦀漢");
  expect(()=>text.split_at(3)).toThrow(RangeError);
  const values=[1,2,3];
  for(const next of whileSome(()=>values.shift()??null)){
    if(next===1)continue;
    break;
  }
  expect(values).toEqual([3]);
});

test("explicit integer types and unsized str places cannot be silently reinterpreted",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-str-slice-"));
  try{
    for(const source of [
      "fn f(s:&str)->&str{let i=0i32;&s[i..]}",
      "fn f(s:&str)->&str{let i:i32=0;&s[i..]}",
      "fn f(s:&str)->&str{let i=0;let old:i32=i;&s[i..]}",
      "fn f(s:&str)->&str{let i=0;let x=&s[i..];let bad:i32=i;x}",
      "fn f(s:&str)->&str{&s[1u16..]}",
      "fn f(s:&str)->&str{&s[0]}",
      "fn f(s:&str){let value=s[..];}",
      "fn f(s:&str)->Option<&str>{s.get(0)}",
      "fn f(s:&str)->usize{s.char_indices().len()}",
      "fn f(s:&str)->Vec<char>{s.char_indices().collect()}",
      "fn f(i:usize)->u8{let x=256;x}",
    ])expect((await fixture(dir,"arm64",source)).emit,source).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("the compiler's split_args projection uses Rust byte boundaries, quotation and lazy peek",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cli-split-"));
  const code=`pub fn split(s:&str)->Result<Vec<String>,String>{crate::utils::split_args(s)}
pub fn range(text:&str,a:usize,b:usize)->&str{ &text[a..b] }
pub fn through(text:&str,a:usize)->&str{ &text[..=a] }
pub fn get(text:&str,a:usize,b:usize)->Option<&str>{text.get(a..b)}
pub fn suffix(text:&str,a:usize)->&str{ &text[a..] }
pub fn all(text:&str)->&str{ &text[..] }
pub fn boundary(text:&str,a:usize)->bool{text.is_char_boundary(a)}
pub fn parts(text:&str,a:usize)->(&str,&str){text.split_at(a)}
pub fn offsets(text:&str)->Vec<(usize,char)>{text.char_indices().collect()}
pub fn tail(text:&str)->Vec<(usize,char)>{text.char_indices().rev().take(2).collect()}
pub fn skipped(text:&str)->usize{
    let mut it=text.char_indices().peekable();
    while let Some((n,c))=it.peek(){
        if *c=='a' {it.next();continue;}
        break;
    }
    it.next().unwrap().0
}
pub fn matching(text:&str)->usize{
    let mut it=text.char_indices();
    let mut total=0usize;
    while let Some((i,'x'))=it.next(){total+=i;}
    total
}
`;
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,target,file,out,emit}=await fixture(dir,arch,code);
      const ts=emit();
      expect(ts).toContain("whileSome(() => it.peek())");
      expect(ts).toContain("=== 'x'");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"main.ts"),provider=join(out,"src/utils.fn.split_args.ts");
      const child=readFileSync(provider,"utf8");
      expect(similarity(split,child)).toBeGreaterThanOrEqual(.6);
      expect(child).toContain("char_indices().peekable()");
      await Bun.write(entry,String.raw`
import {range,through,get,suffix,all,boundary,parts,offsets,tail,skipped,matching} from "./src/client";
const text="é🦀漢a";
console.log(range(text,2,6),through(text,5),get(text,1,5),suffix(text,6),all(text));
console.log(boundary(text,0),boundary(text,2),boundary(text,3),boundary(text,10),parts(text,6).join("|"));
for(const [i,c] of offsets(text))console.log(i,c);
for(const [i,c] of tail(text))console.log(i,c);
console.log(skipped("aa🦀z"),matching("xxabxx"));
import {split as split_args} from "./src/client";
for (const raw of ["", "  a   b   c ","é🦀   漢 'two words' \"a b\" c","one\\ two","a \"unterminated","\u0085z\ufeff"]) {
 const r=split_args(raw);
 if(r.ok)console.log("OK("+r.value.join("|")+")");else console.log(r.error);
}
`);
      for(const module of [provider,target]){
        const a=auditProbe(dir,module,config);
        expect(a.causes,a.log).toBe(0);
      }
      const build=buildProbe(dir,entry,config);
      expect(build.causes,build.log).toBe(0);
      for(const args of [[process.execPath,entry],[build.probe]]){
        const result=Bun.spawnSync(args,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe([
          "🦀 é🦀 null 漢a é🦀漢a","true true false true é🦀|漢a",
          "0 é","2 🦀","6 漢","9 a","9 a","6 漢","2 1","OK()","OK(a|b|c)",
          "OK(é🦀|漢|'two words'|\"a b\"|c)","OK(one\\ two)",
          "Didn't find `\"` at the end of `\"unterminated`","OK(z\ufeff)",""
        ].join("\n"));
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
