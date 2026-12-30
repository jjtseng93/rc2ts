// A generic receiver gets its methods from its declared bounds. A value
// with coincidentally matching member names is not a Rust implementation.
import type {StandardBindings} from "./body-standard-bindings";
import type {RecordBinding} from "./record-index";
import type {FnItem} from "./body-declarations";
import {traitContract,traitNeedsSelf} from "./body-traits";
import {sameBinding} from "./input-shapes";
import {sameProjectedType} from "./body-obligations";
import {ensure} from "./body-inputs";
import {ident,parameterId,substitute,variables,type Signature,type Term,type Variables} from "./body-values";
import {types} from "./receiver-types";

type Bound={
  trait:RecordBinding;
  api:ReturnType<typeof traitContract>;
  args:Term[];
  associated:Term[];
  head:string;
};

export class ParameterTraits{
  private readonly selected=new WeakMap<object,Bound>();
  constructor(private readonly space:StandardBindings){}
  parameters(fn:FnItem,vars:Variables){
    const {space}=this,scope=space.ctx.scope;
    for(const param of fn.params){
      if(param.kind!=="type"||param.bounds.length!==1)continue;
      const b=param.bounds[0];
      if(b.kind!=="trait"||b.binders.length||b.optional||b.negative||b.async||b.constant)continue;
      const path=b.path;
      if(path.call||path.qualifier||path.args.slice(0,-1).some(a=>a.length))continue;
      const trait=scope.find(path.segments);
      if(trait?.kind!=="trait"||!trait.owner.local)continue;
      const key=parameterId(param),on=vars.get(key)!;
      if(on.indexed)continue; // Its verified numeric Idx representation owns the methods.
      ensure(!on.defaultBound&&!on.staticBound,"conflicting trait bound "+key);
      const def=space.infer.catalog.declaration(trait);
      ensure(def.kind==="trait","expected trait "+trait.name);
      const api=traitContract(def,trait.owner);
      const provided=path.args.at(-1)!,parameters=provided.slice(0,def.params.length);
      ensure(parameters.length===def.params.length&&parameters.every((a,i)=>a.kind===def.params[i].kind),
        "incorrect bound arguments "+trait.name);
      const args=parameters.map(a=>space.argument(a,vars));
      const targets=new Map<string,Term>();
      for(const a of provided.slice(def.params.length)){
        ensure(a.kind==="binding"&&!a.args.length&&api.associated.has(a.name)&&!targets.has(a.name),
          "invalid associated binding for "+trait.name);
        const value=space.resolve(a.type,vars);
        targets.set(a.name,value);
        vars.set(key+"::"+a.name,value);
      }
      ensure(targets.size===api.associated.size,"unspecified associated type in "+trait.name);
      const associated=Array.from(api.associated.keys(),n=>targets.get(n)!);
      const extra=traitNeedsSelf(api)?[on,...associated]:associated;
      const local=trait.owner===scope;
      ensure(!local||space.local.get(trait.name)?.kind==="trait"&&path.segments.length===1,
        "unverified local trait "+trait.name);
      const head=local?ident(trait.name)+types([...args,...extra].map(t=>space.spelling(t))):
        space.inputTrait(trait,path.segments,args,extra,(name,print)=>space.traits.render(api,name,print));
      this.selected.set(on.traitKey={},{trait,api,head,args,associated});
    }
    return vars;
  }
  constrain(sig:Signature){
    const bounds=new Map<string,Bound>();
    for(const p of sig.fn.params){
      const name=parameterId(p),key=sig.vars.get(name)?.traitKey;
      if(!key)continue;
      const b=this.selected.get(key)!;
      ensure(!sig.constraints?.has(name),"overlapping trait bound "+name);
      (sig.constraints??=new Map()).set(name,b.head);
      bounds.set(name,b);
    }
    if(!bounds.size)return;
    const prior=sig.verify;
    sig.verify=(concrete,provided)=>{
      prior?.(concrete,provided);
      for(const [name,b] of bounds){
        const actual=concrete.get(name);
        ensure(actual&&!actual.borrow,"missing trait receiver "+name);
        const args=[...b.args,...b.associated].map(t=>substitute(t,concrete));
        const required=actual.traitKey&&this.selected.get(actual.traitKey);
        if(required){
          const values=[...required.args,...required.associated];
          ensure(sameBinding(required.trait,b.trait)&&args.length===values.length&&
            values.every((t,i)=>sameProjectedType(t,args[i])),"different trait argument "+name);
        }else ensure(this.space.traits.implements(actual,b.trait,args),
          "unverified implementation of "+b.trait.name+" for "+actual.name);
      }
    };
  }
  method(t:Term,name:string):Signature|undefined{
    const b=t.traitKey&&this.selected.get(t.traitKey);
    if(!b)return;
    const fn=b.api.methods.get(name);
    if(!fn)return;
    ensure(!t.borrow||fn.receiver?.kind!=="owned","E0507 cannot consume a borrowed parameter");
    ensure(t.borrow!=="shared"||fn.receiver?.kind!=="mut","E0596 expected mutable receiver");
    const env:Variables=new Map([["Self",{...t,borrow:undefined}]]);
    b.api.trait.params.forEach((p,i)=>env.set(parameterId(p),b.args[i]));
    Array.from(b.api.associated.keys()).forEach((n,i)=>env.set("Self::"+n,b.associated[i]));
    const vars=variables(fn,env);
    const args=fn.args.map(a=>this.space.resolve(a.type,vars,b.trait.owner));
    const result=this.space.resolve(fn.result,vars,b.trait.owner);
    return {fn,vars,args,result};
  }
}
