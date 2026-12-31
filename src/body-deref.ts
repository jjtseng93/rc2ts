// A remote value supplies its actual Deref methods. The private path is
// proof of the selected place, never a property of the published input.
import {bodyDeclaration,type Field,type ImplItem} from "./body-declarations";
import {BodyInference,type InferredTerm} from "./body-inference";
import {visibleTraitMethod} from "./body-trait-input";
import {BodyObligations,sameProjectedType,sameRow} from "./body-obligations";
import {argumentsOf,plain,type Term,type Variables} from "./body-values";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import {functionHeader} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import {identifierName,identifierToken} from "./rust-tokens";

type Hit={owner:RecordScope;impl:ImplItem;vars:Variables};
type Projection={hit:Hit;keys:string[];target:Term;optional:boolean};
export type DerefStep={receiver:Term;target:Term;formal:Term;mutable:()=>void};
function check(ok:unknown,message:string):asserts ok{if(!ok)throw SyntaxError(message);}
export function derefTrait(mutable:boolean){
  const name=mutable?"DerefMut":"Deref";
  return (b:RecordBinding)=>(b.kind==="external"||b.kind==="trait"&&!b.owner.local)&&
    /^(?:std|core)::ops::(?:deref::)?(Deref(?:Mut)?)$/.exec(b.external??"")?.[1]===name;
}
function bare(t:Term){
  while(t.borrow)t=plain(t);
  return t;
}
function shared(t:Term){
  while(t.borrow){
    if(t.borrow==="shared")return true;
    t=plain(t);
  }
  return false;
}
function size(t:Term):number{return 1+t.args.reduce((n,a)=>n+size(a),0);}
function progress(t:Term,outer:Term[]){
  const b=t.binding;
  check(b&&!outer.some(x=>sameBinding(x.binding,b)&&size(x)<=size(t)),"recursive Deref target "+t.name);
}
function instantiate(t:InferredTerm,vars:Variables):Term{
  if(t.parameter&&!t.borrow){
    const value=vars.get(t.name);
    check(value,"unbound projection parameter "+t.name);
    return value;
  }
  if(t.borrow){
    const base=instantiate(plain(t),vars);
    const lifetime=t.lifetime&&instantiate(t.lifetime,vars);
    const result:InferredTerm={...base,borrow:t.borrow,lifetime,pointee:base.borrow?base:undefined};
    return result;
  }
  return {...t,args:t.args.map(a=>instantiate(a,vars))};
}
function path(row:string[]){
  let i=0;
  const borrow=row[i]==="&";
  if(borrow)i++;
  const mutable=borrow&&row[i]==="mut";
  if(mutable)i++;
  check(row[i++]==="self","expected Deref field access");
  const optional=!borrow&&row.length>=i+10&&row.at(-8)==="."&&
    (row.at(-7)==="as_ref"||row.at(-7)==="as_mut")&&row.slice(-6).join("")==="().unwrap()";
  const end=optional?row.length-8:row.length;
  const keys:string[]=[];
  while(i<end){
    const key=row[i+1];
    check(row[i]==="."&&(identifierToken(key)||/^(0|[1-9]\d*)$/.test(key)),"computed Deref accessor");
    keys.push(identifierName(key));
    i+=2;
  }
  check(keys.length,"empty Deref field path");
  return {borrow,mutable:optional?row.at(-7)==="as_mut":mutable,keys,optional};
}

