import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buildProbe} from "./native-audit";
import {checkPackage,checkTool,compiler,ok} from "./tool-outputs";
import {translate} from "../src/translate";

const library=String.raw`#![cfg_attr(not(any(feature = "std", test)), no_std)]
extern crate alloc;

use alloc::string::String;
use core::fmt::Write as _;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Style {
    pub columns: usize,
    pub capitals: bool,
    pub labels: bool,
}

impl Default for Style {
    fn default() -> Self {
        Self { columns: 4, capitals: false, labels: true }
    }
}

#[must_use]
pub fn describe(bytes: &[u8], style: &Style) -> String {
    let mut text = String::from("bytes\n");
    let columns = style.columns.max(1);
    for (index, group) in bytes.chunks(columns).enumerate() {
        if style.labels {
            let _ = write!(text, "[{index:04x}] ");
        }
        for (position, item) in group.iter().enumerate() {
            if position > 0 {
                text.push(':');
            }
            if style.capitals {
                let _ = write!(text, "{item:02X}");
            } else {
                let _ = write!(text, "{item:02x}");
            }
        }
        text.push_str(" = ");
        for item in group {
            let ch = if (32u8..=126).contains(item) { *item as char } else { '?' };
            text.push(ch);
        }
        text.push('\n');
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn borders() {
        let style = Style { columns: 2, ..Style::default() };
        let description = describe(b"\x1f ~\x7f\xff", &style);
        assert!(description.contains("1f:20 = ? "));
        assert!(description.contains("7e:7f = ~?"));
        assert_eq!(description.lines().count(), 4);
    }
}`;
const bytes=String.raw`extern crate alloc;
use alloc::string::String as Text;
use alloc::vec::Vec as List;
use core::fmt::Write as _;

fn encode(data: &[u8]) -> alloc::string::String {
    let mut message = Text::from("bytes");
    for byte in data {
        let _ = write!(message, "/{byte:02x}");
    }
    message
}

fn main() {
    let mut values: List<u8> = List::new();
    values.push(1u8);
    values.push(255u8);
    println!("{}", encode(&values));
    let literal = b"abc\x80\x00z";
    println!("{}", encode(&literal[2..]));
    println!("{}", encode(&literal[1..4]));
    println!("{}", encode(b""));
}
`;
const program=`use std::{env, fs, process};
use inspect_bytes::{describe, Style};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().collect();
    if args.len() != 4 {
        eprintln!("expected filename, columns and hex case");
        process::exit(2);
    }
    let path = &args[1];
    let input = fs::read(path)?;
    let columns = args[2].parse::<usize>().unwrap();
    let capitals = args[3] == "uppercase";
    let style = Style { columns, capitals, ..Style::default() };
    let output = describe(&input, &style);
    print!("{}", output);
    Ok(())
}`;

test("an alloc library formats raw byte chunks, including invalid UTF-8, in all four modes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bytes-"));
  try{
    const src=join(dir,"src"),file="💡 中文.bin";
    await Bun.write(join(dir,"Cargo.toml"),'[package]\nname="inspect-bytes"\nversion="0.0.1"\n');
    await Bun.write(join(src,"lib.rs"),library);
    await Bun.write(join(src,"main.rs"),program);
    await Bun.write(join(dir,file),Uint8Array.of(0,0xff,32,126,127,0x41,0x7a));
    await Bun.write(join(dir,"empty"),"");
    await Bun.write(join(dir,"emoji"),"💡");
    const all=Uint8Array.from({length:256},(_,i)=>i);
    await Bun.write(join(dir,"all"),all);
    const ascii=Array.from(all,n=>n>=32&&n<=126?String.fromCharCode(n):"?").join("");
    const hex=Buffer.from(all).toString("hex").match(/../g)!.join(":");
    const native=compiler(dir);
    checkPackage(dir,native,src,["lib","main"],[
      {args:[],out:"",err:"expected filename, columns and hex case\n",status:2},
      {args:["empty","5","lower"],out:"bytes\n"},
      {args:["emoji","0","lower"],out:"bytes\n[0000] f0 = ?\n[0001] 9f = ?\n[0002] 92 = ?\n[0003] a1 = ?\n"},
      {args:[file,"3","uppercase"],out:"bytes\n[0000] 00:FF:20 = ?? \n[0001] 7E:7F:41 = ~?A\n[0002] 7A = z\n"},
      {args:["all","256","lower"],out:"bytes\n[0000] "+hex+" = "+ascii+"\n"},
      {args:["missing","32","lower"],out:"",status:1,err:'Error: Os { code: 2, kind: NotFound, message: "No such file or directory" }\n'},
    ]);
    await checkTool(dir,native,"slices",bytes,[
      {args:[],out:"bytes/01/ff\nbytes/63/80/00/7a\nbytes/62/63/80\nbytes\n"},
    ]);
    const lib=join(dir,"jit/tree/lib.ts");
    expect(ok(dir,[process.execPath,lib])).toBe("");
    const {probe,causes,log}=buildProbe(dir,lib,null);
    expect(causes,log).toBe(0);
    expect(ok(dir,[probe])).toBe("");
  }finally{rmSync(dir,{recursive:true,force:true});}
},300_000);

test("no_std support is limited to known imports, attributes and formats",()=>{
  expect(()=>translate(library.replace("Debug","Parser"))).toThrow("derive");
  expect(()=>translate(library.replace("no_std","no_core"))).toThrow();
  expect(()=>translate(library.replace("crate alloc","crate unknown"))).toThrow();
  expect(()=>translate(library.replace("02X","065X"))).toThrow("width");
});
