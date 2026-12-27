import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {similarity} from "../src/similarity";
import {rustTokens} from "../src/rust";
import {stringMatches} from "../src/string-match";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
test("nested string patterns keep Unicode, alternatives, early returns and ordinary object keys",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-patterns-"));
  try{
    const source=String.raw`pub enum Found { Missing, Value(&'static str), Unsupported }
      pub fn find(a: &str,b:&str) -> Found {
        Found::Value(match a {
          "__proto__" | "🦀" => match b {
            r#"constructor"# => "🍋",
            "e\u{301}" => "combining",
            _ => return Found::Missing,
          },
          _ => return Found::Unsupported,
        })
      }`;
    const translate=(rs:string)=>stringMatches(rustTokens(rs),join(root,"src/compat"));
    const js=translate(source);
    expect(js).toContain('case "__proto__": case "🦀":');
    const entry=join(dir,"lookup.ts");
    await Bun.write(entry,js+'\nfor(const [x,y] of [["🦀","constructor"],["__proto__","e\\u0301"],["🦀","é"],["",""]])console.log(JSON.stringify(find(x,y)));');
    const {causes,log,probe}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const p=Bun.spawnSync(cmd,{cwd:root});
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString()).toBe('{"tag":1,"v0":"🍋"}\n{"tag":1,"v0":"combining"}\n0\n2\n');
    }
    for(const [a,b] of [['"🦀"','"__proto__"'],["match b","match unknown"],["return Found::Missing","return Found::Other"],
      ["_ => return Found::Unsupported,",""],["b:&str","b:&other"],['"🍋"','do_work()'],["Missing, Value","Missing, Missing, Value"]]){
      expect(translate(source.replace(a,b))).toBeUndefined();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("every upstream architecture and intrinsic selects the expected literal in JIT and AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-intrinsics-"));
  try{
    const base="rustc_codegen_gcc/src/intrinsic/old_archs";
    const rs=readFileSync(join(root,"compiler",base+".rs"),"utf8");
    const ts=readFileSync(join(root,"output",base+".ts"),"utf8");
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    const calls:string[]=[],expected:string[]=[],architectures=new Set<string>();
    let arch="";
    for(const line of rs.split("\n")){
      const head=/^\s*"([^"]+)"\s*=>\s*match name/.exec(line);
      if(head){arch=head[1];architectures.add(arch);continue;}
      const rule=/^\s*"([^"]+)"\s*=>\s*"([^"]+)",$/.exec(line);
      if(rule){calls.push(arch,rule[1]);expected.push("0 "+rule[2]);}
    }
    expect(expected).toHaveLength(rs.match(/=>\s*"/g)!.length);
    expect(expected.length).toBeGreaterThan(1000);
    for(const target of architectures){
      calls.push(target,"未知🍊");expected.push("!1");
    }
    calls.push("其他","");expected.push("!2");
    const entry=join(import.meta.dir,"string-match-aot.ts");
    const {probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      // Stay below per-platform command line limits.
      for(let i=0;i<expected.length;i+=256){
        const p=Bun.spawnSync([...cmd,...calls.slice(2*i,2*(i+256))],{cwd:root});
        expect(p.exitCode,p.stderr.toString()).toBe(0);
        expect(p.stdout.toString()).toBe(expected.slice(i,i+256).join("\n")+"\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
