// A method from an imported trait must be both visible at the call and
// implemented for the selected receiver. Its signature is interpreted in
// the trait's module, while the impl's arguments belong to the impl module.
import {BodyInference,type InferredMethod} from "./body-inference";
import {bodyDeclaration} from "./body-declarations";
import type {StandardBindings} from "./body-standard-bindings";
import type {RecordBinding} from "./record-index";
import {sameBinding} from "./input-shapes";
import {requiredMembers,sameRow} from "./body-obligations";
import {traitContract,traitParts,traitTargets,matchTraitMethod,traitNeedsSelf} from "./body-traits";
import {ident,parameterId,plain,variables,type Term,type Variables} from "./body-values";
import {ensure} from "./body-inputs";
import {verifyMarkers} from "./body-marker-bounds";
import {types} from "./receiver-types";

export function visibleTraitMethod(reader:BodyInference,receiver:Term,key:string,mutable:boolean){
  const candidates=reader.scope.methodTraits?.(key)??[];
  let result:InferredMethod|undefined;
  for(const trait of candidates){
    if(!trait.owner.local)continue;
    const hit=reader.method(receiver,key,{trait,mutable,static:false,strict:true});
    if(!hit)continue;
    ensure(!result,"ambiguous trait method "+key);
    result=hit;
  }
  if(result)ensure(candidates.every(t=>t.owner.local),"unverified competing trait for "+key);
  return result;
}

export function localName(space:StandardBindings,b:RecordBinding){
  const scope=space.ctx.scope;
  if(sameBinding(scope.find([b.name]),b))return b.name;
  for(const [name,u] of space.sources){
    if(name!=="_"&&sameBinding(scope.find([name]),b)&&sameBinding(scope.find(u.path),b))return name;
  }
  // `use Trait as _` grants method lookup without binding a Rust name.
  // The visible candidate still needs a collision-free TS type witness.
  if(!scope.find([b.name])&&!space.local.has(b.name)&&!space.sources.has(b.name))return b.name;
  throw SyntaxError("missing trait import "+b.name);
}

export function traitGuard(space:StandardBindings,receiver:Term,method:InferredMethod){
  const {trait,owner}=method;
  ensure(trait,"missing trait");
  const decl=space.infer.catalog.declaration(trait);
  ensure(decl.kind==="trait","expected trait "+trait.name);
  const api=traitContract(decl,trait.owner);
  const impl=bodyDeclaration(method.impl,{signaturesOnly:true});
  ensure(impl.kind==="impl"&&impl.trait?.kind==="path"&&!impl.negative,"expected a trait impl");
  requiredMembers(trait,decl,impl);
  const {items,methods,defaults}=traitParts(api,impl);
  const inherited=defaults.find(fn=>fn.name===method.fn.name);
  const member=inherited??methods.get(method.fn.name);
  ensure(member&&sameRow(member.row,method.fn.row)&&method.signatureOwner===(inherited?trait.owner:owner),
    "unverified method "+method.fn.name);
  const provided=impl.trait.path.args.at(-1)!;
  ensure(provided.length===decl.params.length&&provided.every((a,i)=>a.kind===decl.params[i].kind),
    "incorrect generic arguments to "+trait.name);
  const reader=new BodyInference(owner),env=variables(impl);
  const on=reader.resolve(impl.self,env);
  verifyMarkers(api.markers,on,reader);
  env.set("Self",on);
  const params:Variables=new Map([["Self",on]]);
  const args=provided.map((a,i)=>{
    const formal=a.kind==="type"?reader.resolve(a.type,env):space.argument(a,env,owner);
    params.set(parameterId(decl.params[i]),formal);
    if(inherited){
      const arg=method.vars.get(parameterId(decl.params[i]));
      ensure(arg,"missing inherited trait parameter");
      return arg;
    }
    return space.argument(a,method.vars,owner);
  });
  // A default signature binds the trait's parameters, not the impl's.
  // Recover the impl substitution before resolving its associated types.
  const hit=inherited&&space.infer.implementation(plain(receiver),trait,args);
  ensure(!inherited||hit?.owner===owner&&sameRow(hit.impl.row,impl.row),"unverified default method "+method.fn.name);
  // Check the original generic signature first. Only the witness at the
  // call uses the receiver's concrete associated types.
  const concrete=new Map(hit?.vars??method.vars),extra=traitNeedsSelf(api)?[plain(receiver)]:[];
  traitTargets(items,env,t=>reader.resolve(t,env));
  traitTargets(items,concrete,t=>space.resolve(t,concrete,owner));
  for(const name of api.associated.keys()){
    const key="Self::"+name;
    params.set(key,env.get(key)!);
    extra.push(concrete.get(key)!);
  }
  for(const fn of methods.values()){
    const expected=api.methods.get(fn.name);
    ensure(expected,"unexpected method "+fn.name);
    matchTraitMethod(reader,trait.owner,expected,params,fn,env);
  }
  const scope=space.ctx.scope,local=localName(space,trait);
  let head:string;
  if(trait.owner===scope){
    const own=space.local.get(local);
    ensure(own?.kind==="trait"&&sameRow(own.row,decl.row),"unverified local trait "+local);
    head=ident(local)+types([...args,...extra].map(t=>space.spelling(t)));
  }else{
    head=space.inputTrait(trait,[local],args,extra,(name,print)=>space.traits.render(api,name,print));
  }
  // The structural receiver input only publishes the methods in use.
  if(api.methods.size===1)return head;
  ensure(!space.local.has("Pick")&&!space.sources.has("Pick"),"shadowed Pick type");
  return "Pick<"+head+", "+JSON.stringify(ident(method.fn.name))+">";
}
