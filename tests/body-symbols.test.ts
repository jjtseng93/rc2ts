import {expect,test} from "bun:test";
import {cpSync,mkdtempSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
const program=`use rustc_span::{Symbol, sym};
pub fn selected(name: Symbol) -> Symbol {
    match name {
        sym::main => sym::proc_dash_macro,
        sym::proc_dash_macro => sym::env_CFG_RELEASE,
        _ => name,
    }
}
pub fn is_main(name: Symbol) -> bool { name == sym::main }
pub fn has_name(name: Symbol) -> bool { !name.is_empty() }
pub fn boolean(name: Symbol) -> bool { name.is_bool_lit() }
pub fn raw(name: Symbol) -> bool { name.can_be_raw() }
pub fn is_canonical(name:Symbol, text:&str) -> bool { name == Symbol::intern(text) }
pub fn utf8_len(name:Symbol) -> usize { name.as_str().len() }
`;
const root=resolve(import.meta.dir,"..","compiler");
test("compiler symbol constants use the actual macro table including Unicode configuration",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-symbols-"));
  try{
    const file=join(root,"rustc_ast/src/entry.rs");
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(root,out,hostCfg(arch),undefined,undefined,[],undefined,undefined,new Map([["CFG_RELEASE","測試🦀"]]));
      const dest=idx.target(file);
      const emit=(rs:string)=>{
        const resolve=idx.resolver(file,dest,()=>undefined,true);
        return bodyModule(rustTokens(rs,true),resolve.recordIndex!(),resolve);
      };
      for(const bad of [program.replace("sym::main","sym::NoSuchName"),program.replace("sym::main","true"),
          program.replace("Symbol::intern(text)","Symbol::intern(false)"),program.replace("name.is_empty()","name.unknown()")])
        expect(()=>emit(bad)).toThrow(SyntaxError);
      const ts=emit(program);
      expect(ts).toContain("case sym.main:");
      expect(ts).toContain("return sym.proc_dash_macro;");
      await Bun.write(dest,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"test.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`import {selected,is_canonical,is_main,has_name,utf8_len,boolean,raw} from "./rustc_ast/src/entry";
console.log(boolean("true"),boolean("false"),boolean("TRUE"),raw("self"),raw("_"),raw("中文"));
console.log(selected("main"),selected("proc-macro"),selected("其它🦀"));
console.log(is_main("main"),is_main("Main"),has_name(""),has_name("0"));
console.log(is_canonical("🦀","🦀"),is_canonical("é","e\\u0301"),utf8_len("中文🦀"));`);
      const audit=auditProbe(dir,dest,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("true true false false false true\nproc-macro 測試🦀 其它🦀\ntrue false false true\ntrue false 10\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("renamed symbol groups keep their spelling and reject ordinary lookalikes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-symbol-renames-"));
  try{
    const src=join(dir,"compiler"),out=join(dir,"out"),file=join(src,"app/src/lib.rs");
    cpSync(join(root,"rustc_macros"),join(src,"rustc_macros"),{recursive:true});
    await Bun.write(join(src,"rustc_span/Cargo.toml"),'[package]\nname="rustc_span"\nedition="2024"\n[dependencies]\nrustc_macros={path="../rustc_macros"}');
    await Bun.write(join(src,"rustc_span/src/lib.rs"),"pub mod symbol; pub use symbol::{Symbol,sym};");
    await Bun.write(join(src,"rustc_span/src/symbol.rs"),`
      use rustc_macros::symbols;
      pub struct Symbol(u32);
      symbols! { Keywords {} Symbols { cat: "貓🐈", other: "松樹🌲", } }
      pub mod sym { pub use super::sym_generated::*; }
    `);
    await Bun.write(join(src,"app/Cargo.toml"),'[package]\nname="app"\nedition="2024"\n[dependencies]\nrustc_span={path="../rustc_span"}');
    const rs=`use rustc_span::{Symbol as 標記,sym as icons};
pub fn other(x:標記)->標記 {if x==icons::cat {icons::other}else{x}}`;
    await Bun.write(file,rs);
    const idx=moduleIndex(src,out),dest=idx.target(file);
    const emit=(text:string)=>{
      const r=idx.resolver(file,dest,()=>undefined,true);
      return bodyModule(rustTokens(text,true),r.recordIndex!(),r);
    };
    expect(()=>emit(rs.replace("sym as icons","Symbol as icons"))).toThrow(SyntaxError);
    const ts=emit(rs);
    expect(ts).toContain("sym as icons");
    expect(ts).toContain("Symbol as 標記");
    await Bun.write(dest,ts);
    await idx.writePaths(new Map([[file,ts]]));
    const api=await import(dest);
    expect(api.other("貓🐈")).toBe("松樹🌲");
    expect(api.other("🍂")).toBe("🍂");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
