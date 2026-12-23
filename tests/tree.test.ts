import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { translateTree } from "../src/main";
import { auditTree } from "./translation-audit";

test("private module lists link the active children without exporting their names",async()=>{
  const root=mkdtempSync(join(tmpdir(),"rc2ts-private-"));
  const src=join(root,"input"),out=join(root,"output");
  try {
    await Bun.write(join(src,"Cargo.toml"),'[package]\nname="examples"\nedition="2021"');
    await Bun.write(join(src,"src/lib.rs"),[
      "// 範例 👩🏽‍💻", "mod arithmetic_data;",
      "/// 第二組", '#[cfg(target_arch="aarch64")] mod nested_documentation;',
    ].join("\n"));
    await Bun.write(join(src,"src/arithmetic_data.rs"),"pub enum Direction { North, South, East, West }");
    await Bun.write(join(src,"src/nested_documentation/mod.rs"),"//! 註解 🦀");
    expect(await translateTree(src,out,"arm64")).toEqual({written:3,errors:[]});
    const entry=join(out,"src/lib.ts");
    const code=await Bun.file(entry).text();
    expect(code).toContain('// 範例 👩🏽‍💻\nimport "./arithmetic_data";');
    expect(code).toContain('/// 第二組\nimport "./nested_documentation/mod";');
    const run=Bun.spawnSync([process.execPath,"-e",'import * as m from "./src/lib.ts"; console.log(Object.keys(m))'],{cwd:out});
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString().trim()).toBe("[]");
    // A partly active file is still measured against its full source.
    const audit=await auditTree(src,"x64");
    expect(audit.files.find(f=>f.file==="src/lib.rs")?.status).toBe("similarity");
    // A previously generated copy of the child must not satisfy load().
    await Bun.write(join(src,"src/arithmetic_data.rs"),"pub struct Unfinished<T>(T, Missing);");
    const failed=await translateTree(src,out,"arm64");
    expect(failed.written).toBe(1);
    expect(failed.errors.some(e=>e.includes("依賴未翻譯 src/arithmetic_data.rs"))).toBeTrue();
    expect(existsSync(entry)).toBeFalse();
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
});

test("audit collects unsupported files and low scores without blocking independent AOT probes", async () => {
  const input=mkdtempSync(join(tmpdir(),"rc2ts-batch-"));
  try {
    await Bun.write(join(input,"short.rs"),"pub struct X;");
    await Bun.write(join(input,"tuple.rs"),"pub struct X<T>(T);");
    await Bun.write(join(input,"first.rs"),"pub struct X<T>(T, Missing);");
    await Bun.write(join(input,"second.rs"),"pub struct Y<T>(T, Missing);");
    await Bun.write(join(input,"inactive.rs"),'fn worker() { #[cfg(target_arch="aarch64")] { println!("arm"); } }');
    await Bun.write(join(input,"ok.rs"),'fn main() { println!("independent executable with Unicode 🦀"); }');
    const report=await auditTree(input,"x64");
    expect(report.counts).toEqual({passed:1,unsupported:2,inactive:1,similarity:2,build:0,causes:0});
    expect(report.files.find(f=>f.file==="tuple.rs")?.status).toBe("similarity");
    const inactive=report.files.find(f=>f.file==="inactive.rs")!;
    expect(inactive.score).toBeLessThan(0.6);
    expect(inactive.causes).toBeUndefined();
    expect(report.groups[0][1]).toBe(2);
    expect(report.files.find(f=>f.file==="short.rs")?.score).toBeLessThan(0.6);
    expect(report.files.find(f=>f.file==="ok.rs")?.causes).toBe(0);
    expect(existsSync(join(input,"ok.ts"))).toBeFalse();
  } finally {
    rmSync(input,{recursive:true,force:true});
  }
},20000);

