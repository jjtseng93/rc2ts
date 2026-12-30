// A type parameter disappears from JS. Carry the checked default constructor
// at a call site only when an expression needs it. The same factory is used
// by a derived field and by an explicit T::default() call.
import {ensure} from "./body-inputs";
import type {Generics} from "./body-declarations";
import type {RecordScope} from "./record-index";
import {ident,parameterId,show,type Term,type Signature,type Variables} from "./body-values";
import type {StandardBindings} from "./body-standard-bindings";
import {defaultFor} from "./body-derives";

// A predicate on the parameter itself has the same meaning as a bound
// beside its declaration. Preserve the original item and its token row for
// identity, diagnostics and comparisons with the indexed implementation.
export function inlineBounds<G extends Generics>(g:G):G{
  if(!g.predicates.length)return g;
  const params=g.params.slice();
  const predicates=g.predicates.filter(p=>{
    if(p.kind!=="type"||p.binders.length||p.type.kind!=="path")return true;
    const path=p.type.path;
    if(path.qualifier||path.call||path.segments.length!==1||path.args.some(args=>args.length))return true;
    const index=params.findIndex(param=>param.kind==="type"&&param.name===path.segments[0]);
    const param=params[index];
    if(!param||param.kind!=="type"||!p.bounds.length)return true;
    params[index]={...param,bounds:[...param.bounds,...p.bounds]};
    return false;
  });
  return predicates.length===g.predicates.length?g:{...g,params,predicates};
}

export function standardBounds(g:Generics,vars:Variables,scope:RecordScope){
  for(const p of g.params){
    if(p.kind!=="type"||!p.bounds.length)continue;
    let lifetime=false,factory=false;
    const checked=p.bounds.every(bound=>{
      if(bound.kind==="lifetime"&&bound.name==="static"&&!lifetime)return lifetime=true;
      if(bound.kind!=="trait"||bound.negative||bound.constant||bound.optional||bound.async||bound.binders.length||factory)
        return false;
      const path=bound.path;
      if(path.call||path.qualifier||path.args.some(a=>a.length))return false;
      const spec=scope.find(path.segments);
      if(spec?spec.kind!=="trait"||spec.external?.replace(/^std::/,"core::")!=="core::default::Default":
        path.segments.join("::")!=="Default"||!scope.prelude("Default"))return false;
      return factory=true;
    });
    if(!checked)continue;
    const t=vars.get(parameterId(p))!;
    if(lifetime)t.staticBound=true;
    if(factory)t.defaultBound=true;
  }
  return vars;
}

export function isStatic(t:Term):boolean{
  if(t.borrow)return false;
  if(t.region)return t.name==="$static";
  if(t.parameter)return !!t.staticBound;
  return t.args.every(isStatic);
}
export function bindDefaults(sig:Signature,space:StandardBindings){
  const bound=[...sig.vars].filter(([key,t])=>t.parameter&&key===t.name&&(t.defaultBound||t.staticBound));
  if(!bound.length)return;
  const factory=new Set<string>();
  for(const [key,param] of bound){
    if(!param.defaultBound)continue;
    if(sig.fn.row.some((v,i,a)=>v==="default"&&a[i-1]==="::"&&(a[i-2]===key||a[i-2]==="Default")))
      factory.add(key);
  }
  sig.defaults=factory;
  const verify=sig.verify;
  sig.verify=(concrete,args)=>{
    verify?.(concrete,args);
    for(const [key,t] of bound){
      const actual=concrete.get(key);
      ensure(actual,"unresolved generic argument "+key);
      if(t.staticBound)ensure(isStatic(actual),"unverified 'static argument "+show(actual));
      if(t.defaultBound&&!actual.defaultBound)defaultFor(space,actual);
    }
  };
}
export function defaultArguments(space:StandardBindings,sig:Signature,concrete:Variables,caller:Variables){
  const args:string[]=[];
  for(const key of sig.defaults??[]){
    const t=concrete.get(key)!;
    if(t.parameter){
      ensure(!t.borrow&&t.defaultBound&&space.defaultInputs.get(caller)?.has(t.name),"unavailable Default for "+show(t));
      args.push("$default"+t.name);
    }else if(!t.binding&&!t.args.length&&!t.borrow&&space.derives.get(t.name)?.has("Default")){
      // The derived constructor has no receiver or captured type
      // arguments. Use it directly instead of allocating a new closure.
      args.push(ident(t.name)+".default");
    }else args.push("() => "+defaultFor(space,t));
  }
  return args;
}
