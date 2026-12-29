import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,readdirSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {parseDemo} from "../src/demos";

const entry=join(import.meta.dir,"../rustc.ts");

const examples=join(import.meta.dir,"../examples");
const files=readdirSync(examples).filter(file=>file.endsWith(".rs")).sort();

test("bundled demos have independent expectations for default and custom arguments or file inputs",async()=>{
  for(const file of files){
    const spec=parseDemo(await Bun.file(join(examples,file)).text());
    if(!spec)continue;
    expect(spec.cases.length,file).toBeGreaterThan(0);
    if(spec.defaults){
      expect(spec.cases[0].args,file).toEqual([]);
      expect(spec.cases.length,file).toBeGreaterThanOrEqual(2);
      expect(spec.cases[1].args.length,file).toBeGreaterThan(0);
    }
    for(const sample of spec.cases)
      expect(sample.args.includes("$file"),file).toBe(sample.input!==undefined);
  }
});

test("fixture names are reserved and metadata errors never silently select cross-checking",()=>{
  const header='// @demo {"description":"範例"}\n';
  const source=header+'// @case ';
  expect(parseDemo('fn main() {}')).toBeUndefined();
  expect(parseDemo(source+'{"args":["$file"],"input":"","stdout":""}')?.cases[0].input).toBe("");
  expect(()=>parseDemo(header)).toThrow();
  for(const data of [
    {args:["../rustc"],input:"",stdout:""},
    {args:["$file"],input:"",path:"../rustc",stdout:""},
    {args:["$file"],stdout:""},
    {args:[],stdout:3},
    {args:["\0"],stdout:""},
  ])expect(()=>parseDemo(source+JSON.stringify(data))).toThrow();
});

test("new .rs files without metadata run all four ways and declared stdout is byte-exact",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"demo discovery "));
  try{
    // Install a private examples directory without changing the checkout.
    for(const path of ["src","output","package.json","README.md","ROADMAP.md","TRANSPILE.md",
        "DEVELOPMENT.md","NOTICE.md","LICENSE","LICENSE-RUST"])
      symlinkSync(join(dirname(entry),path),join(cwd,path));
    await Bun.write(join(cwd,"rustc.ts"),Bun.file(entry));
    mkdirSync(join(cwd,"examples"));
    const plain='fn main() { println!("🦀"); }\n';
    await Bun.write(join(cwd,"examples/unregistered.rs"),plain);
    const annotated=plain+'// @demo {"description":"newline matters"}\n// @case {"args":[],"stdout":"🦀"}\n';
    await Bun.write(join(cwd,"examples/annotated.rs"),annotated);
    const run=(flag:string)=>Bun.spawnSync([process.execPath,"rustc.ts",flag],{cwd});
    expect(run("--demo-annotated").stdout.toString()).toBe(annotated);
    const list=run("--demo-list").stdout.toString();
    expect(list).toContain("--demo-unregistered  examples/unregistered.rs  交叉比對輸出（無獨立期望值）");
    expect(list).toContain("--demo-annotated  examples/annotated.rs  newline matters");
    const result=run("--demo-check");
    expect(result.exitCode).toBe(1);
    const out=result.stdout.toString();
    expect(out).toContain("NOTE unregistered: 交叉比對輸出（無獨立期望值）");
    const ir=Bun.which("clang")||Bun.which("clang-19")?"PASS":"SKIP";
    const row=out.split("\n").find(text=>text.startsWith("unregistered "));
    expect(row?.trim().split(/\s+/)).toEqual(["unregistered","PASS",ir,"PASS",ir,"PASS"]);
    expect(result.stderr.toString()).toContain('annotated JIT .ts: args [] expected "🦀", got "🦀\\n"');
  }finally{rmSync(cwd,{recursive:true,force:true});}
},300000);

test("demo-check tests the installed CLI and leaves the caller's binary untouched",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"demo check 🦀 "));
  try{
    const name=process.platform==="win32"?"rustc.exe":"rustc";
    await Bun.write(join(cwd,name),"existing rustc");
    const run=Bun.spawnSync([process.execPath,entry,"--demo-check"],{cwd});
    const rows=run.stdout.toString().split("\n");
    const clang=Bun.which("clang")??Bun.which("clang-19");
    if(clang){
      expect(run.exitCode,run.stderr.toString()+"\n"+run.stdout.toString()).toBe(0);
      expect(run.stdout.toString()).toContain(files.length+"/"+files.length+" demos passed");
    }else{
      expect(run.stderr.toString()).toContain("SKIP LLVM execution");
      expect(run.exitCode).toBe(1);
    }
    for(const file of files){
      const demo=file.slice(0,-3);
      const row=rows.find(text=>text.startsWith(demo+" "));
      const ir=clang?"PASS":"SKIP";
      expect(row?.trim().split(/\s+/)).toEqual([demo,"PASS",ir,"PASS",ir,"PASS"]);
    }
    expect(readdirSync(cwd)).toEqual([name]);
    expect(await Bun.file(join(cwd,name)).text()).toBe("existing rustc");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},300000);
