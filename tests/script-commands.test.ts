import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Path,Script} from "../src/host-api";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {scriptProgram} from "../src/script-program";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test("lexical extensions and lazy char / byte splits",()=>{
  for(const path of [".rs","/",".","..","x.y/a","dir.ext/.."])expect(Path.extension(path).is_some_and(()=>true)).toBeFalse();
  for(const path of [".foo.rs","a.rs/","a.rs/./"])expect(Path.extension(path).is_some_and(s=>s==="rs")).toBeTrue();
  expect(Path.extension("foo.").is_some_and(s=>s==="")).toBeTrue();
  const b=Buffer.from("a\0b\0"),split=Script.splitBytes(b,0);
  expect(split.next()).toEqual(Buffer.from("a"));
  b[2]=99;
  expect(split.next()).toEqual(Buffer.from("c"));
  expect(split.next()).toEqual(Buffer.alloc(0));
  expect(split.next()).toBeNull();
  const lines=Script.split("𐐀🙂🙂後🙂","🙂");
  expect([lines.next(),lines.next(),lines.next(),lines.next(),lines.next()]).toEqual(["𐐀","","後","",null]);
  expect(Script.to_ascii_uppercase("ßh🐈llo")).toBe("ßH🐈LLO");
});

test("translated tracked-file scanner handles Git status, UTF-8 paths, filters and line numbers",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-command-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_codegen_cranelift/build_system/todo.rs"),src=readFileSync(file,"utf8");
    const cwd=join(temp,"repo"),path="項目 💚.rs",tracked=join(cwd,path);
    mkdirSync(cwd);
    function git(...args:string[]){
      const run=Bun.spawnSync(["git",...args],{cwd});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
    git("init","-q");
    writeFileSync(tracked,"");
    writeFileSync(join(cwd,".rs"),"TODO: dotfile");
    writeFileSync(join(cwd,"ignored.bin"),new Uint8Array([255]));
    writeFileSync(join(cwd,"untracked.rs"),"TODO: untracked");
    git("add","--",path,".rs","ignored.bin");
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(temp,arch),cfg=hostCfg(arch);
      const idx=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true),ts=translate(src,target,r);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('Command.new("git").args(["ls-files", "-z"]).output()');
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),client=join(out,"client.ts");
      await Bun.write(client,'import {run} from "./rustc_codegen_cranelift/build_system/todo";\nrun();\n');
      const direct=buildProbe(temp,target,config);
      expect(direct.causes,direct.log).toBe(0);
      const {causes,probe,log}=buildProbe(temp,client,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,client],[probe]]){
        writeFileSync(tracked,"");
        const empty=Bun.spawnSync(cmd,{cwd});
        expect(empty.exitCode,empty.stderr.toString()).toBe(0);
        writeFileSync(tracked,"TODO\r\nother\n\u0085TODO💡 TODO\n");
        const scanned=Bun.spawnSync(cmd,{cwd});
        expect(scanned.exitCode).toBe(1);
        const messages=scanned.stderr.toString().trimEnd().split("\n");
        expect(messages).toHaveLength(3);
        expect(messages[0]).toContain(path+":1: TODO");
        expect(messages[1]).toContain(path+":3: TODO");
        expect(messages[2]).toBe("found 2 TODO(s)");
        writeFileSync(tracked,"todo\n");
        expect(Bun.spawnSync(cmd,{cwd}).exitCode).toBe(0);
        writeFileSync(tracked,new Uint8Array([255]));
        expect(Bun.spawnSync(cmd,{cwd}).exitCode).not.toBe(0);
        const bad=Bun.spawnSync(cmd,{cwd:temp,env:{...process.env,GIT_DIR:join(temp,"missing")}});
        expect(bad.exitCode).not.toBe(0);
        expect(bad.stderr.toString()).toContain("git ls-files");
      }
      const render=(s:string)=>scriptProgram(configuredItems(rustTokens(s,"docs"),cfg).tokens,r.recordIndex!().scope,false);
      expect(render(src.replaceAll("todo_marker","標記").replaceAll("list_tracked_files","entries"))).toContain("str.contains(trimmed, 標記)");
      for(const [a,b] of [[".args(",".arg("],["*b == 0","*b != 0"],[".trim()",".trim_start()"],["line.trim()","missing.trim()"],["file.display()","file.other()"],["error_count += 1","error_count -= 1"]]){
        expect(src).toContain(a);
        expect(()=>render(src.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},180000);
