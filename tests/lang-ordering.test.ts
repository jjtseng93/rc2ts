import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {comparisonOrdering} from "../src/unit-enum";
import {auditProbe,buildProbe} from "./native-audit";

const attrs='#[repr(i8)] #[lang = "Ordering"]';
const body="Less=-1,Equal=0,Greater=1,";
test("comparison lang item requires a signed byte and the declared comparison results",()=>{
  const check=(head:string,variants=body)=>comparisonOrdering(rustTokens(head),rustTokens(variants));
  expect(check(attrs)).toBeTrue();
  expect(check(attrs,"Less=-1,Equal,Greater,")).toBeTrue();
  expect(check("#[repr(i8)]")).toBeFalse();
  expect(check('#[doc = "#[lang=Ordering]"]')).toBeFalse();
  expect(()=>check(attrs.replace("i8","i32"))).toThrow(SyntaxError);
  expect(()=>check(attrs,body.replace("-1","-2"))).toThrow(SyntaxError);
  expect(()=>check(attrs,body+"Unknown,")).toThrow(SyntaxError);
  expect(()=>check(attrs+attrs)).toThrow(SyntaxError);
});

test("core and std comparison imports share the native ordering across type and value users",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-lang-item-"));
  try{
    const sys=join(dir,"sys"),src=join(dir,"caller");
    const pkg=(name:string)=>'[package]\nname="'+name+'"\nedition="2024"\n';
    await Bun.write(join(sys,"std/Cargo.toml"),pkg("std")+'[dependencies]\ncore={path="../core"}\n');
    await Bun.write(join(sys,"core/Cargo.toml"),pkg("core"));
    await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::cmp;");
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod cmp { "+attrs+" pub enum Ordering {"+body+"} }");
    await Bun.write(join(src,"Cargo.toml"),pkg("caller"));
    await Bun.write(join(src,"src/lib.rs"),"pub mod compare;");
    const file=join(src,"src/compare.rs");
    const rs=`use std::cmp::Ordering;
pub fn compare_signed(is_less: bool) -> Ordering {
    if is_less { Ordering::Less } else { Ordering::Greater }
}
pub fn compare_equal(is_equal: bool) -> Ordering {
    if is_equal { Ordering::Equal } else { Ordering::Greater }
}
pub fn compare_three_way(is_less: bool, is_equal: bool) -> i8 {
    use core::cmp::Ordering;
    if is_less { Ordering::Less as i8 } else if is_equal { Ordering::Equal as i8 } else { Ordering::Greater as i8 }
}`;
    await Bun.write(file,rs);
    for(const arch of ["arm64","x64"]){
      const dest=join(dir,arch),index=moduleIndex(src,dest,hostCfg(arch,"linux"),undefined,sys);
      const target=index.target(file),cfg=join(dest,"tsconfig.json");
      const code=translate(rs,target,index.resolver(file,target,()=>undefined,true));
      expect(code).toContain('import { Ordering, type i8, type bool } from "@rc2ts/collections";');
      expect(code).toContain("Ordering.Less as i8");
      expect(similarity(rs,code)).toBeGreaterThanOrEqual(.60);
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const main=join(dest,"main.ts");
      await Bun.write(main,`import {compare_signed, compare_equal, compare_three_way} from "./src/compare";
import {Ordering} from "@rc2ts/collections";
const n: Ordering = compare_signed(true);
console.log(n,compare_equal(true),compare_three_way(false,false),compare_three_way(true,false),compare_three_way(false,true));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,log,causes}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:dest});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("-1 0 1 -1 0\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
