import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync,symlinkSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {compileRust} from "../src/rustc";
import {translateFile,translateTree} from "../src/main";
import {toolModules} from "../src/tool-modules";
import {checkPackage,compiler,ok} from "./tool-outputs";

const inner=`use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;

pub fn measure(path: &PathBuf) -> (usize, usize) {
    let file = File::open(path).unwrap();
    let mut reader = BufReader::new(file);
    let mut buffer = String::new();
    let mut totals: (usize, usize) = (0, 0);
    while let Ok(count) = reader.read_line(&mut buffer) && count > 0 {
        totals.0 += count;
        totals.1 += buffer.chars().count();
        buffer.clear();
    }
    totals
}
`;
const mod=`mod inner;

use self::inner::measure;
use std::path::PathBuf;

pub struct Summary {
    pub bytes: usize,
    pub chars: usize,
}

impl Summary {
    pub fn new(name: &str) -> Self {
        let path = PathBuf::from(name);
        let resolved = path.canonicalize().unwrap();
        let mut summary = Self { bytes: 0, chars: 0 };
        if resolved.is_file() {
            let counts = measure(&resolved);
            summary.bytes = counts.0;
            summary.chars = counts.1;
        }
        summary
    }
}
`;
const emit=`pub fn print_label(text: &str) {
    let n = text.chars().count();
    if n > 0 {
        let first = text.chars().collect::<Vec<char>>()[0];
        match first {
            '!' => println!("private"),
            _ => println!("input [{}]", text),
        }
    }
}
`;
const main=`mod names;
mod emit;

use std::{env, process};
use crate::{names::Summary as Info, emit::print_label as label};

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() != 2 {
        eprintln!("one file required");
        process::exit(2);
    }
    let path = &args[1];
    let summary: Info = Info::new(path);
    label(path);
    println!("{} bytes, {} characters", summary.bytes, summary.chars);
}
`;

test("nested tool modules, renamed records, read_line and UTF-8 counts agree across backends",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-mod-"));
  try{
    const src=join(dir,"source");
    const files={"names/inner":inner,"names/mod":mod,emit,main};
    for(const [name,contents] of Object.entries(files))await Bun.write(join(src,name+".rs"),contents);
    const data="🦀 中文.txt",contents="λ".repeat(4095)+"👋🏽\r\n\n中\0文\uFEFF\r";
    await Bun.write(join(dir,data),contents);
    await Bun.write(join(dir,"!empty"),"");
    await Bun.write(join(dir,"invalid"),Uint8Array.of(65,10,0xff,10));
    symlinkSync(data,join(dir,"linked"));
    const counts=Buffer.byteLength(contents)+" bytes, "+Array.from(contents).length+" characters\n";
    checkPackage(dir,compiler(dir),src,Object.keys(files),[
      {args:[data],out:"input ["+data+"]\n"+counts},
      {args:["linked"],out:"input [linked]\n"+counts},
      {args:["!empty"],out:"private\n0 bytes, 0 characters\n"},
      {args:["invalid"],out:"input [invalid]\n2 bytes, 2 characters\n"},
      {args:["."],out:"input [.]\n0 bytes, 0 characters\n"},
      {args:[],out:"",status:2,err:"one file required\n"},
    ]);
    expect(readFileSync(join(dir,"jit/tree/main.ts"),"utf8")).toContain('import { Summary as Info } from "./names/mod"');
  }finally{rmSync(dir,{recursive:true,force:true});}
},300_000);

test("qualified calls resolve only visible items and unambiguous in-crate module files",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-mod-"));
  try{
    const src=join(dir,"src"),root=join(src,"main.rs"),child=join(src,"display.rs"),out=join(dir,"main.ts");
    const main='mod display; fn main(){ display::greet("🦀"); }';
    const greet='pub fn greet(name:&str){ println!("Hello, {}!", name); }';
    await Bun.write(root,main);
    expect(()=>toolModules(root,main)).toThrow("E0583");
    await Bun.write(join(dir,"outside.rs"),greet);
    symlinkSync("../outside.rs",child);
    expect(()=>toolModules(root,main)).toThrow("outside crate");
    unlinkSync(child);
    await Bun.write(child,greet.slice(4));
    await expect(translateFile(root,out)).rejects.toThrow("private");
    await expect(compileRust(root,undefined,toolModules)).rejects.toThrow("private");
    await Bun.write(child,greet);
    await translateFile(root,out);
    expect(ok(dir,[process.execPath,out])).toBe("Hello, 🦀!\n");
    expect(await compileRust(root,undefined,toolModules)).toContain("define");
    await Bun.write(join(src,"display/mod.rs"),greet);
    expect(()=>toolModules(root,main)).toThrow("E0761");
    const result=await translateTree(src,join(dir,"out"),undefined,undefined,{keepGoing:true});
    expect(result.errors.some(e=>e.includes("E0761"))).toBe(true);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
