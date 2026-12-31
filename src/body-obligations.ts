// Check an input method twice. The invoked signature is instantiated in
// the caller. The published signature lives in the receiver's declaration
// and can refer only to its parameters and its own remaining binders.
import {specializeInput} from "./body-specialized";
import {proveFrom} from "./body-into";
import type {Term,Variables,Definition} from "./body-values";
import {BodyInference,type InferredMethod,type InferredTerm} from "./body-inference";
import {bodyDeclaration,type Generics,type ImplItem} from "./body-declarations";
import type {BodyBound,BodyParam,BodyType} from "./body-type";
import type {RecordBinding,RecordScope} from "./record-index";
import {sameBinding} from "./input-shapes";
import {tsName} from "./rust-tokens";
import {sameContainer} from "./body-containers";

export type MethodProjection={params:string[];args:Term[];result:Term;on?:Term};
type Bound={on:Term;source:RecordScope;trait:RecordBinding|string;args:Term[]};
type Frame={impl:ImplItem;size:number};
function check(ok:unknown,message:string):asserts ok{if(!ok)throw SyntaxError(message);}
const key=(p:BodyParam)=>p.kind==="lifetime"?"$"+p.name:tsName(p.name);
const numeric=/^(?:[ui](?:8|16|32|64|128|size)|f(?:32|64))$/;
const simple=(t:Term)=>!t.def&&!t.binding&&!t.borrow&&!t.parameter&&(numeric.test(t.name)||["bool","char","()"].includes(t.name));
const prelude=new Set(["Copy","Clone","Eq","PartialEq","Ord","PartialOrd","Sized","AsRef"]);
const standard=new Map([
  ["convert::AsRef","AsRef"],["marker::Copy","Copy"],["clone::Clone","Clone"],["cmp::Eq","Eq"],["cmp::PartialEq","PartialEq"],
  ["cmp::Ord","Ord"],["cmp::PartialOrd","PartialOrd"],["marker::Sized","Sized"],["hash::Hash","Hash"]
]);
function same(a:Term,b:Term):boolean{
  if(a===b)return true;
  if(a.word!==b.word||!sameContainer(a,b))return false;
  if(a.binding||b.binding){
    if(!b.binding||!sameBinding(a.binding,b.binding))return false;
  }else if(a.name!==b.name||!!a.parameter!==!!b.parameter||!!a.region!==!!b.region||a.length!==b.length)return false;
  if(a.borrow!==b.borrow||!!a.pointee!==!!b.pointee||a.pointee&&b.pointee&&!same(a.pointee,b.pointee))return false;
  const left=(a as InferredTerm).lifetime,right=(b as InferredTerm).lifetime;
  if(left&&right&&!same(left,right))return false;
  return a.args.length===b.args.length&&a.args.every((t,i)=>same(t,b.args[i]));
}
function compatible(found:Term,want:Term){
  if(found.name==="!"&&!found.binding)return true;
  return same(found.borrow==="mut"&&want.borrow==="shared"?{...found,borrow:"shared"}:found,want);
}
function equalBound(a:Bound,b:Bound){
  return (typeof a.trait==="string"||typeof b.trait==="string"?a.trait===b.trait:sameBinding(a.trait,b.trait))&&
    same(a.on,b.on)&&a.args.length===b.args.length&&a.args.every((t,i)=>same(t,b.args[i]));
}
// Only a witness tied to an enclosing lifetime can justify restricting
// an otherwise generic method. Independent bounds must still follow from
// the receiver declaration, even if one caller happens to satisfy them.
function tied(receiver:Term,b:Bound){
  const references=(a:Term):boolean=>a.region?receiver.args.some(p=>same(p,a)):a.args.some(references);
  return typeof b.trait!=="string"&&b.on.parameter&&!b.on.region&&
    receiver.args.some(p=>same(p,b.on))&&b.args.some(references);
}
function size(t:Term):number{return 1+t.args.reduce((n,v)=>n+size(v),0);}
function anonymous(t:Term):boolean{return !!t.region&&t.name==="$_"||t.args.some(anonymous);}
function substitute(t:InferredTerm,vars:Variables):Term{
  const x=t.parameter&&vars.get(t.name);
  if(x)return t.borrow?{...x,borrow:t.borrow,pointee:x.borrow?x:undefined}:x;
  if(!t.args.length&&!t.pointee)return t;
  return {...t,args:t.args.map(a=>substitute(a,vars)),pointee:t.pointee&&substitute(t.pointee,vars)};
}
function lifetime(name:string,vars:Variables):Term{
  const id="$"+name;
  if(name==="static")return {name:id,args:[],region:true};
  const out=vars.get(id);
  check(out?.region&&out.name!=="$_","unidentified lifetime "+name);
  return out;
}
function rebase(t:Term,receiver:Term,generic:Term):Term{
  if(t.parameter||t.region){
    if(t.region&&t.name==="$static")return t;
    const indices=receiver.args.flatMap((a,i)=>same(t,a)?[i]:[]);
    check(indices.length===1&&t.name!=="$_","input argument escapes its binder "+t.name);
    return generic.args[indices[0]];
  }
  return {...t,args:t.args.map(x=>rebase(x,receiver,generic)),pointee:t.pointee&&rebase(t.pointee,receiver,generic)};
}
function constrained(g:Generics){
  return g.predicates.length!==0||g.params.some(p=>p.kind==="const"||p.bounds.length!==0);
}
export function requiredMembers(trait:RecordBinding,definition:Definition,impl:ImplItem){
  check(definition.kind==="trait"&&!definition.alias,"expected trait "+trait.name);
  const required=definition.items.filter(m=>m.kind==="fn"?m.row.at(-1)===";":
    m.kind==="type"?!m.target:m.kind==="const"?!m.row.includes("="):true);
  if(!required.length)return;
  const block=bodyDeclaration(impl,{signaturesOnly:true});
  check(block.kind==="impl","invalid trait impl");
  for(const member of required){
    check(member.kind==="fn"||member.kind==="type"||member.kind==="const","unresolved trait member "+trait.name);
    const matches=block.items.filter(item=>item.kind===member.kind&&"name" in item&&item.name===member.name);
    const item=matches[0];
    check(matches.length===1&&!item.vis,"missing or duplicate trait member "+member.name);
    if(member.kind==="fn"){
      check(item.kind==="fn"&&item.row.at(-1)==="}"&&item.receiver?.kind===member.receiver?.kind&&
        item.args.length===member.args.length&&item.variadic===member.variadic&&
        item.params.length===member.params.length&&item.params.every((p,i)=>p.kind===member.params[i].kind),
        "incompatible method "+member.name);
    }else if(member.kind==="type"){
      check(item.kind==="type"&&item.target&&item.params.length===member.params.length,"missing associated type "+member.name);
    }else check(item.kind==="const"&&item.row.includes("="),"missing associated constant "+member.name);
  }
}
function sameRow(a:string[],b:string[]){
  return a===b||a.length===b.length&&a.every((v,i)=>v===b[i]);
}
export {same as sameProjectedType,sameRow};

