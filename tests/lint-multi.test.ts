import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {rustTokens,hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {lintPass} from "../src/lint-pass";
import {buildProbe,auditProbe} from "./native-audit";

const caller=String.raw`
import { DropTraitConstraints, DROP_BOUNDS, DYN_DROP } from "./rustc_lint/src/traits";
import { hir, ClauseTag, sym, type Span, type Clause, type LateContext } from "./rustc_lint/src/traits.imports";
import { LangItem } from "rustc_attr_ir/lang_items/@LangItem";
const pass=new DropTraitConstraints();
const span:Span={in_external_macro(m){return m===1;}};
function clause(opaque:boolean,id:number):Clause{
  return {kind(){return {skip_binder(){return id===-1?{tag:ClauseTag.Projection,value:null}:{tag:ClauseTag.Trait,value:{trait_ref:{def_id:id,self_ty(){return {is_opaque(){return opaque;}};}}}};}};}};
}
function bound(id:number|null){return {trait_ref:{trait_def_id(){return id;}},span};}
for(let i=0;i<3;i++){
  const cx:LateContext={
    sess(){return {source_map(){return i;}};},
    tcx:{
      explicit_clauses_of(){return {clauses:[[clause(true,0),span],[clause(false,1),span],[clause(false,-1),span],[clause(false,0),span]]};},
      def_span(){return span;},
      get_diagnostic_item(s){return s===sym.needs_drop&&i<2?0:null;},
      is_lang_item(id,kind){return kind===LangItem.Drop&&id===0;}
    },
    emit_span_lint(lint,loc,diag){console.log(i,lint===DROP_BOUNDS,lint===DYN_DROP,diag.tag,loc===span,diag.def_id,diag.clause!==null);}
  };
  pass.check_item(cx,{owner_id:0,span});
  pass.check_ty(cx,{hir_id:{owner:1},kind:{tag:hir.TyKind.Never,bounds:null,tagged:null}});
  pass.check_ty(cx,{hir_id:{owner:1},kind:{tag:hir.TyKind.TraitObject,bounds:[bound(null),bound(1),bound(0)],tagged:0}});
}
`;

test("bound visitors validate all callbacks, preserve shadowing and distinguish None from DefId zero",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/traits.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-bounds-")),out=join(dir,"out");
  try{
    let prev:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(prev)expect(ts).toBe(prev);
      prev=ts;
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat",r);
      const renamed=render(source.replaceAll("trait_predicate","predicate").replaceAll("bound.","trait_bound.")
        .replace("for bound in","for trait_bound in").replaceAll("LangItem::Drop","LangItem::Deref"));
      expect(renamed).toContain("predicate.trait_ref.def_id");
      expect(renamed).toContain("trait_bound.span");
      expect(renamed).toContain("LangItem.Deref");
      for(const [before,after] of [
        ["check_ty(","check_item("],["check_item(","check_expr("],["AmbigArg>)","Other>)"],
        ["explicit_clauses_of","missing"],["sym::needs_drop","sym::missing_symbol"],
        ["LangItem::Drop","LangItem::NoSuchLangItem"],["is_opaque","unknown_method"],["DYN_DROP, bound.span","DYN_DROP, ty.span"]
      ])expect(render(source.replace(before,after))).toBeUndefined();
    }
    const cfg=join(out,"tsconfig.json");
    for(const path of ["rustc_attr_ir/src/lang_items.LangItem.ts",
      "rustc_lint/src/traits.ts","rustc_lint/src/traits.imports.ts"]){
      const {causes,log}=auditProbe(dir,join(out,path),cfg);
      expect(causes,log).toBe(0);
    }
    const entry=join(out,"caller.ts");
    await Bun.write(entry,caller);
    const {probe,causes,log}=buildProbe(dir,entry,cfg);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe([
        "0 true false DropTraitConstraintsDiag true 0 true",
        "0 false true DropGlue true 0 false",""
      ].join("\n"));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