test("mirror compiler, report unsupported files and prune previous output", async () => {
  const root = mkdtempSync(join(tmpdir(), "rc2ts-"));
  const input = join(root, "compiler");
  const output = join(root, "output");
  try {
    mkdirSync(join(input, "crate/src"), { recursive: true });
    const source = join(input, "crate/src/main.rs");
    const target = join(output, "crate/src/main.ts");
    await Bun.write(source, 'fn main() { println!("verify the mirrored compiler directory structure"); }');
    await Bun.write(join(input, "lib.rs"), "pub struct X;");
    await expect(translateTree(input,output)).rejects.toThrow("低於 60%");
    expect(existsSync(join(output,"lib.ts"))).toBe(false);
    await Bun.write(join(input,"lib.rs"),"pub struct X<T>(T, Missing);");
    const first = await translateTree(input, output);
    expect(first.written).toBe(1);
    expect(first.errors[0]).toContain("lib.rs");
    expect(await Bun.file(target).text()).toContain('console.log("verify the mirrored compiler directory structure")');
    expect(existsSync(join(output, "lib.ts"))).toBe(false);

    await Bun.write(join(output, "manual.ts"), "// keep");
    rmSync(join(input, "crate"), { recursive: true });
    await translateTree(input, output);
    expect(existsSync(join(output, "crate"))).toBe(false);
    expect(existsSync(join(output, "manual.ts"))).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("full translation mirrors only error code documents and removes obsolete codes", async () => {
  const root = mkdtempSync(join(tmpdir(), "rc2ts-docs-"));
  const input = join(root, "compiler");
  const output = join(root, "output");
  const dir = "rustc_error_codes/src/error_codes";
  const doc = join(dir, "E0004.md");
  try {
    const text = "測試 🦀\r\n";
    await Bun.write(join(input, doc), text);
    await Bun.write(join(input, dir, "notes.md"), "ignore");
    await Bun.write(join(output, dir, "local.md"), "keep");
    expect(await translateTree(input, output)).toEqual({ written: 0, errors: [] });
    expect(await Bun.file(join(output, doc)).text()).toBe(text);
    expect(existsSync(join(output, dir, "notes.md"))).toBe(false);
    await Bun.write(join(input, doc), "updated");
    await translateTree(input, output);
    expect(await Bun.file(join(output, doc)).text()).toBe("updated");
    rmSync(join(input, dir), { recursive: true });
    await translateTree(input, output);
    expect(existsSync(join(output, doc))).toBe(false);
    expect(await Bun.file(join(output, dir, "local.md")).text()).toBe("keep");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("only the reviewed pair may use matched unit declaration keywords",async()=>{
  const {fileSimilarity}=await import("../src/similarity-review");
  const {moduleIndex}=await import("../src/modules");
  const {translate}=await import("../src/translate");
  const unit="rustc_middle/src/query/modifiers.rs",file=join(process.cwd(),"compiler",unit);
  const rs=await Bun.file(file).text();
  const index=moduleIndex("compiler","output"),target=index.target(file);
  const code=translate(rs,target,index.resolver(file,target,()=>undefined,true));
  const result=fileSimilarity(unit,rs,code);
  expect(result.rawScore).toBeCloseTo(.46831,5);
  expect(result.review?.approved).toBe(true);
  expect(result.review?.rules).toEqual(["pub/export","struct/class"]);
  expect(result.score).toBeCloseTo(.70395,5);
  for(const [path,source,output] of [[unit,rs+"// 改動",code],[unit,rs,code+"\n"],["elsewhere.rs",rs,code]]){
    const changed=fileSimilarity(path,source,output);
    expect(changed.review?.approved).toBe(false);
    expect(changed.score).toBe(changed.rawScore);
    expect(changed.score).toBeLessThan(.6);
  }
  expect(fileSimilarity(unit,rs,code.replace("arena_cache {}","another {}")).review).toBeUndefined();
  expect(fileSimilarity("fields.rs","pub struct S { pub x:u8 }","export class S {}").review).toBeUndefined();
  const approved=await import("data:text/javascript;base64,"+Buffer.from(new Bun.Transpiler({loader:"ts"}).transformSync(code)).toString("base64"));
  const names=Array.from(rs.matchAll(/^pub\(crate\) struct (\w+);/gm),m=>m[1]);
  expect(Object.keys(approved).sort()).toEqual(names.sort());
  for(const k of names)expect(new approved[k]()).toBeInstanceOf(approved[k]);
});
