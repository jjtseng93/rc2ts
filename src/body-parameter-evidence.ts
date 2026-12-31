// A concrete argument to a projected trait still needs an actual impl.
// Verify all members in the declaring modules, including associated
// constants and static methods that cannot be called through a value.
import type {RecordBinding,RecordScope} from "./record-index";
import type {BodyBound} from "./body-type";
import {bodyDeclaration,type ConstItem,type FnItem,type ImplItem,type TraitItem,type TypeItem} from "./body-declarations";
import type {StandardBindings} from "./body-standard-bindings";
import {BodyInference,type InferredTerm} from "./body-inference";
import {BodyObligations,sameProjectedType,sameRow} from "./body-obligations";
import {markerBounds,verifyMarkers} from "./body-marker-bounds";
import {matchTraitMethod,traitTargets} from "./body-traits";
import {metadataAttribute} from "./item-attributes";
import {sameBinding} from "./input-shapes";
import {ensure} from "./body-inputs";
import {ident,parameterId,term,type Term,type Variables} from "./body-values";

type Requirement={trait:RecordBinding;def:TraitItem};

// Formatting types have no body projection. They may occur in an input
// signature when both paths resolve to these exact standard declarations.
function checking(owner:RecordScope){
  const reader=new BodyInference(owner);
  reader.runtime={
    external(b,args){
      if(b.external==="core::fmt::Result"&&b.kind==="type"&&!args.length||
         b.external==="core::fmt::Formatter"&&b.kind==="struct"&&args.length===1&&args[0].region)
        return term(b.external,...args);
    },
    syntax(){return undefined;},
    projection(){return undefined;}
  };
  return reader;
}
function exact(a:InferredTerm,b:InferredTerm):boolean{
  return sameProjectedType(a,b)&&a.lifetime?.name===b.lifetime?.name&&
    a.args.every((t,i)=>exact(t,b.args[i]))&&(!a.pointee||!!b.pointee&&exact(a.pointee,b.pointee));
}
function method(fn:FnItem){
  ensure(!fn.vis&&!fn.modifiers.length&&!fn.variadic&&!fn.receiver?.type&&!fn.predicates.length&&
    fn.params.every(p=>p.kind!=="const"&&!p.attrs.length&&!p.bounds.length&&(p.kind==="lifetime"||!p.default))&&
    fn.attrs.every(a=>metadataAttribute(a))&&fn.args.every(a=>a.attrs.every(b=>metadataAttribute(b,"member"))),
    "invalid constraint method "+fn.name);
}
function debug(on:Term){
  const owner=on.binding?.owner;
  ensure(on.binding&&owner&&!on.args.length,"generic debug witness "+on.name);
  const reader=checking(owner);
  let found=false;
  for(const d of owner.source().implementations){
    const header=d.row.slice(d.start,d.row.indexOf("{",d.start));
    if(!header.includes("Debug")||!header.includes(on.binding.name))continue;
    const candidate=bodyDeclaration(d,{signaturesOnly:true});
    if(candidate.kind!=="impl"||candidate.trait?.kind!=="path"||candidate.self.kind!=="path"||
       !sameBinding(owner.find(candidate.self.path.segments),on.binding))continue;
    const p=candidate.trait.path;
    if(owner.find(p.segments)?.external!=="core::fmt::Debug")continue;
    ensure(!found&&!p.call&&!p.qualifier&&p.args.every(a=>!a.length)&&!candidate.vis&&!candidate.modifiers.length&&
      !candidate.negative&&!candidate.params.length&&!candidate.predicates.length&&candidate.items.length===1&&
      candidate.attrs.every(a=>metadataAttribute(a))&&exact(reader.resolve(candidate.self,new Map()),on),
      "invalid Debug implementation "+on.name);
    const fn=candidate.items[0];
    ensure(fn.kind==="fn"&&fn.name==="fmt"&&fn.args.length===1&&fn.receiver?.kind==="shared"&&!fn.receiver.lifetime&&
      !fn.params.length&&fn.row.at(-1)==="}","missing Debug method "+on.name);
    method(fn);
    const arg=reader.resolve(fn.args[0].type,new Map()),out=reader.resolve(fn.result,new Map());
    ensure(arg.borrow==="mut"&&(!arg.lifetime||arg.lifetime.name==="$_")&&!arg.pointee&&arg.name==="core::fmt::Formatter"&&arg.args[0]?.name==="$_"&&
      !out.borrow&&out.name==="core::fmt::Result","invalid Debug signature "+on.name);
    found=true;
  }
  ensure(found,"missing Debug witness "+on.name);
}
// Deriving a subtrait also requires every corresponding supertrait.
// A syntactic Copy without a Clone proof cannot establish either one.
function derived(on:Term,name:string):boolean{
  const owner=on.binding?.owner;
  if(!owner||on.args.length||!owner.prelude(name)||owner.macro([name])||
     !on.def?.attrs.some(a=>a[0]==="derive"&&a[1]==="("&&a.some((t,i)=>t===name&&
       ["(",","].includes(a[i-1])&&[")",","].includes(a[i+1]))))return false;
  switch(name){
    case "Copy":return derived(on,"Clone");
    case "Eq":case "PartialOrd":return derived(on,"PartialEq");
    case "Ord":return derived(on,"Eq")&&derived(on,"PartialOrd");
    default:return true;
  }
}
function standard(bounds:BodyBound[],scope:RecordScope,on:Term,reader:BodyInference){
  const markers:BodyBound[]=[];
  const seen=new Set<string>();
  for(const bound of bounds){
    if(bound.kind==="trait"&&!bound.negative&&!bound.optional&&!bound.constant&&!bound.async&&!bound.binders.length){
      const p=bound.path,b=scope.find(p.segments),id=p.segments.join("::");
      const name=b?.kind==="trait"&&b.external==="core::fmt::Debug"?"Debug":!b&&scope.prelude(id)&&
        ["Copy","Clone","PartialEq","Eq","PartialOrd","Ord"].includes(id)?id:undefined;
      if(name){
        ensure(!p.call&&!p.qualifier&&p.args.every(a=>!a.length)&&!seen.has(name),"invalid supertrait "+name);
        seen.add(name);
        if(derived(on,name))continue;
        ensure(name==="Debug","missing derived supertrait "+name);
        debug(on);
        continue;
      }
    }
    markers.push(bound);
  }
  verifyMarkers(markerBounds(markers,scope,on.name),on,reader);
}
function constant(member:ConstItem,ty:Term,scope:RecordScope){
  ensure(!member.mutable&&!member.vis&&!member.modifiers.length&&member.attrs.every(a=>metadataAttribute(a))&&
    member.row.at(-1)===";"&&member.row.at(-3)==="=","missing constant initializer "+member.name);
  const value=member.row.at(-2);
  ensure(!ty.binding&&!ty.def&&!ty.borrow&&!ty.parameter&&
    (ty.name==="bool"&&(value==="true"||value==="false")||
     ty.name==="Option"&&ty.args.length===1&&value==="None"&&scope.prelude("None")&&!scope.find(["None"])),
    "unsupported constant initializer "+member.name);
}

