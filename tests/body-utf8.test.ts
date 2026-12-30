import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {Utf8,from_utf8} from "../src/std-utf8-values";
import {auditProbe,buildProbe} from "./native-audit";

function fixture(dir:string,source:string,arch="arm64",os="linux"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  const file=join(src,"lib.rs");
  writeFileSync(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,os)),target=idx.target(file);
  const resolver=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),resolver.recordIndex!(),resolver);
  return {idx,out,file,target,ts};
}
test("owned and borrowed UTF-8 decoding report Rust byte boundaries and preserve original bytes",()=>{
  const prefix=Utf8.into_bytes("🦀測");
  for(const [bad,len,loss] of [
    [[0xff],1,"�"],[[0x80],1,"�"],[[0xc2],null,"�"],[[0xc2,65],1,"�A"],
    [[0xe0,0x80,0x80],1,"���"],[[0xed,0xa0,0x80],1,"���"],[[0xe1,0x80],null,"�"],
    [[0xe1,0x80,65],2,"�A"],[[0xf0,0x90,0x80,65],3,"�A"],[[0xf4,0x90],1,"��"],
    [[0xf0,0x90,0x80],null,"�"],
  ] as const){
    const bytes=[...prefix,...bad],borrowed=from_utf8(bytes),owned=Utf8.from_utf8(bytes);
    const error=borrowed.unwrap_err(),fault=owned.unwrap_err();
    expect(error.valid_up_to()).toBe(7);
    expect(error.error_len()).toBe(len);
    expect(fault.as_bytes()).toBe(bytes);
    expect(fault.utf8_error().valid_up_to()).toBe(7);
    expect(fault.utf8_error().error_len()).toBe(len);
    expect(fault.to_string()).toBe(error.to_string());
    expect(fault.into_bytes()).toBe(bytes);
    expect(()=>owned.expect("encoding")).toThrow("encoding");
    expect(()=>borrowed.unwrap()).toThrow("from index 7");
    expect(Utf8.from_utf8_lossy(bytes).tag).toBe("Owned");
    expect(Utf8.from_utf8_lossy(bytes).as_ref()).toBe("🦀測"+loss);
    expect(Utf8.from_utf8_lossy_owned(bytes)).toBe("🦀測"+loss);
  }
  for(const text of ["","\ufeff","\0\ufeff\0","�","🦀界","\u{10ffff}"]){
    const bytes=Utf8.into_bytes(text),lossy=Utf8.from_utf8_lossy(bytes);
    expect(lossy.tag).toBe("Borrowed");
    expect(lossy.into_owned()).toBe(text);
    expect(from_utf8(bytes).unwrap()).toBe(text);
    expect(Utf8.from_utf8(bytes).unwrap()).toBe(text);
    expect(()=>Utf8.from_utf8(bytes).unwrap_err()).toThrow();
  }
});

