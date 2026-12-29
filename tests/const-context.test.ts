import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {ConstCx,rustc_allow_const_fn_unstable,is_fn_or_trait_safe_to_expose_on_stable,type Qualif} from "../output/rustc_const_eval/src/check_consts/mod";
import {hir,type AdtDef} from "../output/rustc_const_eval/src/check_consts/mod.api";
import {Stability} from "./live-drops-aot";
import {fixture,ClosurePolicy,run} from "./const-context-aot";

test("check context validates its child modules, named trait export and dispatch",async()=>{
    await verifyPass({file:"rustc_const_eval/src/check_consts/mod.rs"},(source,gen)=>{
        const ts=gen(source.replaceAll("is_fn_or_trait_safe_to_expose_on_stable","is_stable")
            .replaceAll("feature_gate","閘門").replaceAll("trait_id","parent").replace("Information","資訊🦀"));
        expect(ts).toContain("includes(閘門)");
        expect(ts).toContain("is_stable(tcx,parent)");
        expect(ts).toContain("資訊🦀");
        expect(ts).toContain('export type {Qualif} from "./@qualifs"');
        for(const [from,to] of [
            ["pub use self::qualifs::Qualif;","use self::qualifs::Qualif;"],["pub mod qualifs;","mod qualifs;"],
            ["pub mod check;","pub mod other;"],["mod ops;","mod ops {}"],["mod resolver;",""],
            ["args.as_closure().sig()","args.sig()"],["self.tcx.asyncness","self.tcx.safety"],
            ["self.const_kind.expect","self.const_kind.unwrap_or"],[".skip_norm_wip()",""],
            ["&& tcx.is_const_trait","|| tcx.is_const_trait"],["syms.contains","syms.starts_with"],
        ]){
            const mutated=source.replace(from,to);
            expect(mutated).not.toBe(source);
            expect(()=>gen(mutated)).toThrow();
        }
    },"../rust/library");
},240_000);

test("kind payloads, context forwarding and trait method signatures survive re-export",()=>{
    const {tcx,body,local}=fixture();
    const cx=ConstCx.new(tcx,body);
    expect(cx.def_id()).toBe(local);
    expect(cx.dcx()).toBe(tcx.diagnostic);
    expect(cx["is_async"]()).toBe(true);
    expect(tcx.calls).toEqual(["asyncness"]);
    for(const kind of [
        {tag:hir.ConstContext.Static,mutability:"Mut"},
        {tag:hir.ConstContext.Const,allow_const_fn_promotion:true},
    ] as const){
        tcx.contextKind=kind;
        const current=ConstCx.new(tcx,body);
        expect(current.const_kind()).toBe(kind);
        expect(current.enforce_recursive_const_stability()).toBe(false);
    }
    tcx.contextKind=null;
    expect(()=>ConstCx.new(tcx,body).const_kind()).toThrow("must not be called on a non-const fn");
    expect(cx.const_kind()).toBe(hir.ConstContext.ConstFn);
    const rules=new ClosurePolicy(),q:Qualif=rules;
    const adt={} as AdtDef;
    expect(q.in_qualifs({has_mut_interior:false,needs_non_const_drop:true,needs_drop:false,tainted_by_errors:null})).toBe(false);
    expect(q.in_any_value_of_ty(cx,tcx)).toBe(true);
    expect(q.is_structural_in_adt_value(cx,adt)).toBe(false);
    rules.destructors.add(adt);
    expect(q.is_structural_in_adt_value(cx,adt)).toBe(true);
});

test("closure and non-closure signatures, recursive const stability and Unicode gates",()=>{
    const {tcx,body,local}=fixture(),cx=ConstCx.new(tcx,body);
    expect(cx.fn_sig()).toBe(tcx.direct);
    tcx.isClosure=true;
    expect(cx.fn_sig()).toBe(tcx.closure);
    tcx.valid=false;
    expect(()=>cx.fn_sig()).toThrow("type_of closure not ty::Closure");
    expect(rustc_allow_const_fn_unstable(tcx,local,"螃蟹🦀")).toBe(true);
    expect(rustc_allow_const_fn_unstable(tcx,local,"螃蟹")).toBe(false);
    expect(cx.enforce_recursive_const_stability()).toBe(false);
    tcx.stable=true;
    expect(cx.enforce_recursive_const_stability()).toBe(true);
    tcx.parent={is_local:()=>false,expect_local:()=>{throw Error("external");}};
    tcx.trait=true;
    expect(is_fn_or_trait_safe_to_expose_on_stable(tcx,local)).toBe(false);
    tcx.stability=new Stability(false,false);
    tcx.indirectly=true;
    expect(cx.enforce_recursive_const_stability()).toBe(true);
    tcx.stable=false;
    expect(cx.enforce_recursive_const_stability()).toBe(false);
    tcx.sess.opts.unstable_opts.force_unstable_if_unmarked=true;
    expect(cx.enforce_recursive_const_stability()).toBe(true);
});
test("const context and live drop traversal agrees in JIT and Native",()=>{
    const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-constcontext-"));
    const expected="true/true/true/true/true/true/true/fn_sig,instantiate,skip,type_of,instantiate,skip,as_closure/3,2,5,0,0,false,true,true,false,false,true,true,true";
    expect(run()).toBe(expected);
    try{
        for(const name of ["mod","mod.api"]){
            const {causes,log}=auditProbe(dir,join(root,"output/rustc_const_eval/src/check_consts/"+name+".ts"));
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"const-context-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