export class BodyDeref{
  private readonly reader:BodyInference;
  private readonly cache=new WeakMap<Term,DerefStep|null>();
  constructor(readonly infer:BodyInference,readonly obligations:BodyObligations){
    this.reader=new BodyInference(infer.scope);
  }
  private accessor(receiver:Term,outer:Term[],base?:Projection):Projection|undefined{
    const mutable=!!base,name=mutable?"deref_mut":"deref";
    const hit=this.reader.externalImplementation(receiver,derefTrait(mutable));
    if(!hit)return;
    check(!this.reader.method(receiver,name,{strict:true,static:false})&&
      !this.reader.field(receiver,name,undefined,this.infer.scope,true),"ambiguous "+name+" member");
    this.obligations.checkImplementation(receiver,hit);
    const {owner,vars}=hit;
    const impl=bodyDeclaration(hit.impl,{signaturesOnly:true});
    check(impl.kind==="impl"&&!impl.vis&&!impl.modifiers.length&&impl.items.length===(mutable?1:2)&&
      [impl,...impl.items].every(i=>!i.vis&&i.attrs.every(a=>metadataAttribute(a))),"invalid "+name+" implementation");
    const targetDecl=impl.items.find(i=>i.kind==="type"&&i.name==="Target");
    const fn=impl.items.find(i=>i.kind==="fn"&&i.name===name);
    check(fn?.kind==="fn"&&!fn.modifiers.length&&!fn.params.length&&!fn.predicates.length&&
      !fn.variadic&&!fn.args.length&&fn.receiver?.kind===(mutable?"mut":"shared")&&
      !fn.receiver.lifetime&&!fn.receiver.type&&fn.result?.kind==="reference"&&
      fn.result.mutable===mutable&&!fn.result.lifetime,"invalid "+name+" signature");
    let target:Term;
    if(base)target=base.target;
    else{
      check(targetDecl?.kind==="type"&&targetDecl.target&&!targetDecl.params.length&&
        !targetDecl.predicates.length&&!targetDecl.bounds.length&&!targetDecl.modifiers.length,"invalid Deref target");
      target=this.infer.resolve(targetDecl.target,vars,owner);
    }
    const ret=fn.result.target;
    if(ret.row.join(" ")!=="Self :: Target")
      check(sameProjectedType(this.reader.resolve(ret,vars,owner),target),"inconsistent "+name+" return type");
    const h=functionHeader(fn.row,fn.start);
    check(h&&fn.row[h.body]==="{"&&fn.row.at(-1)==="}","missing "+name+" accessor");
    const access=path(fn.row.slice(h.body+1,-1));
    check(!access.borrow&&!access.optional||access.mutable===mutable,"incorrect "+name+" borrow");
    if(base)check(sameRow(base.keys,access.keys)&&base.optional===access.optional,"inconsistent DerefMut place");
    // Resolve storage as the impl author. The caller may only access
    // members of Target that are visible in its own module.
    const provider=new BodyInference(owner);
    let stored=receiver;
    for(const key of access.keys){
      check(!mutable||!shared(stored),"DerefMut through shared input");
      const field=provider.field(stored,key,undefined,owner,true);
      check(field,"unknown "+name+" field "+key);
      stored=field.type;
    }
    if(access.optional){
      // The receiver supplies the unwrap, including its panic when the
      // value was already taken. Only project the type of the live place.
      check(stored.name==="Option"&&!stored.binding&&!stored.def&&!stored.parameter&&!stored.borrow&&
        stored.args.length===1,"expected Option storage for "+name);
      stored=stored.args[0];
    }else if(!access.borrow){
      check(stored.borrow&&(!mutable||stored.borrow==="mut"),"expected borrowed "+name+" field");
      stored=plain(stored);
    }
    // &self.field can itself coerce through one or more reference,
    // Box or verified Deref layers. Do not publish any of these details.
    const stack=[...outer,receiver];
    while(!sameProjectedType(stored,target)){
      if(stored.borrow){
        check(!mutable||stored.borrow==="mut","DerefMut through shared storage");
        stored=plain(stored);
      }else if(stored.name==="Box"&&!stored.binding&&!stored.def&&!stored.parameter&&stored.args.length===1){
        stored=stored.args[0];
      }else{
        check(stored.binding,"inconsistent "+name+" storage");
        const nested=new BodyDeref(provider,new BodyObligations(provider)).projection(stored,stack);
        check(nested,"inconsistent "+name+" storage");
        if(mutable)nested.mutable();
        stack.push(stored);
        stored=nested.target;
      }
    }
    return {hit,keys:access.keys,target,optional:access.optional};
  }
  step(t:Term):DerefStep|undefined{
    const entry=this.cache.get(t);
    if(entry!==undefined)return entry??undefined;
    const result=this.projection(t,[]);
    this.cache.set(t,result??null);
    return result;
  }
  private projection(t:Term,outer:Term[]):DerefStep|undefined{
    const receiver=bare(t);
    if(!receiver.binding)return;
    progress(receiver,outer);
    const actual=this.accessor(receiver,outer);
    if(!actual)return;
    const generic=this.reader.generic(receiver),formal=this.accessor(generic,outer);
    const verify=(a:Projection|undefined,b:Projection|undefined)=>{
      check(a&&b&&a.hit.owner===b.hit.owner&&sameRow(a.hit.impl.row,b.hit.impl.row)&&
        sameRow(a.keys,b.keys)&&sameProjectedType(instantiate(b.target,argumentsOf(receiver)),a.target),
        "specialized or inconsistent Deref implementation for "+receiver.name);
    };
    verify(actual,formal);
    return {receiver,target:actual.target,formal:formal!.target,mutable:()=>{
      check(!shared(t)&&!shared(actual.target),"DerefMut through shared receiver");
      verify(this.accessor(receiver,outer,actual),this.accessor(generic,outer,formal));
    }};
  }
  private lookup<T>(t:Term,mutable:boolean,select:(receiver:Term)=>T|undefined){
    const steps:DerefStep[]=[];
    let receiver=t;
    while(receiver.binding){
      const value=select(receiver);
      if(value)return {receiver,value,steps};
      progress(receiver,steps.map(s=>s.receiver));
      const step=this.step(receiver);
      if(!step)return;
      steps.push(step);
      const writable=mutable&&!shared(receiver)&&!shared(step.target);
      receiver={...bare(step.target),borrow:writable?"mut":"shared"};
    }
  }
  field(t:Term,key:string,fields?:Field[]){
    return this.lookup(t,true,r=>this.infer.field(r,key,fields,this.infer.scope,true));
  }
  method(t:Term,key:string,mutable:boolean){
    return this.lookup(t,mutable,r=>this.infer.method(r,key,{mutable,static:false,strict:true})??
      visibleTraitMethod(this.infer,r,key,mutable));
  }
}
