import {test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {compiler,checkTool} from "./tool-outputs";

const recent=`use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::fs::File;
use std::env;

fn options(values: &[String]) -> (&str, usize) {
    let path = &values[1];
    let keep = values[2].parse::<usize>().unwrap();
    (path, keep)
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let (input, keep) = options(&args);
    println!("options {:?}", &args[1..]);
    let file = File::open(input).unwrap();
    let mut lines = VecDeque::with_capacity(1);
    for line in BufReader::new(file).lines() {
        lines.push_back(line.unwrap());
        if lines.len() > keep {
            lines.pop_front();
        }
    }
    if !lines.is_empty() {
        let head = lines.pop_front().unwrap();
        lines.push_back(head);
    }
    for line in lines {
        println!("{}", line);
    }
}`;
const numbered=`use std::io::{BufRead, BufReader};
use std::fs::File;
use std::env;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().collect();
    let source = File::open(&args[1])?;
    let reader = BufReader::new(source);
    let mut count = 0;
    for record in reader.lines() {
        let text = record?;
        count += 1;
        println!("{}:{}", count, text);
    }
    println!("total={}", count);
    Ok(())
}`;
const characters=`use std::io::{Read, BufReader};
use std::fs::File;
use std::env;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().collect();
    let input = File::open(&args[1]).expect("cannot read input file");
    let reader = BufReader::new(input);
    for item in reader.bytes() {
        let byte = item?;
        print!("{}", byte as char);
    }
    Ok(())
}`;

test("buffered byte reads, line boundaries, Result termination and UTF-8 errors agree in all four modes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reader-"));
  try{
    const native=compiler(dir);
    const long="x".repeat(8191)+"🦀"+"λ".repeat(12000);
    const data="資料 🦀";
    await Bun.write(join(dir,data),long+"\r\n\uFEFFa\0b\n\n最後\r");
    await Bun.write(join(dir,"empty"),"");
    await Bun.write(join(dir,"bad"),Uint8Array.of(0x41,10,0xff,0,13,10));
    await checkTool(dir,native,"numbered",numbered,[
      {args:[data],out:"1:"+long+"\n2:\uFEFFa\0b\n3:\n4:最後\r\ntotal=4\n"},
      {args:["empty"],out:"total=0\n"},
      {args:["bad"],status:1,out:"1:A\n",err:'Error: Error { kind: InvalidData, message: "stream did not contain valid UTF-8" }\n'},
      {args:["missing"],status:1,out:"",err:'Error: Os { code: 2, kind: NotFound, message: "No such file or directory" }\n'},
    ]);
    const all=Uint8Array.from({length:256},(_,i)=>i);
    await Bun.write(join(dir,"bytes"),all);
    await checkTool(dir,native,"characters",characters,[
      {args:["bad"],out:"A\nÿ\0\r\n"},
      {args:["bytes"],out:String.fromCodePoint(...all)},
      {args:["empty"],out:""},
    ]);
    const path='👩🏽‍💻 "\\\t';
    await Bun.write(join(dir,path),"one\ntwo\r\nthree\n四\n🦀");
    const options='options ["👩🏽\\u{200d}💻 \\"\\\\\\t", ';
    await checkTool(dir,native,"recent",recent,[
      {args:[path,"+3"],out:options+'"+3"]\n四\n🦀\nthree\n'},
      {args:[path,"0"],out:options+'"0"]\n'},
      {args:[path,"1"],out:options+'"1"]\n🦀\n'},
      {args:[path,"9"],out:options+'"9"]\ntwo\nthree\n四\n🦀\none\n'},
    ]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},300_000);