test("UTF-8 calls validate source identity, byte ownership, literals and error contracts",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-utf8-types-"));
  try{
    for(const code of [
      "fn bad(s:Vec<u16>)->String{String::from_utf8(s).unwrap()}",
      "fn bad(s:&Vec<u8>)->String{String::from_utf8(s).unwrap()}",
      "fn bad(s:Vec<u8>)->String{String::from_utf8_lossy(s).into_owned()}",
      "fn bad(s:&[u8])->String{String::from_utf8_lossy_owned(s)}",
      "fn bad(s:&str)->&str{str::from_utf8(s).unwrap()}",
      "fn bad(s:&[u8])->&str{std::str::from_utf8(s,s).unwrap()}",
      "fn bad(s:&[u8])->&str{str::from_utf8(s).expect(false)}",
      "fn bad(s:&String)->Vec<u8>{s.into_bytes()}",
      "fn bad(e:&std::string::FromUtf8Error)->Vec<u8>{e.into_bytes()}",
      "fn bad(e:&std::str::Utf8Error)->usize{e.error_len()}",
      "fn bad(e:&std::str::Utf8Error)->&[u8]{e.as_bytes()}",
      "fn bad(s:&[u8])->Result<&str,std::string::FromUtf8Error>{str::from_utf8(s)}",
      "fn bad(s:Vec<u8>)->Result<String,std::str::Utf8Error>{String::from_utf8(s)}",
      "fn bad()->[u8;2]{b\"ok\"}",
      "fn bad()->u8{b'界'}",
      "fn bad()->u8{b'\\u{41}'}",
      "fn bad()->&'static [u8]{br\"龍\"}",
      "struct String(bool); fn bad(s:Vec<u8>)->String{String::from_utf8(s).unwrap()}",
    ])expect(()=>fixture(dir,code),code).toThrow();
    const aliases=fixture(dir,String.raw`
use std::string::String as Text;
use std::str as utf;
fn checked(s:&[u8])->&str{utf::from_utf8(s).unwrap()}
fn owned(s:Vec<u8>)->Text{Text::from_utf8(s).unwrap()}
fn raw()->&'static [u8]{br#"\x80"#}
fn literal()->&'static str{core::str::from_utf8(&[97,98,99]).unwrap()}
`).ts;
    expect(aliases).toContain("Utf8.from_utf8(s).unwrap()");
    expect(aliases).toContain("from_utf8(s).unwrap()");
    expect(aliases).toContain("[92, 120, 56, 48]");
    expect(aliases).toContain("from_utf8([97, 98, 99]).unwrap()");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const source=String.raw`
use std::process::Command;
use std::env;
use std::str::Utf8Error;
use std::string::FromUtf8Error;
use std::borrow::Cow;
use std::str::from_utf8 as read_str;

pub fn decode(bytes:&[u8])->Result<&str,Utf8Error> { read_str(bytes) }
pub fn checked(bytes:Vec<u8>)->Result<String,FromUtf8Error>{ String::from_utf8(bytes) }
pub fn own(bytes:Vec<u8>)->String { String::from_utf8(bytes).unwrap() }
pub fn borrowed(bytes:&[u8])->&str { std::str::from_utf8(bytes).expect("failed") }
pub fn recover(bytes:Vec<u8>)->Vec<u8> { String::from_utf8(bytes).unwrap_err().into_bytes() }
pub fn view(error:&FromUtf8Error)->&[u8] { error.as_bytes() }
pub fn valid_up_to(error:&FromUtf8Error)->usize { error.utf8_error().valid_up_to() }
pub fn length(bytes:&[u8])->Option<usize> { str::from_utf8(bytes).unwrap_err().error_len() }
pub fn error_text(bytes:&[u8])->String { std::str::from_utf8(bytes).unwrap_err().to_string() }
pub fn loss(bytes:&[u8])->Cow<'_,str>{String::from_utf8_lossy(bytes)}
pub fn loss_string(bytes:Vec<u8>)->String { String::from_utf8_lossy(&bytes).into_owned() }
pub fn raw(bytes:Vec<u8>) -> String { String::from_utf8_lossy_owned(bytes) }
pub fn into(s:String) -> Vec<u8> { s.into_bytes() }
pub fn literal() -> &'static str { std::str::from_utf8(b"ab\x00\xE7\x95\x8C").unwrap() }
pub fn high() -> u8 { b'\xff' }
pub fn via(bytes:&[u8])->&str { decode(bytes).unwrap() }

pub fn read_tool_output() -> String {
    let executable = env::var("RC2TS_EXECUTABLE").expect("missing executable");
    let output = Command::new(executable)
        .args(["-e", "process.stdout.write('compile 🦀')"])
        .output()
        .expect("failed to launch");
    String::from_utf8(output.stdout).expect("invalid UTF-8")
}
`;
const runner=String.raw`
import {decode,checked,own,borrowed,recover,view,valid_up_to,length,error_text,loss,loss_string,raw,into,literal,high,via} from "./lib";
const good=[239,187,191,240,159,166,128],short=[65,240,159,166],bad=[66,237,160,128];
console.log(decode(good).ok,checked(bad).ok,own(good),borrowed(good),recover(short)===short);
const check=checked(short);
if(!check.ok)console.log(view(check.error)===short,valid_up_to(check.error));
console.log(length(bad),length(short),error_text(bad));
console.log(loss(good).tag,loss(short).tag,loss_string(short),raw(bad),into("🦀").length,JSON.stringify(literal()),high(),via(good));
import {read_tool_output} from "./lib";
console.log(read_tool_output());
`;
test("typed UTF-8 results preserve errors, BOM, NUL and child output across both backends",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-utf8-native-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,source,arch);
      expect(ts).toContain("from_utf8 as read_str");
      expect(ts).toContain("Utf8.from_utf8(output.stdout)");
      expect(ts).toContain("return 255;");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"src/main.ts");
      await Bun.write(entry,runner);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      const env={...process.env,RC2TS_EXECUTABLE:process.execPath};
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out,env});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("true false \ufeff🦀 \ufeff🦀 true\ntrue 1\n"+
          "1 null invalid utf-8 sequence of 1 bytes from index 1\n"+
          'Borrowed Owned A� B��� 4 "ab\\u0000界" 255 \ufeff🦀\ncompile 🦀\n');
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
