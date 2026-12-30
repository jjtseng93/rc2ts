import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {translate} from "../src/translate";
import {compileRust} from "../src/rustc";
import {compiler,checkTool} from "./tool-outputs";

test("CLI tools keep UTF-8 argv, range bounds, byte-exact output and exit status in both backends",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-argv-"));
  try{
    const native=compiler(dir);
    await checkTool(dir,native,"argv",`use std::env;
fn main() {
    for item in env::args() {
        println!("{}", item);
    }
}`,[{args:[],out:entry=>entry+"\n"},
    {args:["","/$bunfs/root/arg","🍇 原味"],out:entry=>entry+"\n\n/$bunfs/root/arg\n🍇 原味\n"}]);
    const array=`fn odd(value: i32) -> bool {
    value % 2 != 0
}
fn main() {
    for &value in &[3, 4, 9] {
        println!("{} {}", value, if odd(value) { "odd" } else { "even" });
    }
}
#[allow(dead_code)]
#[test]
fn inactive() {
    assert_eq!(odd(2), true);
}
#[test]
fn check_odd() {
    assert!(odd(3));
}`;
    expect(translate(array)).toContain("function inactive()");
    expect(translate(array+" #[test] fn needs_harness(){test_only!();}")).toContain("needs_harness omitted");
    expect(()=>translate(array+" fn other(){test_only!();}")).toThrow();
    await checkTool(dir,native,"array",array,[{args:[],out:"3 odd\n4 even\n9 odd\n"}]);
    expect(()=>translate("#[test] fn main() {}")).toThrow();
    const collect="use std::env;\nfn main() {\n    let args: Vec<String> = env::args().collect();\n";
    const echo=[
      {args:[],out:"\n"},
      {args:["中文","a b","","𐐀🦀","%s","{}"],out:"中文 a b  𐐀🦀 %s {}\n"}
    ];
    await checkTool(dir,native,"join",collect+'    println!("{}", args[1..].join(" "));\n}',echo);
    await checkTool(dir,native,"index",collect+`    let mut i = 1;
    while i < args.len() {
        if i > 1 { print!(" "); }
        print!("{}", args[i]);
        i += 1;
    }
    println!();
}`,echo);
    await checkTool(dir,native,"enumerate",collect+`    for (i, word) in args[1..].iter().enumerate() {
        if i > 0 { print!(" "); }
        print!("{word}");
    }
    println!();
}`,echo);
    await checkTool(dir,native,"arguments",collect+`    for word in &args[1..] {
        println!("{}", word);
    }
    for i in 1..args.len() {
        println!("{}", args[i]);
    }
}`,[{args:["α","β"],out:"α\nβ\nα\nβ\n"}]);
    await checkTool(dir,native,"repeat",collect+`    let word = &args[1];
    for _ in 0..3 { println!("{}", word); }
}`,[{args:["🦀"],out:"🦀\n🦀\n🦀\n"}]);
    for(const status of [0,1])
      await checkTool(dir,native,"status"+status,"fn main() { std::process::exit("+status+"); }",[{args:[],status,out:""}]);
    const implicit="use std::process; fn main(){process::exit(1);}";
    expect(translate(implicit)).toContain("void std.process;");
    expect(translate(implicit)).not.toContain("const { process }");
    expect(translate("use std::process as process; fn main(){process::exit(1);}")).toContain("const { process } = std;");
    await checkTool(dir,native,"implicit",implicit,[{args:[],status:1,out:""}]);
    const alias='use std::process as system; fn main(){println!("finishing");system::exit(7);}';
    expect(translate(alias)).toContain("const { process: system } = std;");
    await checkTool(dir,native,"renamed",alias,[{args:[],status:7,out:"finishing\n"}]);
    const path="文字 🦀.txt",data="\uFEFFa\0b\r\n"+"中文🦀".repeat(125000)+"last";
    await Bun.write(join(dir,path),data);
    await checkTool(dir,native,"copy",`use std::{env, fs};
fn main() {
    let args: Vec<String> = env::args().collect();
    let text = fs::read_to_string(&args[1]).unwrap();
    print!("{}", text);
    eprint!("done");
    std::process::exit(0);
}`,[{args:[path],out:data,err:"done"}]);
    await checkTool(dir,native,"vectors",`fn show(items: &Vec<i32>) {
    for item in items {
        println!("{}", item);
    }
}

fn main() {
    let mut values: Vec<i32> = Vec::new();
    values.push(3);
    values.push(4);
    let mut prices = Vec::<usize>::new();
    prices.push(values.len());
    show(&values);
    println!("last {} size {}", values[1], prices[0]);
    let mut more = Vec::new();
    more.push(-9);
    show(&more);
    let flags = vec![true, false];
    for flag in flags {
        println!("{}", flag);
    }
}`,[{args:[],out:"3\n4\nlast 4 size 2\n-9\ntrue\nfalse\n"}]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},300_000);

test("argument errors identify the failing operation instead of reporting an import error",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-argv-error-"));
  try{
    const file=join(dir,"bad.rs");
    const prefix="use std::env; fn main(){let args: Vec<String> = env::args().collect();";
    for(const [tail,detail] of [['println!("{}",args["one"]);}',"E0308"],["args.unknown();}","unknown"]]){
      const source=prefix+tail;
      await Bun.write(file,source);
      expect(()=>translate(source)).toThrow(detail);
      await expect(compileRust(file)).rejects.toThrow(detail);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
