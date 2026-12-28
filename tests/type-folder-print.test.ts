import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {Display,Debug,Display_Binder,Display_Const,Display_OutlivesClause,Display_Placeholder,into_diag_arg_impls as diag} from "../output/rustc_type_ir/src/ir_print";
import {fmt,FnSig,TraitRef} from "../output/rustc_type_ir/src/ir_print.types";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_type_ir/src/ir_print";

test("formatter rules retain their registered types, method, bound and body",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-print-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    await index.writePaths(new Map([[file,ts]]),true);
    expect(readFileSync(join(out,rel+".types.ts"),"utf8")).toEqual(readFileSync(join(dir,rel+".types.ts"),"utf8"));
    const rename=run(source.replaceAll("define_display_via_print","display_with_dictionary").replaceAll("$ty","$kind"));
    expect(rename).toContain("function display_with_dictionary(...kind:");
    for(const [from,to] of [
      ["std::fmt","bad::fmt"],["::print_debug(self","::print(self"],["$ty:ident","$ty:path"],
      ["TraitRef, ExistentialTraitRef, PatternKind","TraitRef, TraitRef, PatternKind"],
      ["TraitRef, ExistentialTraitRef, PatternKind","TraitRef, Region, PatternKind"],
      ["I: IrPrint<Region<I>>","I: IrPrint<Const<I>>"],["self.skip_binder()","self.as_ref()"],
      ["self.to_string()","other.to_string()"],["{self:?}","{self}"],["self.as_str()","self.name()"],
      ["T: IntoDiagArg","T: Debug"],["use super::*;","use other::*;"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("one dictionary per concrete type preserves formatter failure and unsupported debug",()=>{
  const error={ok:false as const,error:Error("writer")};
  const printer={type:TraitRef as fmt.ty,print(){return error},print_debug(){return error}};
  const buf=new fmt.Text();
  expect(new Display(printer).fmt({},buf)).toBe(error);
  expect(new Debug(printer).fmt({},buf)).toBe(error);
  expect(new Display_Binder(printer).fmt({skip_binder(){return 1}},buf)).toBe(error);
  expect(new Display_Const(printer).fmt({},buf)).toBe(error);
  expect(new Display_OutlivesClause(printer).fmt({},buf)).toBe(error);
  expect(new Display_Placeholder(printer).fmt({},buf)).toBe(error);
  expect(()=>new Debug({...printer,type:FnSig}).fmt({},buf)).toThrow("missing IrPrint");
  expect(()=>new diag.implAliasConst().full_string({debug(){return error}})).toThrow("formatting error");
});

test("Native and JIT dispatch Display, Debug and all diagnostic conversions",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-print-aot-"));
  try{
    for(const suffix of [".ts",".types.ts"]){
      const r=auditProbe(dir,join(out,rel+suffix));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-print-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual([
        "display:印🦀 debug:印🦀 display:印🦀","display:印🦀 debug:印🦀 FnOnce",
        "display:印🦀 display:印🦀","missing Debug","..印🦀range:印🦀"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