export class BodyObligations{
  // Proof-only names are not additional imports of the translated body.
  private readonly reader:BodyInference;
  constructor(readonly infer:BodyInference){this.reader=new BodyInference(infer.scope);}
  private clauses(g:Generics,vars:Variables,owner:RecordScope){
    const out:Bound[]=[];
    const relaxed=new Set<string>();
    const resolve=(t:BodyType)=>this.reader.resolve(t,vars,this.infer.catalog.scopeOf(t,owner));
    const append=(on:Term,b:BodyBound,parameter?:string)=>{
      if(b.kind==="lifetime"){
        out.push({on,source:owner,trait:"outlives",args:[lifetime(b.name,vars)]});
        return;
      }
      check(b.kind==="trait"&&!b.negative&&!b.constant&&!b.async&&!b.binders.length,
        "unsupported bound "+b.row.join(" "));
      const p=b.path,source=this.infer.catalog.scopeOf(p,owner);
      check(!p.call&&!p.qualifier&&p.args.slice(0,-1).every(args=>!args.length),
        "unresolved callable or associated constraint "+p.row.join(" "));
      const symbol=source.find(p.segments);
      const builtin=symbol?.external&&standard.get(symbol.external.replace(/^(std|core)::/,""));
      const name=p.segments.join("::");
      const trait=builtin||(!symbol&&prelude.has(name)&&source.prelude(name)?name:symbol);
      check(trait&&(typeof trait==="string"||trait.kind==="trait"&&trait.owner.local),"unresolved trait "+name);
      if(b.optional){
        // ?Sized removes the implicit bound on a parameter of this item.
        // It neither proves Sized nor relaxes any neighbouring requirement.
        check(trait==="Sized"&&parameter&&!p.args.at(-1)!.length&&
          g.params.some(v=>v.kind==="type"&&v.name===parameter),"invalid relaxed bound "+name);
        check(!relaxed.has(parameter),"duplicate relaxed bound "+parameter);
        relaxed.add(parameter);
        return;
      }
      const args=p.args.at(-1)!.map(a=>{
        if(a.kind==="lifetime")return lifetime(a.name,vars);
        check(a.kind==="type","unsupported associated constraint "+a.row.join(" "));
        return resolve(a.type);
      });
      out.push({on,source,trait,args});
    };
    for(const p of g.params){
      check(p.kind!=="const"&&!p.attrs.length,"unsupported generic parameter "+p.name);
      if(!p.bounds.length)continue;
      const on=vars.get(key(p))??vars.get(p.name);
      check(on,"unbound parameter "+p.name);
      for(const bound of p.bounds)append(on,bound,p.name);
    }
    for(const p of g.predicates){
      if(p.kind==="lifetime"){
        const on=lifetime(p.name,vars);
        for(const bound of p.bounds)append(on,bound);
      }else{
        check(!p.binders.length,"unsupported higher-ranked constraint");
        const on=resolve(p.type);
        if(p.kind==="equal")check(same(on,resolve(p.value)),"unproven type equality");
        else for(const bound of p.bounds)append(on,bound,p.type.row.length===1?p.type.row[0]:undefined);
      }
    }
    return out;
  }
  private facts(receiver:Term){
    const def=receiver.def,b=receiver.binding;
    if(!b||!def||def.kind==="type"||def.kind==="trait"||!constrained(def))return [];
    const vars:Variables=new Map([["Self",receiver]]);
    def.params.forEach((p,i)=>vars.set(key(p),receiver.args[i]));
    return this.clauses(def,vars,b.owner).filter(f=>f.on.parameter);
  }
  private builtin(b:Bound,name:string):boolean{
    const t=b.on;
    if(name==="outlives")return t.region?!!(t.name==="$static"||same(t,b.args[0])):simple(t);
    if(name==="AsRef"){
      const [target]=b.args;
      return b.args.length===1&&same(target,{name:"str",args:[]})&&!t.pointee&&
        !t.def&&!t.binding&&!t.parameter&&!t.container&&!t.args.length&&
        (t.name==="str"&&t.borrow==="shared"||t.name==="String"&&t.borrow!=="mut");
    }
    if(b.args.length)return false;
    if(simple(t))return !/^f(32|64)$/.test(t.name)||!["Eq","Ord","Hash"].includes(name);
    if(t.borrow)return ["Sized","Copy","Clone"].includes(name)&&(name==="Sized"||t.borrow==="shared");
    if(!t.def||!t.binding||!prelude.has(name)||!t.binding.owner.prelude(name))return false;
    const derives=t.def.attrs.some(a=>a[0]==="derive"&&a[1]==="("&&
      a.some((x,i)=>x===name&&["(",","].includes(a[i-1])&&[",",")"].includes(a[i+1])));
    return derives&&t.args.every((on,i)=>t.def!.params[i].kind!=="type"||this.builtin({...b,on},name));
  }
  private primitive(on:Term,trait:RecordBinding,args:Term[]){
    if(!simple(on)||args.length||!trait.owner.primitive(on.name))return;
    const hits:ImplItem[]=[];
    for(const d of trait.owner.source().implementations){
      const at=d.row.indexOf("{",d.start);
      if(d.row[at-2]!=="for"||d.row[at-1]!==on.name)continue;
      const impl=bodyDeclaration(d,{signaturesOnly:true,member:()=>false});
      if(impl.kind!=="impl"||impl.negative||impl.params.length||impl.predicates.length||impl.trait?.kind!=="path")continue;
      const path=impl.trait.path;
      if(!path.qualifier&&!path.call&&path.args.every(a=>!a.length)&&sameBinding(trait.owner.find(path.segments),trait))
        hits.push(impl);
    }
    if(hits.length===1)return {owner:trait.owner,impl:hits[0],vars:new Map<string,Term>([["Self",on]])};
  }
  private prove(b:Bound,facts:Bound[],stack:Frame[]){
    check(!anonymous(b.on)&&!b.args.some(anonymous),"unresolved lifetime in trait obligation");
    if(facts.some(f=>equalBound(f,b)))return;
    if(typeof b.trait==="string"){
      check(this.builtin(b,b.trait),"unverified "+b.trait+" on "+b.on.name);
      return;
    }
    const hit=this.reader.implementation(b.on,b.trait,b.args,b.source)??this.primitive(b.on,b.trait,b.args);
    check(hit,"missing implementation of "+b.trait.name+" for "+b.on.name);
    requiredMembers(b.trait,this.reader.catalog.declaration(b.trait,b.source),hit.impl);
    const weight=size(b.on)+b.args.reduce((n,a)=>n+size(a),0);
    check(!stack.some(f=>f.impl.row===hit.impl.row&&f.size<=weight),"cyclic trait proof "+b.trait.name);
    const next=[...stack,{impl:hit.impl,size:weight}];
    for(const required of this.clauses(hit.impl,hit.vars,hit.owner))this.prove(required,facts,next);
  }
  // Arguments passed from an enclosing trait may use its indexed
  // supertraits. The proof applies to that Self and those arguments only.
  checkContext(m:InferredMethod,vars:Variables,self:Term,parents:ReadonlyArray<{trait:RecordBinding;args:Term[]}>){
    const facts=parents.map(({trait,args})=>({on:self,source:trait.owner,trait,args}));
    for(const req of this.clauses(m.impl,vars,m.owner))this.prove(req,facts,[]);
    for(const req of this.clauses(m.fn,vars,m.signatureOwner))this.prove(req,facts,[]);
  }
  checkImplementation(receiver:Term,hit:{owner:RecordScope;impl:ImplItem;vars:Variables}){
    if(!constrained(hit.impl))return;
    const facts=this.facts(receiver);
    for(const req of this.clauses(hit.impl,hit.vars,hit.owner))this.prove(req,facts,[]);
  }
  private verify(receiver:Term,m:InferredMethod,vars:Variables,allowRestricted=false){
    let restricted=false;
    if(!constrained(m.impl)&&!constrained(m.fn))return {restricted,bounds:[] as Bound[]};
    const facts=this.facts(receiver);
    const prove=(req:Bound)=>{
      try{this.prove(req,facts,[]);}
      catch(e){
        if(!allowRestricted||!(e instanceof SyntaxError)||!tied(receiver,req))throw e;
        restricted=true;
      }
    };
    for(const req of this.clauses(m.impl,vars,m.owner))prove(req);
    const bounds=this.clauses(m.fn,vars,m.signatureOwner);
    for(const req of bounds)prove(req);
    return {restricted,bounds};
  }
  project(receiver:Term,actual:InferredMethod,formal:InferredMethod,concrete:Variables,provided?:Term[],
          restrict?:{mutable:boolean}):MethodProjection{
    const generic=formal.vars.get("Self"),self=actual.vars.get("Self");
    check(generic&&self&&receiver.binding&&sameBinding(generic.binding,receiver.binding)&&
      same(self,{...receiver,borrow:undefined,pointee:undefined}),"wrong projection receiver");
    check(actual.owner===formal.owner&&actual.signatureOwner===formal.signatureOwner&&
      !!actual.fn.receiver===!!formal.fn.receiver&&sameRow(actual.impl.row,formal.impl.row)&&
      sameRow(actual.fn.row,formal.fn.row)&&actual.fn.params.length===formal.fn.params.length,
      "inconsistent method selection "+actual.fn.name);
    const local:Variables=new Map(),projected:Variables=new Map();
    for(const [i,p] of actual.fn.params.entries()){
      const k=key(p),v=concrete.get(k),q=formal.fn.params[i];
      check(p.kind===q.kind&&p.kind!=="const","mismatched generic "+k);
      if(v)local.set(k,v);
      if(constrained(actual.fn)&&p.kind==="type"){
        check(v,"unbound method argument "+k);
        projected.set(key(q),rebase(v,receiver,generic));
      }
    }
    const forwarded=new Map<number,Term>();
    if(provided){
      check(provided.length===actual.args.length,"wrong argument count "+actual.fn.name);
      actual.args.forEach((t,i)=>{
        const target=substitute(t,local),found=provided[i],trait=actual.conversions?.get(i);
        if(trait?.external==="alloc::string::ToString"&&found.name!=="!"){
          check(sameBinding(formal.conversions?.get(i),trait)&&!found.binding&&!found.def&&!found.parameter&&
            !found.args.length&&!found.pointee&&(found.name==="str"&&found.borrow==="shared"||
              found.name==="String"&&found.borrow!=="mut"),"unverified ToString input "+found.name);
          forwarded.set(i,found);
        }else if(trait?.external==="core::convert::Into"&&!same(found,target)&&found.name!=="!"){
          check(sameBinding(formal.conversions?.get(i),trait),"unverified Into parameter");
          proveFrom(this.infer,trait,target,found,same);
          forwarded.set(i,rebase(found,receiver,generic));
        }else check(compatible(found,target),"mismatched argument "+i+" for "+actual.fn.name);
      });
    }
    this.verify(receiver,actual,new Map([...actual.vars,...local]));
    const {bounds,restricted}=this.verify(generic,formal,new Map([...formal.vars,...projected]),!!restrict);
    if(restricted){
      check(restrict&&!forwarded.size,"missing projection witness");
      return specializeInput(this.infer,this,receiver,actual,restrict.mutable,concrete,provided);
    }
    // Only the published TS parameter shares a spelling. The call above
    // and its return type retain the Rust argument and its borrow.
    const argument=(t:Term)=>{
      const actual=substitute(t,projected);
      if(t.parameter&&!t.borrow&&bounds.some(b=>b.trait==="AsRef"&&b.on===actual&&this.builtin(b,"AsRef")))
        return {name:"String",args:[]};
      return actual;
    };
    return {
      params:formal.fn.params.map(key).filter(k=>!projected.has(k)),
      args:formal.args.map((t,i)=>forwarded.get(i)??argument(t)),result:substitute(formal.result,projected)
    };
  }
}
