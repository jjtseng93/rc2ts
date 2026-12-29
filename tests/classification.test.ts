import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {expr_trailing_brace as tail,leading_labeled_expr as lead,expr_requires_semi_to_be_stmt as semi} from "../output/rustc_ast/src/util/classify";
import {ast,_,Some,ExprKind,MatchKind,Delimiter} from "../output/rustc_ast/src/util/classify.cases";

const root=join(import.meta.dir,".."),src=join(root,"compiler"),key="rustc_ast/src/util/classify";
const read=(path:string)=>readFileSync(path,"utf8");
const file=join(src,key+".rs"),source=read(file);
test("expression classification binds the AST glob, option arms and nested types",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-classification-"));
    try{
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const index=moduleIndex(src,dir,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
            const out=index.target(file);
            const run=(text:string)=>translate(text,out,index.resolver(file,out,()=>undefined,true));
            const ts=run(source);
            expect(read(join(root,"output",key+".ts"))).toEndWith(ts);
            expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
            for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
            await index.writePaths(new Map([[file,ts]]),true);
            expect(read(join(dir,key+".cases.ts"))).toBe(read(join(root,"output",key+".cases.ts")));
            expect(run(source.replaceAll("expr_is_complete","完整").replaceAll("method_call","方法")))
                .toContain("let {method_call:方法}=k;expr=方法.receiver;");
            expect(run(source.replace("| TryBlock(..)","| TryBlock(..) | Lit(..)"))).toContain("E.TryBlock(_),E.Lit(_)");
            if(arch==="x64")continue;
            for(const [from,to] of [
                ["ExprKind::*","TyKind::*"],["token::Delimiter","ast::Delimiter"],["| Loop(..)","| Unknown(..)"],
                ["| Loop(..)","| If(..)"],["MatchKind::Postfix","MatchKind::Prefix"],["Assign(e, _, _)","Assign(_, e, _)"],
                ["MethodCall(method_call)","MethodCall(method_call, _)"],["Range(None, _, _)","Range(Some(e), _, _)"],
                ["Some(e) => expr = e","Some(e) => expr = expr"],[".receiver;",".body;"],[".segments.last()",".segments.first()"],
                ["&binder.inner_ty","&binder.outer_ty"],["&bound.trait_ref.path","&bound.path"],
                ["TyKind::Never","TyKind::Never(_)"],["TyKind::Ref(_, inner_ty, _)","TyKind::Ref(inner_ty, _, _)"],
            ]){
                expect(source).toContain(from);
                expect(()=>run(source.replace(from,to))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180000);

test("optional edges are tested on the correct side, distinguishing postfix matches",()=>{
    const E=ast.Expression,T=ast.Type;
    const b=E.Block({ident:"圈🦀"}),lit=E.Lit(),plain=E.Block(null);
    expect(lead(E.AssignOp(b,plain))).toBeTrue();
    expect(lead(E.MethodCall({receiver:E.Try(E.Match(b,MatchKind.Prefix))}))).toBeFalse();
    expect(lead(E.MethodCall({receiver:E.Try(E.Match(b,MatchKind.Postfix))}))).toBeTrue();
    expect(lead(E.ForLoop(null))).toBeFalse();
    expect(lead(E.Loop({ident:"圈"}))).toBeTrue();
    expect(tail(E.Range(b,null))).toBeNull();
    expect(tail(E.Range(null,b))).toEqual({Expr:b});
    expect(tail(E.Assign(b,plain))).toEqual({Expr:plain});
    expect(tail(E.Unary(E.Break(E.Ret(E.Yeet(b)))))).toEqual({Expr:b});
    for(const e of [E.Break(null),E.Yeet(null),E.Ret(null),E.Yield({expr(){return null}})])expect(tail(e)).toBeNull();
    for(const delim of [Delimiter.Brace,Delimiter.Bracket,Delimiter.Parenthesis,Delimiter.Invisible]){
        const mac={args:{delim}},expected=delim===Delimiter.Brace?{MacCall:mac}:null;
        expect(semi(E.MacCall(mac))).toBe(expected===null);
        expect(tail(E.MacCall(mac))).toEqual(expected);
        const leaf=T.UnsafeBinder({inner_ty:T.Ref(T.Ptr(T.PinnedRef(T.MacCall(mac))))});
        expect(tail(E.Cast(lit,T.FnPtr({decl:{output:{tag:1,ret:leaf}}})))).toEqual(expected);
        const path=new ast.Path([new ast.Segment(null),new ast.Segment({tag:1,output:{tag:1,ret:leaf}})]);
        expect(tail(E.Cast(lit,T.ImplTrait([{tag:0,trait_ref:{path}}])))).toEqual(expected);
    }
    for(const ty of [T.Path(new ast.Path([])),T.TraitObject([]),T.ImplTrait([{tag:1}]),T.TraitObject([{tag:2}]),
        T.FnPtr({decl:{output:{tag:0}}}),T.Path(new ast.Path([new ast.Segment(null)])),T.Never(),T.Slice()]){
        expect(tail(E.Cast(lit,ty))).toBeNull();
    }
    expect(()=>Reflect.apply(ExprKind.Range,undefined,[Some(_),Some(_),_])).toThrow();
    expect(()=>Reflect.apply(ExprKind.Call,undefined,[1])).toThrow();
    expect(()=>Reflect.apply(ExprKind.Match,undefined,[_,_,42])).toThrow();
});

test("expression classification and mixed type, macro and path caller run natively",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-classification-aot-"));
    try{
        for(const part of ["",".cases"])expect(auditProbe(dir,"output/"+key+part+".ts").causes).toBe(0);
        const entry="tests/classification-aot.ts";
        const {causes,probe}=buildProbe(dir,entry);
        expect(causes).toBe(0);
        for(const args of [[probe],[process.execPath,entry]]){
            const run=Bun.spawnSync(args);
            expect(run.exitCode).toBe(0);
            expect(run.stdout.toString().trim().split("\n")).toEqual([
                "false true none","true false expr","true true none","false true expr",
                "true true none","true false expr","false false macro","true true expr",
                "true true macro","false true expr","true true none","false true expr",
            ]);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
