// Rust's three call traits share a JavaScript function representation.
// Keep their differing receiver requirements until the call is checked.
import type {BodyBound,BodyType} from "./body-type";
import type {RecordScope} from "./record-index";
import {ensure} from "./body-inputs";
import {regionInputs,usedRegions} from "./body-elision";
import {checkIteration,iterationType} from "./body-iterator-bounds";
import {argumentsOf,compatible,parameterId,substitute,term,variables,type BodyValues,type Signature,type Term,type Variables} from "./body-values";

type FnKind="Fn"|"FnMut"|"FnOnce";
const strength={Fn:3,FnMut:2,FnOnce:1};
export function callType(bounds:BodyBound[],vars:Variables,scope:RecordScope,resolve:(t:BodyType|undefined,vars:Variables)=>Term){
  const traits=bounds.filter(b=>b.kind==="trait");
  if(traits.length!==1||!traits[0].path.call)return;
  const b=traits[0],p=b.path,call=p.call!;
  ensure(!p.qualifier&&!b.optional&&!b.constant&&!b.async&&!b.negative&&!b.binders.length&&
    p.args.every(a=>!a.length),"unsupported callback bound");
  const path=p.segments,name=path.join("::");
  const found=scope.find(path);
  const external=found?.external;
  const kind=(external?/^(?:std|core)::ops::(?:function::)?(Fn(?:Mut|Once)?)$/.exec(external)?.[1]:
    !found&&path.length===1&&scope.prelude(name)?name:undefined);
  ensure(kind==="Fn"||kind==="FnMut"||kind==="FnOnce","unresolved callback "+name);
  for(const item of bounds){
    if(item===b)continue;
    ensure(item.kind==="lifetime"&&(item.name==="_"||item.name==="static"||vars.get("$"+item.name)?.region),
      "unsupported callback lifetime");
  }
  const bound=call.result?.row.includes("_")||!b.row.includes("_")?undefined:
    regionInputs(call.params,b.row,vars,"arg");
  const env=bound?variables({params:bound.params,predicates:[]},vars):vars;
  const args=(bound?.args??call.params).map(t=>resolve(t,env));
  const result:Term=term("fn",...args,resolve(call.result,vars));
  if(bound)result.callbackRegions=usedRegions(bound.params,args);
  result.callKind=kind;
  return result;
}
export function callSignature(t:Term,vars:Variables):Term|undefined{
  if(t.name==="fn"&&!t.def&&!t.binding&&!t.parameter)return t;
  if(t.parameter)return vars.get(t.name)?.callable;
}
export function boxedSignature(space:BodyValues,t:Term):Term|undefined{
  const seen=new Set<object>();
  while(!t.binding&&t.def?.kind==="type"&&t.def.target){
    ensure(!seen.has(t.def)&&t.args.length===t.def.params.length,"invalid callback alias "+t.name);
    seen.add(t.def);
    t=space.resolve(t.def.target,argumentsOf(t));
  }
  if(t.name!=="Box"||t.binding||t.def||t.parameter||t.args.length!==1)return;
  const callback=t.args[0];
  if(!callback.borrow&&callback.name==="fn"&&callback.callKind)return callback;
}
export function checkCallKind(found:Term,expected:Term){
  const kind:FnKind=found.callKind??"Fn";
  if(expected.callKind)ensure(strength[kind]>=strength[expected.callKind],"incompatible callback "+kind+" for "+expected.callKind);
}

// TypeScript doesn't infer U from a constraint alone in
// <T,U,F extends (x:T)=>U>(value:T, f:F). Expose the same call signature
// on the argument only when an otherwise hidden parameter requires it.
export function callableParameter(sig:Signature,t:Term,spelling:string){
  const bound=t.parameter&&sig.vars.get(t.name)?.callable;
  if(!bound)return spelling;
  const names=new Set(sig.fn.params.map(parameterId));
  const seen=(v:Term):void=>{
    if(v.parameter)names.delete(v.name);
    v.args.forEach(seen);
  };
  sig.args.forEach(seen);
  const hidden=(v:Term):boolean=>!!v.parameter&&names.has(v.name)||v.args.some(hidden);
  return hidden(bound)?spelling+" & ("+sig.constraints!.get(t.name)+")":spelling;
}
export function bindCallables(sig:Signature,space:BodyValues){
  const {fn,vars}=sig,scope=space.ctx.scope;
  const generic=new Map(fn.params.filter(p=>p.kind==="type").map(p=>[p.name,p]));
  const clauses=new Map<string,BodyBound[]>();
  for(const p of generic.values())if(p.bounds.length)clauses.set(p.name,p.bounds);
  const confirmed=new Set<string>();
  for(const p of fn.predicates){
    if(p.kind!=="type"||p.binders.length||p.type.kind!=="path")return;
    const path=p.type.path,name=path.segments.join("::");
    if(!generic.has(name)||path.call||path.qualifier||path.args.some(a=>a.length)||clauses.has(name))return;
    clauses.set(name,p.bounds);
    confirmed.add(name);
  }
  const handled=new Map<string,Term>();
  for(const [name,bounds] of clauses){
    const t=callType(bounds,vars,scope,(t,env)=>space.resolve(t,env,scope))??
      iterationType(bounds,vars,scope,t=>space.resolve(t,vars,scope));
    if(!t)continue;
    const key=parameterId(generic.get(name)!);
    const mentions=(v:Term):boolean=>!!v.parameter&&v.name===key||v.args.some(mentions);
    ensure(!mentions(t),"self-referential bound "+name);
    // IntoIterator changes the input representation at the call boundary.
    // It cannot also stand for a returned value of the caller's exact type.
    if(t.opaqueIterator&&t.name==="IntoIterator")
      ensure(!mentions(sig.result)&&sig.args.every(v=>v.parameter||!mentions(v)),"escaping IntoIterator parameter "+name);
    if(t.opaqueIterator){
      vars.get(key)!.iteration=t;
      // References are copied when the signature is read, before the
      // item's bounds have supplied the iterator's associated type.
      for(const arg of sig.args)if(arg.parameter&&arg.name===key&&arg.borrow){
        ensure(t.name==="Iterator","IntoIterator requires an owned value");
        arg.iteration={...t,borrow:arg.borrow};
      }
    }
    else vars.get(key)!.callable=t;
    (sig.constraints??=new Map()).set(key,space.spelling(t));
    handled.set(key,t);
    confirmed.delete(name);
  }
  if(!handled.size)return;
  if(!confirmed.size)sig.verifiedWhere=true;
  const verify=sig.verify;
  sig.verify=(actual,args)=>{
    verify?.(actual,args);
    for(const [key,bound] of handled){
      const t=actual.get(key);
      if(bound.opaqueIterator){
        ensure(t,"unresolved iterator type "+key);
        checkIteration(t,substitute(bound,actual));
        continue;
      }
      const callback=t?.callable??t;
      ensure(callback?.name==="fn","expected callable type for "+key);
      const expected=substitute(bound,actual);
      checkCallKind(callback,expected);
      compatible(callback,expected);
    }
  };
}
