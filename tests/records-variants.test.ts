import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {variantMap,variantPatterns} from "../src/variant-map";
import {buildProbe} from "./native-audit";

test("data enum projections retain transitive Rust types, grouped imports and ignored payloads",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-variants-")),compiler=join(import.meta.dir,"../compiler");
  try{
    const out=join(dir,"out"),idx=moduleIndex(compiler,out);
    const file=join(compiler,"rustc_mir_transform/src/remove_place_mention.rs"),entry=idx.target(file);
    const ctx=idx.resolver(file,entry,()=>undefined,true).recordIndex!();
    const binding=ctx.scope.find(["StatementKind"])!,model=variantMap(ctx,binding);
    expect(similarity(model.source,model.ts)).toBeGreaterThanOrEqual(.6);
    expect(model.conditions.size).toBe(13);
    expect(model.ts).toContain('import { Const, Local, UserTypeProjection } from "types/rustc_middle/mir";');
    expect(model.ts).toContain('import * as ty from "types/rustc_middle/ty";');
    expect(model.ts).toContain("ty.Variance");
    expect(model.ts).toContain("ty.Const<$tcx>");
    expect(model.ts).toContain("SetDiscriminant: { place: Box<Place<$tcx>>, variant_index: VariantIdx }");
    expect(model.ts).toContain("Assign: [Box<Pair<Place<$tcx>, Rvalue<$tcx>>>]");
    expect(model.ts).toContain("UnaryOp: [EnumPair<UnOp, Operand<$tcx>>]");
    expect(model.ts).toContain("projection: Readonly<List<PlaceElem<$tcx>>>");
    expect(model.ts).not.toContain("TerminatorKind");
    expect(model.source).not.toContain("TerminatorKind");
    const patterns=(rs:string)=>variantPatterns(ctx.scope,model,rustTokens(rs));
    const selected=patterns("StatementKind::PlaceMention(..) | StatementKind::Nop | StatementKind::SetDiscriminant { .. }");
    expect(selected.map(p=>p.name)).toEqual(["PlaceMention","Nop","SetDiscriminant"]);
    for(const fail of ["StatementKind::Missing","StatementKind::PlaceMention","StatementKind::Nop(..)",
      "StatementKind::SetDiscriminant(..)","StatementKind::Nop | StatementKind::Nop",
      "StatementKind::PlaceMention(x)","StatementKind::Nop if enabled","StatementKind::Nop |","TerminatorKind::Return"]){
      expect(()=>patterns(fail),fail).toThrow();
    }
    const spec=ctx.provide(binding.owner,"variants",model.ts,"@/rustc_middle/mir/syntax");
    const code=`import { StatementKind } from "${spec}";
import { matchTag } from "@rc2ts/compat";
function retain(kind:StatementKind<unknown>){
  return matchTag(kind,[${selected.map(p=>p.prefix+"."+p.name).join(",")}],false,true);
}
console.log(retain({tag:"Nop"}),retain({tag:"ConstEvalCounter"}));
`;
    await Bun.write(entry,code);
    await idx.writePaths(new Map([[file,code]]));
    const config=join(out,"tsconfig.json");
    const paths=JSON.parse(readFileSync(config,"utf8")).compilerOptions.paths;
    const ty=readFileSync(join(out,paths["types/rustc_middle/ty"][0]),"utf8");
    expect(ty).toContain('export type { Variance } from "enum:rustc_type_ir::Variance"');
    expect(ty).toContain('export type { Const } from "type:rustc_middle::ty::consts::Const"');
    const {probe,causes,log}=buildProbe(dir,entry,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("false true\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("payload types preserve generic arguments, aliases and Unicode fields and reject ambiguous shapes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cases-")),compiler=join(dir,"compiler");
  const file=join(compiler,"event/src/lib.rs");
  try{
    await Bun.write(join(compiler,"event/Cargo.toml"),'[package]\nname="event"\nedition="2021"\n');
    await Bun.write(join(compiler,"event/src/defs.rs"),"pub struct Label { pub code:u8 }");
    const render=async(source:string)=>{
      await Bun.write(file,source);
      const idx=moduleIndex(compiler,join(dir,"out"));
      const ctx=idx.resolver(file,idx.target(file),()=>undefined,true).recordIndex!();
      return variantMap(ctx,ctx.scope.find(["Event"])!);
    };
    const source=`mod defs;
use defs::Label as Name;
pub type Flags<T> = Option<(Name, T)>;
pub enum Event<T> { Empty, 值(T), Change(T,Flags<T>), Record { 名稱:Name, data:T } }
`;
    const model=await render(source);
    expect(model.ts).toContain('import { Label as Name } from "types/event/defs"');
    expect(model.ts).toContain("export type Flags<T> = Option<[Name, T]>;");
    expect(model.ts).toContain("Change: [T, Flags<T>]");
    expect(model.ts).toContain("Record: { 名稱: Name, data: T }");
    expect(model.conditions.get("值")).toBe("tuple");
    for(const [name,text] of [["Flags<T>)","Flags<T,T>)"],["名稱:Name","tag:Name"],["值(T)","值(&mut T)"],
      ["值(T)","值(Missing)"],["pub enum Event","#[custom] pub enum Event"],["Empty","Empty = 4"]]){
      await expect(render(source.replace(name,text))).rejects.toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
