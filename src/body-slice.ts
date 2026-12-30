// In a two-arm match, a failing branch and a tuple made entirely of
// the remaining slice bindings can initialize a destructuring let directly.
// The caller still validates both patterns, exhaustiveness and divergence.
import {readPattern,type Pattern} from "./body-pattern";
import type {Expr} from "./body-syntax";
import {identifierName} from "./rust-tokens";

export function splitBindings(p:Pattern,x:Expr){
  if(p.kind!=="tuple"||p.items.length<2||p.items.some(v=>v.kind!=="binding"||v.byRef||v.sub||v.pinned)||
      x.kind!=="match"||x.arms.length!==2||x.arms.some(a=>a.guard||a.attrs.length))return;
  const [first,last]=x.arms,fail=first.body,result=last.body;
  if(result.kind!=="tuple"||p.items.length!==result.items.length)return;
  if(fail.kind!=="jump"&&!(fail.kind==="macro"&&
      ["panic","unreachable","todo","unimplemented"].includes(fail.path.segments.join("::"))))return;
  const success=readPattern(last.pattern);
  if(success.kind!=="slice"||success.items.length!==p.items.length)return;
  const count=p.items.length;
  for(const [i,b] of success.items.entries()){
    const x=result.items[i];
    if(b.kind!=="binding"||b.pinned||b.mutable||b.byRef||
        (i===count-1?b.sub?.kind!=="rest":!!b.sub)||
        x.kind!=="path"||x.path.qualifier||x.path.args.some(a=>a.length)||x.path.segments.length!==1||
        identifierName(x.path.segments[0])!==identifierName(b.name))return;
  }
  return {input:x.value,fail,success,test:readPattern(first.pattern),count};
}
