// A generic receiver gets its methods from its declared bounds. A value
// with coincidentally matching member names is not a Rust implementation.
import type {StandardBindings} from "./body-standard-bindings";
import type {RecordBinding} from "./record-index";
import {bodyDeclaration,type EnumItem,type Generics,type StructItem} from "./body-declarations";
import {inlineBounds} from "./body-bound-default";
import {traitContract,traitNeedsSelf,traitParts,traitTargets} from "./body-traits";
import {sameBinding} from "./input-shapes";
import {BodyObligations,sameProjectedType} from "./body-obligations";
import {ensure} from "./body-inputs";
import {argumentsOf,ident,parameterId,substitute,variables,type Signature,type Term,type Variables} from "./body-values";
import {types} from "./receiver-types";
import {parameterEvidence} from "./body-parameter-evidence";
import {ParameterInput} from "./body-parameter-input";
import {equalArguments,type Qualified} from "./body-parameter-parents";

type Bound={
  trait:RecordBinding;
  api:ReturnType<typeof traitContract>;
  args:Term[];
  associated:Term[];
  head:string;
};
type Data=StructItem|EnumItem;
type DataScope={vars:Variables;heads:Map<string,string>};

export class ParameterTraits{
  private readonly selected=new WeakMap<object,Bound|ParameterInput>();
  private readonly dataScopes=new WeakMap<Data,DataScope>();
  private readonly dataDefaults=new WeakMap<Data,Map<string,string>>();
  private readonly pending=new Set<Data>();
  constructor(private readonly space:StandardBindings){}
  parameters(fn:Generics,vars:Variables){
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
      const provided=path.args.at(-1)!,parameters=provided.slice(0,def.params.length);
      ensure(parameters.length===def.params.length&&parameters.every((a,i)=>a.kind===def.params[i].kind),
        "incorrect bound arguments "+trait.name);
      const args=parameters.map(a=>space.argument(a,vars));
      const local=trait.owner===scope;
      let api:ReturnType<typeof traitContract>|undefined;
      try{api=traitContract(def,trait.owner);}
      catch(e){if(!(e instanceof SyntaxError)||local)throw e;}
      const targets=new Map<string,Term>();
      for(const a of provided.slice(def.params.length)){
        ensure(a.kind==="binding"&&!a.args.length&&(!api||api.associated.has(a.name))&&!targets.has(a.name),
          "invalid associated binding for "+trait.name);
        const value=space.resolve(a.type,vars);
        targets.set(a.name,value);
      }
      if(!api||!local&&targets.size<api.associated.size){
        const input=new ParameterInput(space,trait,def,args,path.segments,on,targets);
        this.selected.set(on.traitKey={},input);
        continue;
      }
      for(const [name,value] of targets)vars.set(key+"::"+name,value);
      ensure(targets.size===api.associated.size,"unspecified associated type in "+trait.name);
      const associated=Array.from(api.associated.keys(),n=>targets.get(n)!);
      const extra=traitNeedsSelf(api)?[on,...associated]:associated;
      ensure(!local||space.local.get(trait.name)?.kind==="trait"&&path.segments.length===1,
        "unverified local trait "+trait.name);
      const head=local?ident(trait.name)+types([...args,...extra].map(t=>space.spelling(t))):
        space.inputTrait(trait,path.segments,args,extra,(name,print)=>space.traits.render(api,name,print));
      this.selected.set(on.traitKey={},{trait,api,head,args,associated});
    }
    return vars;
  }
  extensionParams(g:Generics,vars:Variables){
    const bounds=new Map<string,string>();
    for(const p of g.params){
      const key=parameterId(p),on=vars.get(key);
      if(on?.traitKey){
        const selected=this.selected.get(on.traitKey);
        ensure(selected,"unverified receiver bound "+key);
        bounds.set(key,selected.head);
      }
    }
    return bounds;
  }
  data(d:Data){
    const cached=this.dataScopes.get(d);
    if(cached)return cached;
    ensure(!this.pending.has(d),"recursive data constraint "+d.name);
    this.pending.add(d);
    try{
      const g=inlineBounds(d);
      const vars=this.parameters(g,variables(g)),heads=this.extensionParams(g,vars);
      const scope={vars,heads};
      this.dataScopes.set(d,scope);
      return scope;
    }finally{this.pending.delete(d);}
  }
  defaults(d:Data){
    const cached=this.dataDefaults.get(d);
    if(cached)return cached;
    const {vars}=this.data(d);
    ensure(!this.pending.has(d),"recursive default arguments "+d.name);
    this.pending.add(d);
    try{
      const defaults=new Map<string,string>(),prior:Variables=new Map();
      for(const p of d.params){
        const key=parameterId(p),self=vars.get(key)!;
        if(p.kind==="type"&&p.default){
          const value=this.space.resolve(p.default,prior);
          if(value===self){
            // The equality D: Delegate<Context=I> is in force here. It
            // verifies the slot, but the declaration's default refers to
            // D["Context"], not to the parameter currently being defined.
            const path=p.default.kind==="path"&&p.default.path;
            ensure(path&&!path.call&&path.args.every(a=>!a.length),"invalid default projection "+key);
            const origin=path.qualifier?.type;
            const receiver=origin?origin.kind==="path"&&origin.path.segments.length===1&&origin.path.segments[0]:
              path.segments.length===2&&path.segments[0];
            const t=receiver&&prior.get(ident(receiver));
            const b=t&&t.traitKey&&this.selected.get(t.traitKey),name=path.segments.at(-1)!;
            ensure(t&&b instanceof ParameterInput&&b.targets.get(name)===self,
              "unverified default projection "+key);
            defaults.set(key,t.name+"["+JSON.stringify(ident(name))+"]");
          }else{
            if(self.traitKey)this.verify(key,this.selected.get(self.traitKey)!,new Map(vars).set(key,value));
            defaults.set(key,this.space.spelling(value));
          }
        }else ensure(!defaults.size,"required parameter after default "+key);
        prior.set(key,self);
      }
      this.dataDefaults.set(d,defaults);
      return defaults;
    }finally{this.pending.delete(d);}
  }
  complete(d:Data,provided:Term[]){
    if(provided.length>=d.params.length)return provided;
    const defaults=this.defaults(d);
    const vars:Variables=new Map(),args=provided.slice();
    for(const [i,p] of d.params.entries()){
      const key=parameterId(p);
      if(!args[i]){
        ensure(p.kind==="type"&&p.default&&defaults.has(key),"incorrect arity for "+d.name);
        args.push(this.space.resolve(p.default,vars));
      }
      vars.set(key,args[i]);
    }
    return args;
  }
  application(t:Term){
    const d=t.def;
    if(!t.binding&&(d?.kind==="struct"||d?.kind==="enum")&&
        (d.predicates.length||d.params.some(p=>p.kind==="type"&&p.bounds.length))){
      const {vars,heads}=this.data(d),actual=argumentsOf(t);
      for(const name of heads.keys()){
        const bound=this.selected.get(vars.get(name)!.traitKey!)!;
        this.verify(name,bound,actual);
      }
    }
    return t;
  }
  private verify(name:string,b:Bound|ParameterInput,concrete:Variables){
    const actual=concrete.get(name);
    ensure(actual&&!actual.borrow,"missing trait receiver "+name);
    const args=[...b.args,...b instanceof ParameterInput?[]:b.associated].map(t=>substitute(t,concrete));
    const required=actual.traitKey&&this.selected.get(actual.traitKey);
    if(required){
      ensure((b instanceof ParameterInput)===(required instanceof ParameterInput),"different bound "+name);
      if(b instanceof ParameterInput&&required instanceof ParameterInput){
        for(const [slot,target] of b.targets){
          const actual=required.targets.get(slot);
          ensure(actual&&sameProjectedType(actual,substitute(target,concrete)),"different binding "+name+"::"+slot);
        }
      }
      const values=[...required.args,...required instanceof ParameterInput?[]:required.associated];
      ensure(sameBinding(required.trait,b.trait)&&equalArguments(values,args),"different trait argument "+name);
    }else if(b instanceof ParameterInput){
      const owner=actual.projection?.source?.traitKey;
      const source=owner&&this.selected.get(owner);
      if(source instanceof ParameterInput)source.proveProjection(actual,b,args,concrete);
      else if(actual.binding){
        const targets=new Map([...b.targets].map(([k,t])=>[k,substitute(t,concrete)]));
        const slots=parameterEvidence(this.space,b,actual,args,targets);
        if(slots.size)concrete.set(name,{...actual,evidence:{input:b.evidence,slots}});
      }else throw SyntaxError("unverified concrete constraint "+b.trait.name);
    }
    else if(actual.binding)this.external(actual,b,args);
    else ensure(this.space.traits.implements(actual,b.trait,args),
      "unverified implementation of "+b.trait.name+" for "+actual.name);
  }
  constrain(sig:Signature){
    const bounds=new Map<string,Bound|ParameterInput>();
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
      for(const [name,b] of bounds)this.verify(name,b,concrete);
    };
  }
  associated(on:Term,name:string,qualified?:Qualified){
    const bound=on.traitKey&&this.selected.get(on.traitKey);
    if(bound instanceof ParameterInput)return bound.associated(on,name,qualified);
    if(bound){
      if(qualified)ensure(sameBinding(qualified.trait,bound.trait)&&equalArguments(bound.args,qualified.args),
        "incorrect qualified trait for "+name);
      const i=Array.from(bound.api.associated.keys()).indexOf(name);
      ensure(i>=0,"undeclared associated type "+name);
      return bound.associated[i];
    }
  }
  private external(on:Term,b:Bound,args:Term[]){
    const {space}=this;
    const hit=space.infer.implementation(on,b.trait,args.slice(0,b.args.length));
    ensure(hit&&!hit.impl.negative,"missing bound implementation "+b.trait.name);
    new BodyObligations(space.infer).checkImplementation(on,hit);
    const impl=bodyDeclaration(hit.impl,{signaturesOnly:true});
    ensure(impl.kind==="impl","expected an implementation");
    const {items}=traitParts(b.api,impl);
    const vars=new Map(hit.vars);
    traitTargets(items,vars,ty=>space.resolve(ty,vars,hit.owner));
    let i=b.args.length;
    for(const name of b.api.associated.keys())
      ensure(sameProjectedType(vars.get("Self::"+name)!,args[i++]),"wrong associated type "+name);
    // Publish each method required by the generic constraint, including
    // methods not called at this particular instantiation.
    for(const key of b.api.methods.keys()){
      const sig=space.inputMethod(on,key,true,{trait:b.trait,implementation:impl.row});
      ensure(sig?.traitGuard&&sig.verify,"missing bound method "+key);
      sig.verify(new Map(),sig.args);
    }
  }
  method(t:Term,name:string):Signature|undefined{
    const key=t.projection?.source?.traitKey,outer=key&&this.selected.get(key);
    if(outer instanceof ParameterInput)return outer.projected(t,name);
    const b=t.traitKey&&this.selected.get(t.traitKey);
    if(!b)return;
    if(b instanceof ParameterInput)return b.method(t,name);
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
