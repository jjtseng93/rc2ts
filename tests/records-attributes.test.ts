import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,relative,resolve} from "node:path";
import {tmpdir} from "node:os";
import {parts,type Row} from "../src/item-syntax";
import {moduleIndex} from "../src/modules";
import {groupEnd,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {constantImplementation} from "../src/trait-constants";
import {ThinVec} from "../src/collections";
import {TraitProjections} from "../src/trait-projections";
import {translate} from "../src/translate";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import {Target} from "../output/rustc_attr_ir/src/target.Target";
import {OnDuplicate} from "../output/rustc_attr_parsing/src/attributes/mod.NoArgsAttributeParser";
import {MayDangleParser,ComptimeParser,AlwaysGcaParser,UncheckedTypeAliasParser} from "../output/rustc_attr_parsing/src/attributes/semantics";
import {NoImplicitPreludeParser as parser} from "../output/rustc_attr_parsing/src/attributes/no_implicit_prelude";
import {AttributeStability} from "../output/rustc_feature/src/builtin_attrs";
import type {Span} from "../output/rustc_span/src/span_encoding.types";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),src=join(root,"compiler");
const path="rustc_attr_parsing/src/attributes/no_implicit_prelude.rs";
const read=(file:string)=>readFileSync(join(src,file),"utf8");

function variants(file:string,name:string){
  const tokens=rustTokens(read(file));
  const start=tokens.findIndex((v,i)=>v==="enum"&&tokens[i+1]===name);
  expect(start).toBeGreaterThan(0);
  const open=tokens.indexOf("{",start);
  return parts(tokens.slice(open+1,groupEnd(tokens,open)-1));
}

test("constructor tags use original declaration indices across skipped variants",()=>{
  const span={} as Span;
  const actual=variants("rustc_attr_ir/src/data_structures.rs","AttributeKind");
  const selected:string[]=[];
  const enums=new Set(["InlineAttr","InstructionSetAttr","InstrumentFnAttr","CoverageAttrKind","RustcAbiAttrKind",
    "UsedBy","Linkage","WindowsSubsystemKind","RustcAssertVarianceKind","Transparency","UnrollAttr","CollapseMacroDebuginfo"]);
  const vectors=new Set(["Symbol","DebugVisualizer","RustcDumpLayoutKind","RustcShowSpansKind","UnstableRemovedFeature"]);
  const records=new Set(["Align","Path","Ident","DefaultBodyStability","PartialConstStability","Stability","Span","MacroUseArgs"]);
  const optionalBoxes=new Set(["Directive","RustcAutodiff"]);
  const optionalPairs=new Set(["MirDialect","MirPhase"]);
  function supported(name:string){
    const boxed=/^Option<Box<(\w+)>>$/.exec(name);
    if(boxed)return optionalBoxes.has(boxed[1]);
    const pair=/^Option<\((\w+),Span\)>$/.exec(name);
    if(pair)return optionalPairs.has(pair[1]);
    if(name==="ThinVec<(Symbol,Span)>")return true;
    const inner=name.replace(/^Option<(\w+)>$/,"$1");
    const element=/^ThinVec<(\w+)>$/.exec(inner);
    if(element)return vectors.has(element[1]);
    return enums.has(inner)||records.has(inner)||inner==="Symbol"||inner==="bool";
  }
  for(const [index,entry] of actual.entries()){
    const named=entry[1]==="{",key=entry[0];
    const payload=parts(entry.slice(2,-1));
    const names=payload.map(f=>f.slice(named?2:0).join(""));
    if(entry.length!==1&&(!["(","{"].includes(entry[1])||!names.length||names.length>2||
       !names.every(supported)))continue;
    selected.push(key);
    const value=AttributeKind[key as keyof typeof AttributeKind];
    if(!names.length){
      expect<unknown>(value).toBe(index);
      continue;
    }
    const args=names.map(n=>n.startsWith("ThinVec<")?new ThinVec():n==="Span"?span:n==="Symbol"?"參數🍊":n==="bool"?true:enums.has(n)?0:records.has(n)?{}:null);
    const values=named?[Object.fromEntries(payload.map((r,i)=>[r[0],args[i]]))]:args;
    expect(typeof value,key).toBe("function");
    const record=Reflect.apply(value as Function,undefined,values) as {tag:number;v0:unknown;v1?:unknown};
    expect(record.tag).toBe(index);
    expect(record.v0).toBe(values[0]);
    expect(record.v1).toBe(values[1]);
  }
  expect(Object.keys(AttributeKind)).toEqual(selected);
});

