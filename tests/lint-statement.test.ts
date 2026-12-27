import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {rustTokens,hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {Option,Some,None} from "../src/std-checked";
import {lintPass} from "../src/lint-pass";
import {buildProbe,auditProbe} from "./native-audit";

const caller=`
import {MapUnitFn,MAP_UNIT_FN} from "./rustc_lint/src/map_unit_fn";
import {type LateContext,type Expr,type Stmt,type MappingToUnit,type Span,ExprKindTag as ExprKind,StmtKindTag as StmtKind,ty} from "./rustc_lint/src/map_unit_fn.imports";
class Position{
  constructor(readonly label:string,readonly expanded=false){}
  from_expansion(){return this.expanded;}
}
class Binder<T>{
  constructor(private value:T){}
  skip_binder(){return this.value;}
}
class Sig{
  constructor(readonly result:string){}
  output(){return new Binder(new Type(this.result));}
}
class Type{
  constructor(readonly shape:string,readonly result:string=""){}
  is_unit(){return this.shape==="()";}
  is_never(){return this.shape==="!";}
  is_slice(){return this.shape==="slice";}
  kind(){
    const sig=new Sig(this.result);
    if(this.shape==="closure")return {tag:ty.Closure,v0:4,v1:{as_closure:()=>({sig:()=>sig})}} as const;
    if(this.shape==="fn")return {tag:ty.FnDef,v0:5} as const;
    return {tag:ty.Int} as const;
  }
}
const pass=new MapUnitFn();
const label=new Position("映射🦀"),argument=new Position("參數"),selector=new Position("方法"),implementation=new Position("實作");
const receiver:Expr={hir_id:1,span:label,kind:{tag:ExprKind.Lit}};
const arg:Expr={hir_id:2,span:argument,kind:{tag:ExprKind.Lit}};
for(const test of ["skip","arg","wrong","expanded","empty","method","impl","other","lookup","item","path","closure","fn","value"]){
  let trace="";
  const call:Expr={hir_id:3,span:label,kind:{MethodCall:[{ident:{name:test==="wrong"?"filter":"map",span:selector}},receiver,test==="empty"?[]:[arg],label]}};
  const stmt:Stmt={span:test==="expanded"?new Position("macro",true):label,
    kind:test==="skip"?{tag:StmtKind.Let}:{Semi:[test==="arg"?arg:call]}};
  const cx:LateContext={
    typeck_results(){return {
      type_dependent_def_id(id){trace+=String(id);return id===1?test==="method"?null:0:test==="lookup"?null:9;},
      expr_ty(input){trace+="t";if(input!==arg)throw Error("type input");
        return new Type(test==="path"?"path":test==="closure"?"closure":"fn","()");}
    };},
    tcx:{
      impl_of_assoc(id){trace+="i";if(id!==0)throw Error("id");return test==="impl"?null:7;},
      type_of(){trace+="s";return new Binder(new Type(test==="other"?"tuple":"slice"));},
      is_diagnostic_item(name,id){trace+="d";return test!=="item"&&name==="IteratorMap"&&id===9;},
      fn_sig(){trace+="f";return new Binder(new Sig(test==="value"?"i32":"!"));},
      span_of_impl(id){return {unwrap_or(fallback:Span){return id===4?fallback:implementation;}};}
    },
    emit_span_lint(lint,span,data:MappingToUnit){
      if(lint!==MAP_UNIT_FN||span!==label||data.map_label!==label||data.argument_label!==argument||
        data.suggestion!==selector||data.function_label!==(test==="closure"?argument:implementation))throw Error("diagnostic");
      trace+=label.label;
    }
  };
  pass.check_stmt(cx,stmt);
  console.log(test+"="+trace);
}
`;

test("statement visitor follows optional queries, HIR slice patterns, closures and functions",async()=>{
  const root=resolve(import.meta.dir,"../compiler"),file=join(root,"rustc_lint/src/map_unit_fn.rs");
  const source=readFileSync(file,"utf8"),dir=mkdtempSync(join(tmpdir(),"rc2ts-local-fns-")),out=join(dir,"out");
  try{
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),dest=index.target(file),r=index.resolver(file,dest,()=>undefined,true);
      const ts=translate(source,dest,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("Option(cx.typeck_results().type_dependent_def_id(expr.hir_id)).is_some_and");
      expect(ts).toContain("let arg = $exprArgs[0];");
      expect(ts).toContain("function is_impl_slice(cx: LateContext, expr: Expr): boolean");
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json");
      for(const name of [dest,dest.replace(/\.ts$/,".imports.ts")]){
        const {causes,log}=auditProbe(dir,name,cfg);
        expect(causes,log).toBe(0);
      }
      const entry=join(out,"caller.ts");
      await Bun.write(entry,caller);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(["skip=","arg=","wrong=","expanded=","empty=","method=1","impl=1i","other=1is",
          "lookup=1is3","item=1is3d","path=1is3dt","closure=1is3dt映射🦀","fn=1is3dtf映射🦀","value=1is3dtf",""].join("\n"));
      }
      const render=(text:string)=>lintPass(rustTokens(text),r.recordIndex!,r.compatPath??"@rc2ts/compat");
      const changed=render(source.replaceAll("receiver","collection").replaceAll("ret_ty","returned"));
      expect(changed).toContain("is_impl_slice(cx, collection)");
      expect(changed).toContain("returned.is_unit()");
      for(const [before,after] of [["ret_ty.is_unit()","ret_ty.unknown()"],["stmt.span.from_expansion()","arg.hir_id.from_expansion()"],
          ["MethodCall(path, receiver, [arg], span)","MethodCall(path, [arg], receiver, span)"],
          ["argument_label: arg.span","argument_label: arg.hir_id"],["sym::IteratorMap","sym::not_a_symbol"],
          ["FnDef(id, _)","FnDef(other, _)"],["sig.output()","sig.output(id)"],
          ["is_impl_slice(cx, receiver)","is_impl_slice(cx, path)"],["impl_of_assoc(method_id)","impl_of_assoc(expr)"]]){
        expect(source).toContain(before);
        expect(render(source.replace(before,after))).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);

test("optional predicates distinguish None from zero, false and empty strings",()=>{
  let calls=0;
  for(const value of [0,false,""] as const)
    expect(Option(Some(value)).is_some_and(arg=>{calls++;return arg===value;})).toBe(true);
  expect(Option(None).is_some_and(()=>{calls++;return true;})).toBe(false);
  expect(calls).toBe(3);
});