function implementation(space:StandardBindings,b:Requirement,on:Term,args:Term[]){
  const {trait,def}=b;
  ensure(on.binding?.owner.local&&on.def?.kind==="struct"&&!on.borrow&&!on.parameter&&on.binding.owner!==space.ctx.scope&&
    trait.owner.local&&trait.owner!==space.ctx.scope&&def.kind==="trait"&&def.name===trait.name&&!def.alias&&
    !def.modifiers.length&&def.attrs.every(a=>metadataAttribute(a))&&!def.predicates.length&&
    args.length===def.params.length,"unverified parameter evidence "+trait.name);
  const hit=space.infer.implementation(on,trait,args);
  ensure(hit&&hit.owner.local,"missing concrete implementation "+trait.name+" for "+on.name);
  const {owner}=hit,reader=checking(owner),formal:Variables=new Map([["Self",on]]),vars=new Map(hit.vars);
  const impl=bodyDeclaration(hit.impl,{signaturesOnly:true});
  ensure(impl.kind==="impl"&&!impl.negative&&!impl.vis&&!impl.modifiers.length&&impl.trait?.kind==="path"&&
    impl.attrs.every(a=>metadataAttribute(a))&&impl.params.every(p=>p.kind!=="const"&&!p.attrs.length)&&
    vars.has("Self")&&exact(vars.get("Self")!,on)&&exact(reader.resolve(impl.self,vars),on),
    "different concrete receiver "+on.name);
  const path=impl.trait.path;
  ensure(!path.call&&!path.qualifier&&path.args.slice(0,-1).every(a=>!a.length)&&
    sameBinding(owner.find(path.segments),trait),"different concrete trait "+trait.name);
  const head=reader.resolve(impl.trait,vars);
  ensure(head.args.length===args.length&&head.args.every((t,i)=>exact(t,args[i])),"wrong concrete trait arguments");
  for(const [i,p] of def.params.entries()){
    ensure(p.kind!=="const"&&!p.attrs.length&&!p.bounds.length&&(p.kind==="lifetime"||!p.default)&&
      (p.kind==="lifetime")===!!args[i].region,"unverified trait parameter "+p.name);
    formal.set(parameterId(p),args[i]);
  }
  new BodyObligations(space.infer).checkImplementation(on,hit);
  standard(def.bounds,trait.owner,on,reader);
  const items=new Map<string,ImplItem["items"][number]>(),types=new Map<string,TypeItem>();
  for(const item of impl.items){
    ensure((item.kind==="fn"||item.kind==="type"||item.kind==="const")&&!item.vis&&!item.modifiers.length&&
      item.attrs.every(a=>metadataAttribute(a))&&!items.has(item.name),"invalid implementation member");
    items.set(item.name,item);
    if(item.kind==="type"){
      ensure(item.target&&!item.params.length&&!item.predicates.length&&!item.bounds.length,
        "invalid associated type "+item.name);
      types.set(item.name,item);
    }
  }
  traitTargets(types,vars,t=>reader.resolve(t,vars));
  const slots=new Map<string,Term>(),methods=new Set<string>();
  for(const [name] of types){
    const key="Self::"+name,t=vars.get(key)!;
    formal.set(key,t);
    slots.set(name,t);
  }
  for(const member of def.items){
    ensure((member.kind==="fn"||member.kind==="type"||member.kind==="const")&&!member.vis&&
      !member.modifiers.length&&member.attrs.every(a=>metadataAttribute(a)),"invalid trait contract");
    const actual=items.get(member.name);
    ensure(actual&&items.delete(member.name),"missing concrete member "+member.name);
    if(member.kind==="fn"){
      ensure(actual.kind==="fn"&&actual.row.at(-1)==="}","missing concrete method "+member.name);
      method(member);
      method(actual);
      matchTraitMethod(reader,trait.owner,member,formal,actual,vars);
      if(member.receiver)methods.add(ident(member.name));
    }else if(member.kind==="type"){
      ensure(actual.kind==="type"&&!member.params.length&&!member.predicates.length&&!member.target,
        "invalid trait member "+member.name);
      standard(member.bounds,trait.owner,slots.get(member.name)!,reader);
    }else{
      const ty=reader.resolve(member.type,formal,trait.owner);
      ensure(actual.kind==="const"&&!member.mutable&&exact(ty,reader.resolve(actual.type,vars)),
        "different constant type "+member.name);
      constant(actual,ty,owner);
    }
  }
  ensure(!items.size,"extra concrete member in "+trait.name);
  return {owner,row:impl.row,slots,methods};
}

export function parameterEvidence(space:StandardBindings,b:Requirement,on:Term,args:Term[],targets:Map<string,Term>){
  const actual=implementation(space,b,on,args);
  for(const [name,target] of targets){
    const value=actual.slots.get(name);
    ensure(value&&exact(value,target),"wrong associated type "+name);
  }
  const generic=space.infer.generic(on);
  const rebase=(a:Term):Term=>{
    if(a.parameter||a.region&&a.name!=="$static"){
      const positions=on.args.flatMap((v,i)=>exact(v,a)?[i]:[]);
      ensure(positions.length===1,"unbound input parameter "+a.name);
      return generic.args[positions[0]];
    }
    return {...a,args:a.args.map(rebase),pointee:a.pointee&&rebase(a.pointee)};
  };
  const params=args.map(rebase),projection=implementation(space,b,generic,params);
  ensure(actual.owner===projection.owner&&sameRow(actual.row,projection.row),"different projected implementation");
  space.provenParameter(generic,b.trait,params,projection.slots,projection.methods);
  return new Map([...actual.slots].map(([k,v])=>[ident(k),v]));
}
