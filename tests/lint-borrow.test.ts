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
import {RawBorrowsViaReferences as Pass,RAW_BORROWS_VIA_REFERENCES as lint} from "./rustc_lint/src/raw_borrows_via_references";
import type {LateContext} from "./rustc_lint/src/raw_borrows_via_references.imports";
import {ExprTag,TyKind,Mutability,type ExprKind} from "rustc_hir/hir/@Borrow";
import {TypeTag,type Kind} from "rustc_middle/ty/@Ref";
import {BorrowKind} from "rustc_ast/ast/@BorrowKind";
class S{
 constructor(readonly n:number){}
 find_ancestor_inside_same_ctxt(){return mode===2?null:this;}
 find_ancestor_in_same_ctxt(){return this;}
 can_be_used_for_suggestions(){return mode!==3;}
 until(end:S){return new S(10*this.n+end.n);}
 shrink_to_hi(){shrinks++;return new S(this.n+1);}
}
class E{
 constructor(readonly kind:ExprKind,readonly span:S){}
 is_syntactic_place_expr(){return mode!==4;}
}
class T{constructor(readonly data:Kind){} kind(){return this.data;}}
const pass=new Pass();
let mode=0,queries=0,shrinks=0;
const base=new T({tag:TypeTag.Bool,referent:null,ref_mutbl:null});
const loc=new E({tag:ExprTag.Path,cast:null,addr:null},new S(2));
const ptr=new T({tag:TypeTag.RawPtr,referent:null,ref_mutbl:null});
const ref=new T({tag:TypeTag.Ref,referent:base,ref_mutbl:Mutability.Mut});
for(mode=0;mode<10;mode++){
 const exp=new E({tag:ExprTag.AddrOf,cast:null,addr:{kind:mode===5?BorrowKind.Raw:BorrowKind.Ref,mutbl:mode===7?Mutability.Not:Mutability.Mut,addr_of_exp:loc}},new S(1));
 const target={kind:mode===6?TyKind.Never:TyKind.Ptr,span:new S(3)};
 const expr=new E({tag:ExprTag.Cast,cast:{exp,target},addr:null},new S(4));
 const cx:LateContext={
   tcx:{interners:{intern_raw_ptr(b,m){if(b!==base||m!==Mutability.Mut)throw Error("wrong pointer");return ptr;}}},
   typeck_results(){return {expr_ty_opt(e){queries++;return e===exp?mode===8?null:ref:mode===1?base:mode===9?null:ptr;}};},
   emit_span_lint(key,span,d){const s=d.suggestion;console.log(mode,key===lint,span===expr.span,s.mutbl,s.tag===0?s.right!==null:null);}
 };
 pass.check_expr(cx,expr);
}
console.log(queries,shrinks);
`;

test("borrowed cast guards preserve span short-circuiting and compare interned pointer identities",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/raw_borrows_via_references.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-borrow-")),out=join(dir,"out");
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
      const changed=render(source.replace("BorrowKind::Ref","BorrowKind::Raw").replaceAll("addr_of_exp","pointee")
        .replaceAll("drop_cast","remove_ptr").replace("Allow,","Deny,"));
      expect(changed).toContain("BorrowKind.Raw");
      expect(changed).toContain("pointee.span.find_ancestor_in_same_ctxt");
      expect(changed).toContain("then_lazy(remove_ptr");
      expect(changed).toContain("Level.Deny");
      for(const [before,after] of [
        ["Ty::new_ptr","Ty::other"],["BorrowKind::Ref","BorrowKind::Missing"],[".find_ancestor_in_same_ctxt(",".missing("],
        ["is_some_and","is_some"],["addr_of_span.shrink_to_hi","unknown.shrink_to_hi"],["mutbl.ptr_str()","other.ptr_str()"]
      ])expect(render(source.replace(before,after))).toBeUndefined();
    }
    const cfg=join(out,"tsconfig.json");
    for(const path of ["rustc_ast/src/ast.BorrowKind.ts","rustc_hir/src/hir.Borrow.ts","rustc_middle/src/ty/mod.Ref.ts",
      "rustc_lint/src/raw_borrows_via_references.ts","rustc_lint/src/raw_borrows_via_references.imports.ts"]){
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
        "0 true true mut true","1 true true mut false","2 true true mut null","3 true true mut null",
        "7 true true const true","8 true true mut false","9 true true mut false","9 4",""
      ].join("\n"));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
