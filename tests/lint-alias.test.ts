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

const caller=String.raw`
import {UnmarkedUncheckedTypeAliases,UNMARKED_UNCHECKED_TYPE_ALIASES} from "./rustc_lint/src/unmarked_unchecked_type_aliases";
import type {hir,crate} from "./rustc_lint/src/@unmarked_unchecked_type_aliases";
const pass=new UnmarkedUncheckedTypeAliases();
const record=UnmarkedUncheckedTypeAliases.lint_vec()[0],info=record.future_incompatible;
if(!info||!Object.isFrozen(info)||!("EditionSemanticsChange" in info.reason)||info.reason.EditionSemanticsChange.page_slug!=="checked-type-aliases")throw Error("missing edition");
let trace="";
class Span {constructor(readonly first?:Span){} shrink_to_lo(){trace+="s";return this.first??this;}}
const lo=new Span();
for(let n=0;n<=5;n++){
  trace="";let message="?";
  const span=new Span(lo);
  const item:hir.Item={
    kind:{tag:n===0?"Fn":"TyAlias"},span,
    owner_id:{to_def_id(){
      trace+="d";
      return {index:n,get_attrs(context){
        if(context!==cx.tcx)throw Error("wrong context");
        trace+="a";
        return [{tag:1},{tag:2},{tag:0,v0:{tag:99}},{tag:0,v0:n===2?191:3}];
      }};
    }}
  };
  const cx:crate.LateContext={
    tcx:{
      type_alias_is_checked(id){trace+="c";return id.index===1;},
      def_span(){trace+="p";return span;},
      sess:{source_map(){return {indentation_before(pos){
        if(pos!==lo)throw Error("position");
        trace+="i";return n===3?null:n===4?"\t":"🦀";
      }};}}
    },
    emit_span_lint(l,s,d){
      if(l!==UNMARKED_UNCHECKED_TYPE_ALIASES||s!==span||d.sugg!==lo)throw Error("diagnostic");
      trace+="e";message=d.padding;
    }
  };
  pass.check_item(cx,item);
  console.log(JSON.stringify([n,trace,message]));
}
`;

const shared=String.raw`
import {MultipleSupertraitUpcastable,MULTIPLE_SUPERTRAIT_UPCASTABLE} from "./rustc_lint/src/multiple_supertrait_upcastable";
import {UnmarkedUncheckedTypeAliases,UNMARKED_UNCHECKED_TYPE_ALIASES} from "./rustc_lint/src/unmarked_unchecked_type_aliases";
import type * as A from "./rustc_lint/src/@multiple_supertrait_upcastable";
import type * as B from "./rustc_lint/src/@unmarked_unchecked_type_aliases";
const pass=new MultipleSupertraitUpcastable(),alias=new UnmarkedUncheckedTypeAliases();
const ident={name:"🦀"};
const span={shrink_to_lo(){return this;}};
const owner_id={to_def_id(){return {index:4,get_attrs(){return [{tag:1 as const},{tag:0 as const,v0:190}];}};}};
const cx:A.LateContext&B.crate.LateContext={
  tcx:{
    type_alias_is_checked(){return false;},
    sess:{source_map(){return {indentation_before(){return "🦀";}};}},
    is_dyn_compatible(){return true;},
    explicit_super_clauses_of(id){if(id.index!==4)throw Error("bad owner");
      return {iter_identity_copied(){
        return Array.from({length:5},(_,i)=>({skip_norm_wip(){
          return [{as_trait_clause(){return i===0?null:{def_id(){return {index:i};}};}},span] as const;
        }}));
      }};
    },
    is_lang_item(id){return id.index===1;},
    is_implicit_trait(id){return id.index===2;},
    def_span(){return span;}
  },
  emit_span_lint(l,s,d){
    if("ident" in d){
      if(l!==MULTIPLE_SUPERTRAIT_UPCASTABLE||s!==span||d.ident!==ident)throw Error("ident");
    }else if(l!==UNMARKED_UNCHECKED_TYPE_ALIASES||d.sugg!==span||d.padding!=="🦀")throw Error("alias");
    console.log(l.name);
  }
};
for (const kind of [{Trait:{ident},tag:"Trait"},{TyAlias:[] as const,tag:"TyAlias"},{tag:"Fn"}]){
 const item={owner_id,span,kind};
 pass.check_item(cx,item);
 alias.check_item(cx,item);
}
console.log(UnmarkedUncheckedTypeAliases.lint_vec().length,MultipleSupertraitUpcastable.lint_vec().length);
`;

test("verified attribute queries preserve edition defaults, short circuiting and UTF-8 diagnostics",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/unmarked_unchecked_type_aliases.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-alias-")),out=join(dir,"out");
  try{
    let prev:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("import type { hir, crate, UnmarkedUncheckedTypeAlias }");
      expect(ts).toContain("check_item(cx: crate.LateContext, item: hir.Item)");
      expect(ts).toContain("record<UnmarkedUncheckedTypeAlias>");
      if(prev)expect(ts).toBe(prev);
      prev=ts;
      await Bun.write(target,ts);
      const tree=new Map([[file,ts]]);
      const sibling=join(root,"rustc_lint/src/multiple_supertrait_upcastable.rs");
      const input=readFileSync(sibling,"utf8"),dest=index.target(sibling);
      const other=translate(input,dest,index.resolver(sibling,dest,()=>undefined,true));
      expect(similarity(input,other)).toBeGreaterThanOrEqual(.6);
      await Bun.write(dest,other);
      tree.set(sibling,other);
      await index.writePaths(tree);
      const cfg=join(out,"tsconfig.json");
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      const expected=[[0,"","?"],[1,"dc","?"],[2,"dca","?"],[3,"dcaspie",""],[4,"dcaspie","\t"],[5,"dcaspie","🦀"]];
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trim().split("\n").map(line=>JSON.parse(line))).toEqual(expected);
      }
      // Use the same LateContext to visit both passes on the very same nodes.
      const combined=join(out,"combined.ts");
      await Bun.write(combined,shared);
      const joint=buildProbe(dir,combined,cfg);
      expect(joint.causes,joint.log).toBe(0);
      for(const cmd of [[process.execPath,combined],[joint.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("MULTIPLE_SUPERTRAIT_UPCASTABLE\nUNMARKED_UNCHECKED_TYPE_ALIASES\n1 1\n");
      }
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat");
      const changed=render(source.replaceAll("def_id =","id =").replaceAll("def_id)","id)").replaceAll("def_id,","id,")
        .replace("UncheckedTypeAlias)","AlwaysGca)"));
      expect(changed).toContain("find_attr(cx.tcx, id, AlwaysGca)");
      expect(changed).toContain("const AlwaysGca = 2;");
      for(const [before,after] of [
        ["LintContext as _","Other as _"],["type_alias_is_checked","ty_alias_is_checked"],
        ["UncheckedTypeAlias)","Unresolved)"],["UncheckedTypeAlias)","AllowInternalUnsafe)"],
        ["def_span(def_id)","def_span(item)"],["item.span.shrink_to_lo()","item.span.invalid()"],
        ["find_attr!(cx.tcx, def_id","find_attr!(cx.tcx, item"],["find_attr!(","other_macro!("],
        ["padding:","wrong_field:"],["unwrap_or_default()","unwrap_or_default(1)"],
        ["indentation_before(item_lo)","indentation_before(def_id)"],["TyAlias(..)","NotAType(..)"]
      ]){
        expect(source).toContain(before);
        expect(render(source.replace(before,after)),after).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);
