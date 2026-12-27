import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {rustTokens,hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {lintPass} from "../src/lint-pass";
import {buildProbe,auditProbe} from "./native-audit";

const caller=`
import {MultipleSupertraitUpcastable,MULTIPLE_SUPERTRAIT_UPCASTABLE} from "./rustc_lint/src/multiple_supertrait_upcastable";
import type {hir,LateContext} from "./rustc_lint/src/@multiple_supertrait_upcastable";
const pass=new MultipleSupertraitUpcastable();
const ident={name:"🦀"},span={shrink_to_lo(){return this;}},owner_id={to_def_id(){return {index:4};}};
const item:hir.Item={owner_id,span,kind:{Trait:{ident}}};
for(let n=1;n<=6;n++){
  let trace="",emitted=0;
  const cx:LateContext={
    tcx:{
      is_dyn_compatible(id){return n>1&&id.index===4;},
      explicit_super_clauses_of(id){
        if(id.index!==4)throw Error("owner");
        return {iter_identity_copied(){
          return Array.from({length:n},(_,i)=>({skip_norm_wip(){
            trace+="s"+i;
            return [{as_trait_clause(){return i===0?null:{def_id(){return {index:i};}};}},span] as const;
          }}));
        }};
      },
      is_lang_item(id,value){if(value!==1)throw Error("lang");trace+="l"+id.index;return id.index===1;},
      is_implicit_trait(id,value){if(value!==1)throw Error("bounds");trace+="i"+id.index;return id.index===2;},
      def_span(){return span;}
    },
    emit_span_lint(l,s,data){
      if(l.feature_gate!=="multiple_supertrait_upcastable"||l!==MULTIPLE_SUPERTRAIT_UPCASTABLE||s!==span||data.ident!==ident)throw Error("diagnostic");
      emitted++;
    }
  };
  pass.check_item(cx,{owner_id,span,kind:{tag:"Fn"}});
  pass.check_item(cx,item);
  console.log(n,trace,emitted);
}
`;

test("item checks resolve hygienic statics and visit each clause in order before consuming count",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/multiple_supertrait_upcastable.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-item-")),out=join(dir,"out");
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
      const cfg=join(out,"tsconfig.json");
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      const expected=["1  0","2 s0s1l1 0","3 s0s1l1s2l2i2 0","4 s0s1l1s2l2i2s3l3i3 0",
        "5 s0s1l1s2l2i2s3l3i3s4l4i4 1","6 s0s1l1s2l2i2s3l3i3s4l4i4s5l5i5 1"];
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(expected.join("\n")+"\n");
      }
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat");
      const changed=render(source.replaceAll("direct_super_traits_iter","bounds").replaceAll("pred","bound")
        .replace(".count() > 1",".count() > 7").replace("LangItem::MetaSized","LangItem::Sized"));
      expect(changed).toContain("bounds.length > 7");
      expect(changed).toContain("bound.def_id(), LangItem.Sized");
      for(const [before,after] of [
        ["check_item","check_expr"],["crate::diagnostics","crate::other"],[".count() > 1",".count() > -1"],
        ["Unnormalized::skip_norm_wip","Unnormalized::unknown"],["LangItem::MetaSized","LangItem::Unresolved"],
        ["IncludeSizedImplicitBounds::No","LangItem::Sized"],["clause.as_trait_clause()","clause.as_trait_clause(0)"],
        ["filter_map","filter"],["item.owner_id","item.missing"],["!cx.tcx.is_lang_item","!cx.tcx.missing"],
        ["LintContext","OtherTrait"],["if direct_super_traits_iter","let before = item.span; if direct_super_traits_iter"]
      ]){
        expect(source).toContain(before);
        expect(render(source.replace(before,after)),after).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);
