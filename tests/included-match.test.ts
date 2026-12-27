import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {includedMatch} from "../src/included-match";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const table=`pub(crate) enum Lookup { Missing, Value(&'static str), Unknown }
pub(crate) fn resolve(a:&str,b:&str)->Lookup {
    Lookup::Value(match a {
        "🙂" => match b {
            "é" => "first",
            _ => return Lookup::Missing,
        },
        _ => return Lookup::Unknown,
    })
}`;
const nested=`fn lookup(input:&str)->&'static str {
    let Some(part)=input.strip_prefix("🦀") else { unimplemented!("prefix {}",input) };
    let Some((which,part))=part.split_once('💡') else { unimplemented!("split {}",part) };
    let status=resolve(which,part);
    if let Lookup::Value(payload)=status{return payload;}
    match which {
        "🙂" => {
            fn inner(s:&str,all:&str)->&'static str {
                match s {
                    "é" => "fallback",
                    "é" | "constructor" => { "🪁" }
                    _ => unimplemented!("key {all}"),
                }
            }
            inner(part,input)
        }
        _ => match status {
           Lookup::Unknown => unimplemented!("unknown {which}"),
           Lookup::Missing => unimplemented!("missing {part}"),
           Lookup::Value(_) => unreachable!(),
        },
    }
}`;

const runner=`
const args=Array.from(Bun.argv,String);
for(let i=2;i<args.length;i++){
    try{console.log(lookup(args[i]));}
    catch(e){console.log(String(e));}
}
`;
test("include! peers follow the active Rust scope and require an actual matching provider",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-local-"));
  try{
    const root=join(dir,"compiler"),out=join(dir,"out"),src=join(root,"fruit/src");
    const provider=join(src,"tables/base.rs"),file=join(src,"nested.rs");
    await Bun.write(join(root,"fruit/Cargo.toml"),'[package]\nname = "fruit"\nversion = "1.0.0"\nedition = "2024"\n');
    await Bun.write(provider,table);await Bun.write(file,nested);
    const files=new Map<string,string>();
    async function fixture(source:string){
      await Bun.write(join(src,"lib.rs"),source);
      files.clear();
      const m=moduleIndex(root,out);
      const resolve=(f:string)=>m.resolver(f,m.target(f),dep=>files.get(dep),true);
      const actual=translate(table,m.target(provider),resolve(provider));
      files.set(provider,actual);
      return {m,actual,r:resolve(file)};
    }
    const main='include!("nested.rs");\ninclude!("tables/base.rs");';
    const {m,r,actual}=await fixture(main);
    expect(()=>includedMatch(nested.replaceAll("payload","status"),r)).toThrow();
    const translated=translate(nested,m.target(file),r);
    expect(translated).toContain('from "./tables/base"');
    await Bun.write(m.target(file),translated);await Bun.write(m.target(provider),actual);
    files.set(file,translated);await m.writePaths(files);
    const entry=join(out,"caller.ts");
    await Bun.write(entry,'import {lookup} from "./fruit/src/nested";'+runner);
    const {probe,log,causes}=buildProbe(dir,entry,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync([...cmd,"🦀🙂💡é","🦀🙂💡é","🦀🙂💡constructor","🦀他💡1","🦀🙂","🎉"],{cwd:out});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("first\n🪁\n🪁\nError: not implemented: unknown 他\nError: not implemented: split 🙂\nError: not implemented: prefix 🎉\n");
    }
    for(const [a,b] of [["part,input","part,missing"],["return payload;","return other;"],["unreachable!()","return other"],["=> \"fallback\"","=> call()"],["resolve(which,part)","other(which,part)"]]){
      expect(nested).toContain(a);
      expect(()=>includedMatch(nested.replace(a,b),r)).toThrow();
    }
    files.set(provider,actual.replace("first","fake"));
    expect(()=>includedMatch(nested,r)).toThrow();
    files.delete(provider);
    expect(()=>includedMatch(nested,r)).toThrow();
    for(const src of ['#[cfg(any())]\n'+main,main.replace('include!("tables','#[cfg(any())] include!("tables'),
      'include!("nested.rs");mod other {include!("tables/base.rs");}']){
      const unresolved=await fixture(src);
      expect(()=>includedMatch(nested,unresolved.r)).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

function pairs(source:string){
  const archs=new Set<string>(),rules=new Map<string,string>();
  let arch="";
  for(const m of source.matchAll(/"([^"]+)"\s*=>\s*(?:(?:match name|\{\s*fn \w+\()|(?:\{\s*)?"([^"]+)")/gu)){
    if(!m[2]){arch=m[1];archs.add(arch);continue;}
    rules.set("llvm."+arch+"."+m[1],m[2]);
  }
  return {archs,rules};
}
test("upstream nested string handlers use both active include! inputs in JIT and native mode",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-lookup-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const base="rustc_codegen_gcc/src/intrinsic/",file=join(root,base+"archs.rs"),provider=join(root,base+"old_archs.rs");
    const src=readFileSync(file,"utf8"),old=readFileSync(provider,"utf8");
    // Some invalid conversions are commented out in the generated lookup.
    const active=src.replace(/^\s*\/\/.*$/gm,""),a=pairs(active),b=pairs(old);
    expect(a.archs.size).toBeGreaterThan(12);
    expect(a.rules.size+a.archs.size*2+4).toBe(active.match(/=>/g)!.length);
    expect(b.rules.size+b.archs.size*2+1).toBe(old.match(/=>/g)!.length);
    const cases=new Map([...a.rules,...b.rules]);
    const error="Error: not implemented: ***** unsupported LLVM ";
    for(const key of pairs(src).rules.keys())if(!cases.has(key))cases.set(key,error+"intrinsic "+key);
    for(const key of new Set([...a.archs,...b.archs])){
      const input="llvm."+key+".no_such_🧩";
      cases.set(input,error+"intrinsic "+input);
    }
    cases.set("llvm.other.😸",error+"architecture other, intrinsic: llvm.other.😸");
    cases.set("llvm.no_separator",error+"intrinsic llvm.no_separator");
    cases.set("no_prefix",error+"intrinsic no_prefix");
    const args=[...cases.keys()],expected=[...cases.values()];
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const files=new Map<string,string>();
      for(const f of [provider,file]){
        const target=index.target(f),r=index.resolver(f,target,dep=>files.get(dep),true);
        expect(r.cfg?.has("feature=master")).toBeTrue();
        const ts=translate(f===provider?old:src,target,r);
        files.set(f,ts);await Bun.write(target,ts);
      }
      const result=files.get(file)!;
      if(previous)expect(result===previous).toBeTrue();
      else expect(similarity(src,result)).toBeGreaterThanOrEqual(.6);
      previous=result;
      await index.writePaths(files);
      const config=join(out,"tsconfig.json"),entry=join(out,"caller.ts");
      await Bun.write(entry,'import {map_arch_intrinsic as lookup} from "./'+base+'archs";'+runner);
      for(const f of [provider,file]){
        const {log,causes}=auditProbe(dir,index.target(f),config);
        expect(causes,log).toBe(0);
      }
      const {log,causes,probe}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        for(let i=0;i<args.length;i+=512){
          const run=Bun.spawnSync([...cmd,...args.slice(i,i+512)],{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          expect(run.stdout.toString()).toBe(expected.slice(i,i+512).join("\n")+"\n");
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},360000);
