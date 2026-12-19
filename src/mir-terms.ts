import type {TerminatorKind as Kind} from "../output/rustc_middle/src/mir/syntax.partial";

export type TerminatorKind<T>=Kind<T>;
type Fields<T,K>=Omit<Extract<Kind<T>,{tag:K}>,"tag">;

// Use a common layout for terminators passed through Either and the CFG.
// Unused slots are never read and the public type only exposes active fields.
function term<const K,A,B,C,D,E,F,G,H,I,J,L,M,N>(tag:K,func:A,args:B,destination:C,target:D,unwind:E,call_source:F,fn_span:G,
  cond:H,expected:I,msg:J,discr:L,targets:M,loop_hint_attrs:N){
  return {tag,func,args,destination,target,unwind,call_source,fn_span,cond,expected,msg,discr,targets,loop_hint_attrs};
}
export const TerminatorKind={
  Return<T>():Kind<T>{return term("Return",null,[],null,null,null,null,null,null,null,null,null,null,null);},
  Unreachable<T>():Kind<T>{return term("Unreachable",null,[],null,null,null,null,null,null,null,null,null,null,null);},
  Call<T>({func,args,destination,target,unwind,call_source,fn_span}:Fields<T,"Call">):Kind<T>{
    return term("Call",func,args,destination,target,unwind,call_source,fn_span,null,null,null,null,null,null);
  },
  Assert<T>({cond,expected,msg,target,unwind}:Fields<T,"Assert">):Kind<T>{
    return term("Assert",null,[],null,target,unwind,null,null,cond,expected,msg,null,null,null);
  },
  SwitchInt<T>({discr,targets}:Fields<T,"SwitchInt">):Kind<T>{
    return term("SwitchInt",null,[],null,null,null,null,null,null,null,null,discr,targets,null);
  },
  Goto<T>({target,loop_hint_attrs}:Fields<T,"Goto">):Kind<T>{
    return term("Goto",null,[],null,target,null,null,null,null,null,null,null,null,loop_hint_attrs);
  }
};
