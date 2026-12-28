import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {termQuery} from "../src/query-terms";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {auditProbe,buildProbe} from "./native-audit";
import {fmt_debug,InferredIndex,type VarianceTerm} from "../output/rustc_hir_analysis/src/variance/terms";
import {Variance} from "../output/rustc_type_ir/src/lib.Variance";
import {LocalDefIdMap} from "../src/collections";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const query="rustc_hir_analysis/src/variance/terms",projection="rustc_type_ir/src/lib.Variance";

test("fallible recursive Debug stops at the first failed write in every nested position",()=>{
  const tree:VarianceTerm={TransformTerm:[{TransformTerm:[{ConstantTerm:Variance.Bivariant},{ConstantTerm:Variance.Invariant}]},
    {TransformTerm:[{ConstantTerm:Variance.Contravariant},{InferredTerm:InferredIndex(43)}]}]};
  const parts=["(","(","*"," × ","o",")"," × ","(","-"," × ","[","43","]",")",")"];
  for(let n=1;n<=parts.length+1;n++){
    const error=Error("failed"),passed:string[]=[];
    const result=fmt_debug(tree,{write_str(text){
      passed.push(text);
      return passed.length===n?{ok:false,error}:{ok:true,value:undefined};
    }});
    expect(result.ok).toBe(n>parts.length);
    if(!result.ok)expect(result.error).toBe(error);
    expect(passed).toEqual(parts.slice(0,n));
  }
  const map=new LocalDefIdMap<number>();
  expect(map.insert({local_def_index:1},0)).toBeNull();
  expect(map.insert({local_def_index:1},17)).toBe(0);
  expect(map.get({local_def_index:1})).toBe(17);
});

test("arena allocation, local constructors, zero generic counts and language filters in JIT and AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-terms-"));
  try{
    const entry=join(output,query+".ts");
    expect(similarity(readFileSync(join(compiler,query+".rs"),"utf8"),readFileSync(entry,"utf8"))).toBeGreaterThanOrEqual(.6);
    for(const f of [entry,join(output,projection+".ts")])expect(auditProbe(dir,f).causes).toBe(0);
    const caller=join(import.meta.dir,"query-terms-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("enum cases, getter names, item kinds and builder locals follow both configured sources",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-term-inputs-"));
  try{
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const {targets}=sourceOptions(["--compiler-targets"]);
    const file=join(compiler,query+".rs"),source=readFileSync(file,"utf8");
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const index=moduleIndex(compiler,out,hostCfg(arch),undefined,"../rust/library",[dep],undefined,undefined,undefined,targets);
      const r=index.resolver(file,index.target(file),()=>undefined,true);
      const render=(rs:string)=>{
        const code=termQuery(rustTokens(rs,true),r.recordIndex);
        if(!code)throw SyntaxError("unsupported terms");
        return code;
      };
      const code=render(source);
      expect(similarity(source,code)).toBeGreaterThanOrEqual(.60);
      const changed=render(source.replaceAll("terms_cx","state").replaceAll("add_inferreds_for_item","insert_item")
        .replace("ty::Invariant","ty::Contravariant").replace("DefKind::Enum","DefKind::Mod"));
      expect(changed).toContain("insert_item(state, def_id)");
      expect(changed).toContain("ty.Variance.Contravariant");
      expect(changed).toContain('case "Mod":');
      for(const [from,to] of [["DefKind::Fn","DefKind::Unknown"],["ty::Covariant","ty::Missing"],
        ["phantom_data()","not_in_table()"],["start + count","start - count"],[".as_local()?"," .as_local()"],
        ["tracing::debug","not_tracing::debug"],[".alloc(",".copy("],["{v2:?}","{v1:?}"]]){
        expect(()=>render(source.replace(from,to))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
