// Translate exhaustively checked two-column matches into ordered guards.
// A payload may be ignored only when its enclosing constructor agrees
// with the definition. An alternative cannot hide an unhandled case.
import {inside,print,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {kindPredicates} from "./solver-kinds";
import {need} from "./traversal-model";

function constructors(owner:RecordScope,name:string){
  const d=owner.source().items.get(name)!;
  const rows=parts(d.row.slice(d.row.indexOf("{")+1,-1),true);
  return new Map(rows.map(x=>[typeName(x[0]),x.slice(1)]));
}
function matrix(arms:Row,mode:RecordScope,solver:RecordScope,decision:RecordScope,thunk:string){
  const rules=constructors(solver,"RerunCondition"),modes=constructors(mode,"TypingMode");
  const values=constructors(decision,"RerunDecision");
  const remaining=new Set([...rules.keys()].flatMap(x=>[...modes.keys()].map(y=>x+" "+y)));
  const output:string[]=[];
  for(let i=0;i<arms.length;){
    const end=groupEnd(arms,i);
    const pair=parts(inside(arms.slice(i,end),"("));
    need(pair.length===2&&arms[end]==="=>","condition and mode");
    const any=(r:Row)=>r.length===1&&r[0]==="_";
    const branches:string[]=[];
    const x=any(pair[0])?[]:[typeName(read(pair[0],"RerunCondition::@cond").cond[0])];
    if(x.length){
      need(rules.get(x[0])?.length===0,"unbound condition");
      branches.push("rerun === RerunCondition."+x[0]);
    }
    const y:string[]=[];
    if(!any(pair[1])){
      const row=pair[1];
      for(let k=0;k<row.length;){
        const n=row.indexOf("|",k),stop=n<0?row.length:n;
        const value=row.slice(k,stop);
        const name=typeName(read(value.slice(0,3),"TypingMode::@name").name[0]);
        const args=modes.get(name);
        need(args,"unbound typing mode");
        if(args.length===0)need(value.length===3,"unexpected mode fields");
        else if(args[0]==="{")read(value.slice(3),"{..}");
        else{read(args,"(S)");read(value.slice(3),"(MayBeErased)");}
        y.push(name);
        k=stop+1;
      }
      const choices=y.map(tag=>'typingMode === "'+tag+'"').join(" || ");
      branches.push(y.length===1?choices:"("+choices+")");
    }
    let active=false;
    for(const rule of x.length?x:rules.keys())for(const m of y.length?y:modes.keys()){
      if(remaining.delete(rule+" "+m))active=true;
    }
    need(active&&branches.length,"unreachable or catchall arm");
    i=end+1;
    let action:string;
    if(arms[i]==="{"){
      const next=groupEnd(arms,i);
      read(inside(arms.slice(i,next)),thunk+"()");
      action="return "+thunk+"()";
      i=next;
    }else if(arms[i]==="unreachable"){
      read(arms.slice(i,i+4),"unreachable!()");
      action='throw Error("unreachable")';i+=4;
    }else{
      const name=typeName(read(arms.slice(i,i+3),"RerunDecision::@v").v[0]);
      need(values.get(name)?.length===0,"unknown decision");
      action="return RerunDecision."+name;i+=3;
    }
    if(arms[i]===",")i++;
    output.push("        if ("+branches.join(" && ")+") "+action+";");
  }
  need(remaining.size===0,"incomplete rerun match");
  return output.join("\n");
}

export function rerun(ctx:RecordIndex,scope:RecordScope,solver:RecordScope,input:string,stalled:string){
  const mode=definition(scope,"TypingMode","enum","rustc_type_ir::infer_ctxt");
  definition(scope,"MayBeErased","struct",mode.id);
  definition(scope,"AccessedOpaques","struct",solver.id);
  definition(scope,"RerunCondition","enum",solver.id);
  definition(scope,"OpaqueTypeKey","struct","rustc_type_ir::opaque_ty");
  definition(scope,"Interner","trait","rustc_type_ir::interner");
  const inherent=definition(scope,"rustc_type_ir::inherent::Ty","trait","rustc_type_ir::inherent");
  signature(scope,"use rustc_type_ir::inherent::*;");
  signature(mode,"pub struct MayBeErased;");
  signature(mode,`pub enum TypingMode<I:Interner,S:TypingModeErasedStatus=MayBeErased>{
    Coherence,Typeck{defining_opaque_types_and_generators:I::LocalDefIds},
    PostTypeckThroughBorrowck{defining_opaque_types:I::LocalDefIds},
    PostBorrowck{defined_opaque_types:I::LocalDefIds},Reflection,PostAnalysis,Codegen,ErasedNotCoherence(S),
  }`);
  signature(scope,"enum RerunDecision{Yes,No,EagerlyPropagateToParent,}");
  need(scope.macro(["tracing","instrument"])?.owner.id==="tracing_attributes","ret span");
  const d=scope.source().items.get("should_rerun_after_erased_canonicalization")!;
  const a=read(d.row,`#[tracing::instrument(ret)]fn @name<I:Interner>(
    AccessedOpaques{reason:_,rerun}:AccessedOpaques,@mode:TypingMode<I>,
    @types:&[(OpaqueTypeKey<I>,I::Ty)],)->RerunDecision{
      let @thunk=||{
        if @types.iter().any(|(_,@ty)|@ty.is_ty_var()){RerunDecision::Yes}else{RerunDecision::No}
      };
      match (rerun,@mode) @@arms
    }`);
  const conditions=matrix(inside(a.arms),mode,solver,scope,typeName(a.thunk[0]));
  const kind=kindPredicates(ctx,inherent);
  const body=print(a,`export function @name<I extends Interner>(
    {rerun}: AccessedOpaques, @mode: TypingMode<I>,
    @types: readonly [OpaqueTypeKey<I>, I["Ty"]][]
): RerunDecision {
    return instrument_ret("@name", {rerun, @mode, @types}, () => {
        const @thunk = () => {
            if (@types.some(([, @ty]) => impl.is_ty_var(@ty))) {
                return RerunDecision.Yes
            } else { return RerunDecision.No }
        };
        const typingMode = @mode.tag;
${conditions}
        throw Error("invalid enum")
    })
}`);
  const code=`import { instrument_ret } from "@rc2ts/snapshot";
import { impl } from "${kind}";
import type { Interner, TypingMode, OpaqueTypeKey } from "${input}";
import { AccessedOpaques, RerunCondition } from "${stalled}";

${variantTags(scope,"RerunDecision")}
${body}
`;
  const original=`use rustc_type_ir::inherent::*;
use rustc_type_ir::solve::{AccessedOpaques,RerunCondition};
use rustc_type_ir::{Interner,MayBeErased,OpaqueTypeKey,TypingMode};
${scope.source().items.get("RerunDecision")!.row.join(" ")}
${d.row.join(" ")}`;
  checkSimilarity(scope.id+"::"+a.name[0],original,code);
  return ctx.provide(scope,"rerun",code);
}
