import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {compileRust} from "../src/rustc";
import {translate} from "../src/translate";
import {checkPackage,checkTool,compiler} from "./tool-outputs";

test("Path and Metadata follow symlinks and distinguish missing entries from directories",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-paths-"));
  try{
    const native=compiler(dir);
    await Bun.write(join(dir,"簡報 🦀"),"content");
    mkdirSync(join(dir,"archive"));
    symlinkSync("簡報 🦀",join(dir,"alias"));
    symlinkSync("archive",join(dir,"folder"));
    symlinkSync("absent",join(dir,"broken"));
    await checkTool(dir,native,"entries",`use std::{fs::{metadata as inspect, Metadata}, path::Path as Entry};

fn describe(item: &Metadata) {
    println!("  file={} dir={}", item.is_file(), item.is_dir());
}

fn main() {
    let names = ["簡報 🦀", "./archive", "alias", "folder", "broken", "absent", "alias/child", ""];
    for (i, path) in names.iter().map(|&name| Entry::new(name)).enumerate() {
        let info = inspect(path);
        println!("{} [{}] {} {} {} {} {}", i, path.display(), path.exists(),
                 path.is_file(), path.is_dir(), info.is_ok(), info.is_err());
        if info.is_ok() {
            describe(&info.unwrap());
        }
    }
}`,[{args:[],out:`0 [簡報 🦀] true true false true false
  file=true dir=false
1 [./archive] true false true true false
  file=false dir=true
2 [alias] true true false true false
  file=true dir=false
3 [folder] true false true true false
  file=false dir=true
4 [broken] false false false false true
5 [absent] false false false false true
6 [alias/child] false false false false true
7 [] false false false false true
`}]);

    await checkTool(dir,native,"metadata",`fn main() {
    let dir = std::fs::metadata("archive").expect("directory");
    let file = std::path::Path::new("alias").metadata().unwrap();
    let invalid = std::fs::metadata("alias\\0tail");
    println!("{} {} {}", dir.is_dir(), file.is_file(), invalid.is_err());
}`,[{args:[],out:"true true true\n"}]);

    await checkTool(dir,native,"mapped",`fn visit(number: i32) -> i32 {
    println!("visiting {}", number);
    number
}

fn main() {
    let values = [2, 5, 9];
    let offset = 3;
    for value in values.iter().map(|&n| visit(n + offset)) {
        println!("{}", value);
        if value == 8 { break; }
    }
}`,[{args:[],out:"visiting 5\n5\nvisiting 8\n8\n"}]);

    const src=join(dir,"source");
    await Bun.write(join(src,"inspect.rs"),`use std::path::Path;
use std::fs::Metadata;

pub fn show(path: &Path, meta: &Metadata) {
    println!("{} {} {} {}", path.display(), path.is_dir(), meta.is_file(), meta.is_dir());
}`);
    await Bun.write(join(src,"main.rs"),`mod inspect;
use std::path::Path;
use std::fs::{metadata, Metadata};

fn main() {
    let path = Path::new("folder");
    let entry: Metadata = metadata(path).unwrap();
    inspect::show(path, &entry);
    println!("{} {}", path.exists(), path.display());
}`);
    checkPackage(dir,native,src,["inspect","main"],[{args:[],out:"folder true false true\ntrue folder\n"}]);

    const bad="fn main() { let wrong = std::fs::metadata(3); }";
    const input=join(dir,"bad.rs");
    await Bun.write(input,bad);
    expect(()=>translate(bad)).toThrow("E0308");
    await expect(compileRust(input)).rejects.toThrow("E0308");
  }finally{rmSync(dir,{recursive:true,force:true});}
},300_000);