test("every allowed target matches the upstream policy, payload and order",()=>{
  const span={} as Span;
  expect(parser.PATH).toEqual(["no_implicit_prelude"]);
  expect(parser.ON_DUPLICATE).toBe(OnDuplicate.Warn);
  expect(parser.SAFETY).toBe("Normal");
  expect(parser.STABILITY).toBe(AttributeStability.Stable);
  expect(parser.CREATE(span)).toBe(AttributeKind.NoImplicitPrelude);
  const tokens=rustTokens(read(path));
  const start=tokens.indexOf("[",tokens.indexOf("AllowList"));
  const cases=parts(tokens.slice(start+1,groupEnd(tokens,start)-1));
  const names=variants("rustc_attr_ir/src/target.rs","Target").map(r=>r[0]);
  expect(Object.keys(Target)).toEqual(names);
  function flag(row:Row){
    expect(row[2]).toBe(":");
    expect(["true","false"]).toContain(row[3]);
    return {[row[1]]:row[3]==="true"};
  }
  const expected=cases.map(row=>{
    const target=row.slice(2,-1),tag=names.indexOf(target[2]);
    expect(tag).toBeGreaterThanOrEqual(0);
    if(target.length===3)return {[row[0]]:tag};
    if(target[3]==="{")return {[row[0]]:{tag,v0:flag(target.slice(3))}};
    const child=target.slice(4,-1),key=child[2];
    const v0=child.length===3?key:{[key]:flag(child.slice(3))};
    return {[row[0]]:{tag,v0}};
  });
  expect<unknown>(parser.ALLOWED_TARGETS).toEqual({AllowList:expected});
});

test("glob imports keep the checked symbol, gate, target and constructor for each implementation",()=>{
  const span={} as Span;
  const entries=[
    [MayDangleParser,"may_dangle","dropck_eyepatch",[Target.TypeParam,Target.LifetimeParam],AttributeKind.MayDangle(span)],
    [ComptimeParser,"rustc_comptime","rustc_attrs",[Target.Method("Inherent"),Target.Fn,Target.Impl({of_trait:false})],AttributeKind.RustcComptime(span)],
    [AlwaysGcaParser,"rustc_always_gca","gca_min_const_items",[Target.AssocConst("Trait")],AttributeKind.AlwaysGca],
    [UncheckedTypeAliasParser,"rustc_unchecked_type_alias","marked_unchecked_type_aliases",[Target.TyAlias],AttributeKind.UncheckedTypeAlias],
  ] as const;
  for(const [item,symbol,gate,targets,expected] of entries){
    expect<unknown>(item.PATH).toEqual([symbol]);
    expect(item.ON_DUPLICATE).toBe(OnDuplicate.Error);
    expect(item.SAFETY).toBe("Normal");
    expect(item.STABILITY).toEqual(AttributeStability.Unstable(gate,[]));
    expect<unknown>(item.ALLOWED_TARGETS).toEqual({AllowList:targets.map(Allow=>({Allow}))});
    expect<unknown>(item.CREATE(span)).toEqual(expected);
  }
});

