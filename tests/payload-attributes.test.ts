import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe} from "./native-audit";

test("derive helpers on items, fields and variants keep named options, lists and constant imports",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-helpers-"));
  const src=join(tmp,"input"),dest=join(tmp,"out"),file=join(src,"app/src/lib.rs");
  const data=`use helpers::Report;
use codes::MISSING;
#[derive(Report)]
#[message("編譯失敗 🦀", code = MISSING, style = "verbose",)]
pub struct ParseDiagnostic {
    #[suggestion("新增", code("{", r#"}"#), applicability = "machine-applicable",)]
    pub insertion_offset: u32,
    #[part(code = ",")]
    pub replacement_offset: u32,
}

#[derive(Report)]
pub enum SuggestedReplacement {
    #[message("未完成的字串", code = MISSING)]
    UnterminatedStringLiteral,
    #[suggestion("補齊括號", style = "short", code = ")")]
    MismatchedClosingDelimiter,
    MissingLifetimeSpecifier,
    UnexpectedOperator,
    InvalidNumericSeparator,
    UnsupportedUnicodeEscape,
}`;
  try{
    const pkg=(name:string)=>'[package]\nname="'+name+'"\nedition="2024"\n';
    await Bun.write(join(src,"helpers/Cargo.toml"),pkg("helpers")+'[lib]\nproc-macro=true');
    await Bun.write(join(src,"helpers/src/lib.rs"),'#[proc_macro_derive(Report, attributes(message,suggestion,part))] pub fn report() {}');
    await Bun.write(join(src,"codes/Cargo.toml"),pkg("codes"));
    await Bun.write(join(src,"codes/src/lib.rs"),'pub const MISSING: u32 = 1;');
    await Bun.write(join(src,"app/Cargo.toml"),pkg("app")+'[dependencies]\nhelpers={path="../helpers"}\ncodes={path="../codes"}');
    await Bun.write(file,data);
    const m=moduleIndex(src,dest),target=m.target(file);
    const render=(rs:string)=>translate(rs,target,m.resolver(file,target,()=>undefined,true));
    const ts=render(data);
    expect(similarity(data,ts)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain('import type { MISSING } from "codes::MISSING";');
    expect(ts).toContain('// #[message("編譯失敗 🦀",code=MISSING,style="verbose",)]');
    expect(ts).toContain('// #[suggestion("新增",code("{",r#"}"#),applicability="machine-applicable",)]');
    expect(ts).toContain('// #[message("未完成的字串",code=MISSING)]');
    expect(new Bun.Transpiler({loader:"ts"}).scan(ts).imports).toEqual([]);
    await m.writePaths(new Map([[file,ts]]));
    await Bun.write(target,ts);
    expect(auditProbe(tmp,target,join(dest,"tsconfig.json")).causes).toBe(0);
    expect(()=>render(data.replace("part(","unknown("))).toThrow("未由目前 derive");
    expect(()=>render(data.replace('code = ","','code = OTHER'))).toThrow("缺少屬性常數匯入");
    expect(()=>render(data.replace('style = "short"','code = "("'))).toThrow("重複屬性參數");
    expect(()=>render(data.replace('code("{"','code(call()'))).toThrow("屬性字串");
    expect(()=>render(data.replace('code = ","','code = include_str!("hint")'))).toThrow();
  }finally{rmSync(tmp,{recursive:true,force:true});}
},20000);
