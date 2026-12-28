import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {Location} from "../src/host-api";
import {newtype_index} from "../src/collections";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";
import {try_report_placeholder_relation as report} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/placeholder_relation";
import {ty,type Span,type Region,type Failure,type NiceRegionError,RePlaceholder,type DefId,type DefIndex,type CrateNum,RegionResolutionError,SubregionOrigin,RegionKind} from "../output/rustc_trait_selection/src/error_reporting/infer/nice_region_error/placeholder_relation.api";
import {type Diagnostic} from "../output/rustc_trait_selection/src/diagnostics.variant_derive";
import {PlaceholderRelationLfNotSatisfied as Cases} from "../output/rustc_trait_selection/src/diagnostics.variants";
import type {DiagCtxtHandle,Level} from "../output/rustc_errors/src/diagnostic.state_api";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const base="rustc_trait_selection/src/",id=base+"error_reporting/infer/nice_region_error/placeholder_relation";
const read=(f:string)=>readFileSync(f,"utf8"),file=join(compiler,id+".rs"),source=read(file);
const code=read(join(output,id+".ts"));
const span={} as Span,sub_span={} as Span,sup_span={} as Span;
const dcx={} as DiagCtxtHandle<unknown>,level={} as Level,at=Location.caller("甲🦀.rs",15,1);
const index=newtype_index<DefIndex>(0xffff_ff00),krate=newtype_index<CrateNum>(0xffff_ff00).ZERO;
function named(n:number):Region{
  return [{kind:RePlaceholder,bound:{kind:{tag:ty.BoundRegionKind.Named,def_id:{krate,index:index.new(n)}}}}];
}
const anon:Region=[{kind:RePlaceholder,bound:{kind:{tag:ty.BoundRegionKind.Anon,def_id:null}}}];
const closure:Region=[{kind:RePlaceholder,bound:{kind:{tag:ty.BoundRegionKind.ClosureEnv,def_id:null}}}];
const print:Region=[{kind:RePlaceholder,bound:{kind:{tag:ty.BoundRegionKind.NamedForPrinting,name:"'🚀"}}}];
const logs:string[]=[];
const tcx={
  def_span(id:DefId){logs.push("span"+id.index);return id.index===0?sub_span:sup_span;},
  item_name(id:DefId){logs.push("name"+id.index);return id.index===0?"'甲":"'乙";},
  dcx(){return this;},
  create_err(diag:Diagnostic){logs.push("emit"+diag.tag);return diag.into_diag(dcx,level,at);},
};
function check(error:Failure|null){
  const receiver:NiceRegionError<unknown>={error,tcx:()=>tcx};
  return report(receiver)?.diag;
}
function relation(sub:Region,sup:Region){
  return check({kind:RegionResolutionError.ConcreteFailure,origin:{kind:SubregionOrigin.RelateRegionParamBound,span},sub,sup});
}
test("region errors distinguish named, unnamed, inapplicable and printing-only inputs",()=>{
  expect(check(null)).toBeUndefined();
  expect(check({kind:RegionResolutionError.SubSupConflict})).toBeUndefined();
  expect(check({kind:RegionResolutionError.ConcreteFailure,origin:{kind:SubregionOrigin.Reborrow},sub:anon,sup:anon})).toBeUndefined();
  expect(relation(named(0),[{kind:RegionKind.ReStatic,bound:null}])).toBeUndefined();
  expect(logs).toEqual([]);
  const both=relation(named(0),named(1))!;
  expect(logs).toEqual(["span0","name0","span1","name1","emit0"]);
  expect(both.span.primary_spans[0]).toBe(span);
  expect(both.children[0].span.primary_spans[0]).toBe(sub_span);
  expect(both.children[1].span.primary_spans[0]).toBe(sup_span);
  expect(both.children[2].messages[0][0]).toEqual({inline:expect.stringContaining("#100013")});
  expect(both.args.get("sub_symbol")).toBe("'甲");
  expect(both.args.get("sup_symbol")).toBe("'乙");
  expect(relation(anon,closure)!.children.length).toBe(1);
  expect(relation(named(1),anon)!.args.size).toBe(0);
  expect(()=>relation(anon,print)).toThrow("only used for pretty printing");
  expect(()=>relation(print,anon)).toThrow("only used for pretty printing");
});
test("all derived span-note combinations preserve message arguments",()=>{
  const fields={span,sub_span,sup_span,note:null};
  const a=Cases.HasSub({...fields,sub_symbol:"'界"}).into_diag(dcx,level,at).diag!;
  const b=Cases.HasSup({...fields,sup_symbol:"'人"}).into_diag(dcx,level,at).diag!;
  const c=Cases.HasNone(fields).into_diag(dcx,level,at).diag!;
  expect(a.args.get("sub_symbol")).toBe("'界");
  expect(b.args.get("sup_symbol")).toBe("'人");
  expect(c.args.size).toBe(0);
  expect(a.children[0].messages[0][0]).toEqual({inline:expect.stringContaining("{$sub_symbol}")});
  expect(b.children[1].messages[0][0]).toEqual({inline:expect.stringContaining("{$sup_symbol}")});
  expect(c.children[0].messages[0][0]).toEqual({inline:"the lifetime defined here..."});
  if(false){
    // @ts-expect-error named variants require their symbol
    Cases.HasBoth(fields);
    // @ts-expect-error DefIndex and CrateNum are distinct
    tcx.def_span({index:krate,krate});
  }
});
test("caller and enum are scored separately and run with the actual diagnostic builder",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-relation-aot-"));
  try{
    const full=read(join(compiler,base+"diagnostics.rs"));
    const start=full.indexOf("pub(crate) enum PlaceholderRelationLfNotSatisfied");
    const def=full.slice(start,full.indexOf("\n}",start)+2);
    expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
    expect(similarity(def,read(join(output,base+"diagnostics.variants.ts")))).toBeGreaterThanOrEqual(.6);
    for(const part of [id,id+".api",base+"diagnostics.variants",base+"diagnostics.variant_derive"])
      expect(auditProbe(work,join(output,part+".ts")).causes).toBe(0);
    const caller=join(import.meta.dir,"placeholder-relation-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    for(const argv of [[process.execPath,caller],[native.probe]]){
      const p=Bun.spawnSync(argv);
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString()).toBe("3\n1\nundefined\n");
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);
test("typed matches validate capture order and all field names",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-relation-"));
  try{
    const dep=join(work,"tracing");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.44"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,join(work,arch),hostCfg(arch),await deriveRegistration(work),"../rust/library",[dep],
        undefined,undefined,undefined,sourceOptions(["--compiler-targets"]).targets);
      const dest=db.target(file),resolver=db.resolver(file,dest,()=>undefined,true);
      const render=(s:string)=>translate(s,dest,resolver);
      expect(code).toEndWith(render(source));
      expect(render(source.replaceAll("def_id","binding").replaceAll("only used for pretty printing","🧭 測試"))).toContain("🧭 測試");
      if(arch==="x64")continue;
      for(const [a,b] of [["kind: sub_name","kind: sup_name"],["item_name(def_id)","def_span(def_id)"],
        ["HasBoth","HasNone"],["ClosureEnv","Named"],["note: ()","other: ()"],["create_err","create_warn"]]){
        expect(source.replace(a,b)).not.toBe(source);
        expect(()=>render(source.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);