test("all related trait and constructor projections pass independently with imports",async()=>{
  const out=mkdtempSync(join(tmpdir(),"rc2ts-attr-"));
  try{
    const index=moduleIndex(src,out,undefined,undefined,undefined,[],undefined,undefined,new Map([["CFG_RELEASE","測試🍊"]]));
    const file=join(src,path),dest=index.target(file);
    const readOutput=(input:string)=>{
      try{return readFileSync(join(root,"output",relative(src,input).replace(/\.rs$/,".ts")),"utf8");}
      catch{return undefined;}
    };
    const resolver=index.resolver(file,dest,readOutput,true);
    const ctx=resolver.recordIndex!(),impl=constantImplementation(ctx.scope,ctx.scope.source().implementations[0])!;
    const graph=new TraitProjections(ctx);
    graph.trait(impl.trait);
    const ts=translate(read(path),dest,resolver);
    expect(similarity(read(path),ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("tidy-alphabetical-start\n        Allow(Target.Crate)");
    expect(ts).toContain("Warn(Target.While),\n        // tidy-alphabetical-end");
    const disk=(file:string)=>readFileSync(join(root,"output",file),"utf8").replace(/^\/\/ Generated by rc2ts\.\n/,"");
    expect(disk(path.replace(/\.rs$/,".ts"))).toBe(ts);
    for(const part of graph.result()){
      expect(similarity(part.source,part.ts),part.spec).toBeGreaterThanOrEqual(.6);
      expect(disk(relative(src,part.scope.file).replace(/\.rs$/,"."+part.key+".ts"))).toBe(part.ts);
    }
    const sibling=path.replace("no_implicit_prelude","semantics"),siblingFile=join(src,sibling);
    const target=index.target(siblingFile),module=index.resolver(siblingFile,target,readOutput,true);
    const rs=read(sibling),generated=translate(rs,target,module);
    expect(similarity(rs,generated)).toBeGreaterThanOrEqual(.6);
    expect(disk(sibling.replace(/\.rs$/,".ts"))).toBe(generated);
    expect(generated).toContain('import { Target } from "rustc_attr_ir/target";');
    expect(generated).toContain('import type { Span, Symbol, AllowedTargets } from "./@semantics";');
    expect(generated).toContain('readonly PATH: readonly [Symbol]');
    expect(disk("rustc_attr_parsing/src/attributes/@semantics.d.ts")).toContain('export type { AllowedTargets } from "../target_checking.AllowedTargets";');
    expect(()=>translate(rs.replace("unstable!(rustc_attrs)","unstable!(unknown_gate_for_test)"),target,module)).toThrow("method assertion");
    expect(()=>translate(rs.replace("Target::TypeParam","AttributeKind::AlwaysGca"),target,module)).toThrow("incompatible variant");
    expect(()=>translate(rs.replace("AttributeKind::MayDangle","AttributeKind::AlwaysGca"),target,module)).toThrow("constructor pointer");
    expect(()=>translate(rs.replace("MethodKind::Inherent","AssocCtxt::Trait"),target,module)).toThrow("incompatible variant");
    const bad=(from:string,to:string)=>()=>translate(read(path).replace(from,to),dest,resolver);
    expect(bad("Target::Crate","AttributeKind::Coroutine")).toThrow("incompatible variant");
    expect(bad("Target::Crate","Target::Method")).toThrow();
    expect(bad("AttributeKind::NoImplicitPrelude","AttributeKind::Splat")).toThrow("constructor pointer");
    expect(bad("of_trait: false","body: false")).toThrow();
    expect(bad("sym::no_implicit_prelude","sym::unknown_symbol_for_test")).toThrow();
    expect(bad("AttributeStability::Stable","unstable!(unknown_gate_for_test)")).toThrow("method assertion");
  }finally{rmSync(out,{recursive:true,force:true});}
},60_000);

test("the compiled consumer sees identical defaults and constructed payloads",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-attributes-aot-"));
  try{
    const entry="tests/records-attributes-aot.ts",jit=Bun.spawnSync([process.execPath,entry],{cwd:root});
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const aot=Bun.spawnSync([probe],{cwd:root});
    expect(aot.exitCode,aot.stderr.toString()).toBe(0);
    expect(aot.stdout.toString()).toBe(jit.stdout.toString());
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
