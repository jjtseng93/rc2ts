// Keep the trait's lexical scope for its signature and the impl's scope
// for the chosen arguments, associated types and executable methods.
import type {FnItem,Generics,ImplItem,Item,TraitItem,TypeItem} from "./body-declarations";
import type {StandardBindings} from "./body-standard-bindings";
import type {RecordBinding,RecordScope} from "./record-index";
import type {BodyType} from "./body-type";
import type {Row} from "./item-syntax";
import {TraitMemberMacros} from "./macro-members";
import {BodyInference,type InferredTerm} from "./body-inference";
import {argumentsOf,ident,parameterId,substitute,term,variables,type Definition,type Signature,type Term,type Variables} from "./body-values";
import {sameProjectedType,sameRow} from "./body-obligations";
import {metadataAttribute} from "./item-attributes";
import {types} from "./receiver-types";
import {indent} from "./record-code";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {markerBounds,verifyMarkers} from "./body-marker-bounds";
import {traitRegions} from "./body-extensions";
import {inputRegions} from "./body-elision";

type Contract={trait:TraitItem;owner:RecordScope;associated:Map<string,TypeItem>;methods:Map<string,FnItem>;
  markers:ReturnType<typeof markerBounds>};
type Print=(t:Term)=>string;
type Emit=(sig:Signature,on:Term)=>string;
// Payload variants share the prototype of the enum's receiver class.
// Numeric discriminants have no place to attach a receiver method.
function callableData(d:Definition|undefined):d is Extract<Definition,{kind:"struct"|"union"|"enum"}>{
  return d?.kind==="struct"||d?.kind==="enum"&&d.cases.some(c=>c.form!=="unit");
}
function parameters(d:Generics){
  ensure(!d.predicates.length&&d.params.every(p=>p.kind!=="const"&&!p.attrs.length&&!p.bounds.length&&
    (p.kind==="lifetime"||!p.default)),"unsupported trait bounds");
  return d.params.map(parameterId);
}
function member(item:TypeItem|FnItem,body:boolean){
  ensure(!item.vis&&!item.modifiers.length&&item.attrs.every(a=>metadataAttribute(a)),"invalid trait item "+item.name);
  if(item.kind==="type"){
    ensure(!parameters(item).length&&!item.bounds.length&&!!item.target===body,"invalid associated type "+item.name);
    return;
  }
  ensure(item.receiver&&!item.receiver.type&&!item.variadic&&(item.row.at(-1)==="}"||!body&&item.row.at(-1)===";")&&
    item.args.every(a=>a.attrs.every(attr=>metadataAttribute(attr,"member"))),"unsupported trait method "+item.name);
  parameters(item);
}
function contract(trait:TraitItem,owner:RecordScope){
  ensure(!trait.alias&&!trait.modifiers.length&&trait.attrs.every(a=>metadataAttribute(a)),
    "unsupported supertrait or alias "+trait.name);
  const markers=markerBounds(trait.bounds,owner,trait.name);
  parameters(trait);
  const associated=new Map<string,TypeItem>(),methods=new Map<string,FnItem>();
  for(const item of trait.items){
    ensure(item.kind==="type"||item.kind==="fn","unsupported trait member "+item.kind);
    member(item,false);
    if(item.kind==="type"){
      ensure(!associated.has(item.name),"duplicate associated type "+item.name);
      associated.set(item.name,item);
    }else{
      ensure(!methods.has(item.name),"duplicate trait method "+item.name);
      methods.set(item.name,item);
    }
  }
  ensure(methods.size,"trait has no executable methods");
  return {trait,owner,associated,methods,markers};
}
export function traitParts(api:Contract,d:ImplItem){
  const name=api.trait.name,items=new Map<string,TypeItem>(),methods=new Map<string,FnItem>();
  for(const item of d.items){
    ensure(item.kind==="type"||item.kind==="fn","unexpected trait member");
    member(item,true);
    if(item.kind==="type"){
      ensure(api.associated.has(item.name)&&!items.has(item.name),"unexpected associated type "+item.name);
      items.set(item.name,item);
    }else{
      ensure(api.methods.has(item.name)&&!methods.has(item.name),"unexpected trait method "+item.name);
      methods.set(item.name,item);
    }
  }
  const defaults=[...api.methods.values()].filter(fn=>!methods.has(fn.name));
  ensure(items.size===api.associated.size&&defaults.every(fn=>fn.row.at(-1)==="}"),"incomplete implementation of "+name);
  return {items,methods,defaults};
}
function lifetime(name:string|undefined,vars:Variables){
  if(!name||name==="_")return;
  if(name==="static")return "$static";
  const v=vars.get("$"+name);
  ensure(v?.region,"unbound lifetime "+name);
  return v.name;
}
function equal(a:InferredTerm,b:InferredTerm):boolean{
  if(!sameProjectedType(a,b))return false;
  const x=a.lifetime?.name??"$_",y=b.lifetime?.name??"$_";
  return x===y&&a.args.every((t,i)=>equal(t,b.args[i]))&&(!a.pointee||!!b.pointee&&equal(a.pointee,b.pointee));
}
// An impl accepting an independently borrowed input may implement a
// signature that fixes that region to the surrounding trait. Only elided
// input regions are flexible. In particular do not unify explicit impl
// regions or infer any lifetime on the result from a missing input name.
function matchInputs(formal:InferredTerm,actual:InferredTerm,elided:Map<string,Term|undefined>):InferredTerm{
  if(actual.region&&actual.parameter&&formal.region&&elided.has(actual.name)){
    const first=elided.get(actual.name);
    if(first)ensure(equal(first,formal),"inconsistent implicit input lifetime");
    elided.set(actual.name,formal);
    return formal;
  }
  if(formal.args.length!==actual.args.length||actual.name==="fn"||actual.callKind)return actual;
  return {...actual,
    lifetime:actual.borrow&&!actual.lifetime?formal.lifetime:actual.lifetime,
    pointee:actual.pointee&&formal.pointee?matchInputs(formal.pointee,actual.pointee,elided):actual.pointee,
    args:actual.args.map((v,i)=>matchInputs(formal.args[i],v,elided))};
}
function match(reader:BodyInference,from:RecordScope,expected:FnItem,trait:Variables,
    actual:FnItem,implementation:Variables){
  const bound=inputRegions(actual,implementation);
  const args=parameters(actual),vars=variables(bound,implementation),params=new Map(trait);
  const elided=new Map<string,Term|undefined>(bound.params.slice(args.length).map(p=>[parameterId(p),undefined]));
  const implicit=!args.length&&expected.params.length>0&&expected.params.every(p=>p.kind==="lifetime"&&
    expected.args.some(a=>a.type.row.some((t,i,r)=>t==="'"&&r[i+1]===p.name)));
  ensure((implicit||expected.params.length===args.length)&&expected.args.length===actual.args.length&&
    actual.receiver?.kind===expected.receiver?.kind,"incorrect trait arity or receiver "+actual.name);
  for(const [i,p] of expected.params.entries()){
    const id=parameterId(p);
    ensure(!params.has(id)&&(implicit||p.kind===actual.params[i].kind),"incorrect method binder "+id);
    params.set(id,implicit?{...term("$trait$"+i),region:true,parameter:true}:vars.get(args[i])!);
  }
  function compare(a?:BodyType,b?:BodyType,input=false){
    const left=reader.resolve(a,params,from),right=reader.resolve(b,vars);
    ensure(equal(left,input?matchInputs(left,right,elided):right),"incorrect trait signature "+actual.name);
  }
  ensure(lifetime(expected.receiver?.lifetime,params)===lifetime(actual.receiver?.lifetime,vars),
    "incorrect receiver lifetime "+actual.name);
  for(const [i,a] of expected.args.entries())compare(a.type,bound.args[i].type,true);
  compare(expected.result,actual.result);
}
export function traitTargets(items:Map<string,TypeItem>,vars:Variables,resolve:(t:BodyType)=>Term){
  const stack=new Set<string>();
  function read(name:string){
    const key="Self::"+name,ty=items.get(name)?.target;
    if(vars.has(key))return;
    ensure(ty&&!stack.has(name),"unresolved associated type "+key);
    stack.add(name);
    for(let i=0;i+2<ty.row.length;i++)if(ty.row[i]==="Self"&&ty.row[i+1]==="::")read(ty.row[i+2]);
    vars.set(key,resolve(ty));
    stack.delete(name);
  }
  for(const name of items.keys())read(name);
}
function binder(name:string):Term{return {...term(name),parameter:true};}
// TS's polymorphic "this" must describe a possible subclass too. Rust's
// Self in a method signature names the concrete implementing type.
function needsSelf(c:Contract){
  const uses=(t:BodyType|undefined)=>t?.row.some((v,i,row)=>v==="Self"&&row[i+1]!=="::");
  return [...c.methods.values()].some(fn=>uses(fn.result)||fn.args.some(a=>uses(a.type)));
}

export {contract as traitContract,match as matchTraitMethod,needsSelf as traitNeedsSelf};

export class BodyTraits{
  private readonly reader:BodyInference;
  readonly macros:TraitMemberMacros;
  private readonly applied=new Map<Definition,string[]>();
  private readonly implemented=new Map<Definition,{trait:RecordBinding;args:Term[];regions:string[]}[]>();
  private readonly parents=new Map<Definition,{trait:TraitItem;head:string}>();
  readonly inherited=new WeakSet<Signature>();
  readonly regionHeads=new WeakMap<FnItem,string>();
  private readonly methods=new WeakMap<FnItem,{binding:RecordBinding;visible:boolean}>();
  constructor(private readonly space:StandardBindings){
    this.reader=new BodyInference(space.ctx.scope);
    this.macros=new TraitMemberMacros(space.ctx,space.used);
  }
  bases(d:Definition){return this.applied.get(d);}
  implements(receiver:Term,trait:RecordBinding,args:Term[]){
    if(receiver.binding||!callableData(receiver.def))return false;
    const applied=this.implemented.get(receiver.def);
    return applied?.some(b=>{
      if(!sameBinding(b.trait,trait)||b.args.length!==args.length)return false;
      const vars=argumentsOf(receiver);
      // A region introduced by the trait rather than the receiver is
      // quantified at each use. Bind its first occurrence once, then
      // verify every repetition and the associated result together.
      for(const name of b.regions){
        const i=b.args.findIndex(t=>t.parameter&&t.region&&t.name===name);
        if(i<0||!args[i].region||args[i].name==="$_"||vars.has(name))return false;
        vars.set(name,args[i]);
      }
      return b.args.every((t,i)=>sameProjectedType(substitute(t,vars),args[i]));
    })??false;
  }
  parent(d:Definition){return this.parents.get(d)?.head;}
  ordered(items:Item[]){
    if(!this.parents.size)return items;
    // A base class must be initialized before the first concrete receiver.
    const out=new Set<Item>();
    for(const d of items){
      const base=d.kind==="struct"&&this.parents.get(d);
      if(base)out.add(base.trait);
      out.add(d);
    }
    return [...out];
  }
  extension(d:ImplItem,on:Term,vars:Variables){
    const entry=this.verified(d,on,vars);
    ensure(entry,"unverified out-of-line trait for "+on.name);
    return entry;
  }
  call(receiver:Term,name:string){
    if(receiver.binding||!callableData(receiver.def))return;
    const method=this.space.methods.get(receiver.name)?.items.get(name)?.fn;
    const selected=method&&this.methods.get(method);
    if(!method||!selected)return;
    ensure(selected.visible,"trait not in scope "+selected.binding.name);
    ensure(method.receiver?.kind!=="owned"||!receiver.borrow,"E0507 borrowed trait receiver "+name);
  }
  render(c:Contract,name:string,print:Print,emit?:Emit){
    const {trait,owner}=c,params=parameters(trait),vars=variables(trait);
    const inner=new Set(Array.from(c.methods.values()).flatMap(parameters));
    if(needsSelf(c)){
      let key="Self";
      while(params.includes(key)||this.space.used.has(key)||inner.has(key))key="$"+key;
      params.push(key);
      vars.set("Self",binder(key));
    }
    for(const id of c.associated.keys()){
      let key=ident(id);
      while(params.includes(key)||this.space.used.has(key)||inner.has(key))key="$"+key;
      params.push(key);
      vars.set("Self::"+id,binder(key));
    }
    // Type-only consumers project the interface. A definition with default
    // bodies owns a real base class, so the body is checked and emitted once.
    const base=emit&&Array.from(c.methods.values()).some(fn=>fn.row.at(-1)==="}");
    const methods:Row=[],signatures=new Map<string,Signature>();
    const on:Term={...term(trait.name,...vars.values()),def:trait};
    if(base){
      ensure(!needsSelf(c)&&!this.space.methods.has(trait.name),"unsupported Self in default methods "+name);
      vars.set("Self",on);
      for(const fn of c.methods.values()){
        ensure(ident(fn.name)===fn.name&&fn.name!=="constructor","reserved trait method "+fn.name);
        signatures.set(fn.name,this.space.signature(fn,vars));
      }
      this.space.methods.set(trait.name,{on,vars,items:signatures});
    }
    for(const fn of c.methods.values()){
      if(base&&fn.row.at(-1)==="}"){
        methods.push(...fn.notes,emit!(signatures.get(fn.name)!,on));
        continue;
      }
      const names=new Set<string>(),env=variables(fn,vars);
      const ty=(t?:BodyType)=>print(this.space.resolve(t,env,owner));
      lifetime(fn.receiver?.lifetime,env);
      const args=fn.args.map((a,i)=>{
        const p=a.pattern;
        ensure(p.kind==="wild"||p.kind==="binding"&&!p.sub&&!p.byRef&&!p.pinned,"trait method pattern");
        const id=p.kind==="wild"?"$"+i:ident(p.name);
        ensure(!names.has(id),"duplicate trait parameter "+id);
        names.add(id);
        return id+": "+ty(a.type);
      });
      methods.push(...fn.notes,(base?"abstract ":"")+ident(fn.name)+types(parameters(fn))+"("+args.join(", ")+"): "+ty(fn.result)+";");
    }
    if(base)this.space.methods.delete(trait.name);
    const code=(base?"abstract class ":"interface ")+name+types(params)+this.macros.bases(trait)+" {\n"+indent(methods.join("\n"))+"\n}";
    return {code,params};
  }
  declaration(d:TraitItem,emit?:Emit){
    const scope=this.space.ctx.scope;
    const b=scope.find([d.name]);
    ensure(b?.owner===scope&&b.kind==="trait"&&sameRow(this.reader.catalog.declaration(b).row,d.row),
      "unverified trait "+d.name);
    ensure(emit||d.items.every(fn=>fn.kind!=="fn"||fn.row.at(-1)!=="}"),"missing default method emitter");
    return this.render(contract(this.macros.declaration(d,scope),scope),ident(d.name),t=>this.space.spelling(t),emit).code;
  }
  private indexed(binding:RecordBinding,d:ImplItem){
    const item=this.reader.catalog.declaration(binding);
    ensure(item.kind==="trait"&&binding.owner.local,"expected a local trait");
    const scope=this.space.ctx.scope,env=variables(d);
    const p=d.trait;
    ensure(p?.kind==="path","expected trait path");
    const provided=p.path.args.at(-1)!;
    ensure(item.params.length===provided.length&&provided.every((a,i)=>a.kind===item.params[i].kind),
      "incorrect generic arguments to "+binding.name);
    const args=provided.map(a=>a.kind==="type"?this.reader.resolve(a.type,env):this.space.argument(a,env));
    const receiver=this.reader.resolve(d.self,env);
    const hit=this.reader.implementation(receiver,binding,args);
    ensure(hit?.owner===scope&&sameRow(hit.impl.row,d.row),"unverified implementation of "+binding.name);
    env.set("Self",receiver);
    const params:Variables=new Map([["Self",receiver]]);
    item.params.forEach((p,i)=>params.set(parameterId(p),args[i]));
    const api=contract(this.macros.declaration(item,binding.owner),binding.owner);
    verifyMarkers(api.markers,receiver,this.reader);
    return {api,env,params};
  }
  members(d:ImplItem,on:Term,vars:Variables){
    return this.verified(d,on,vars)?.members;
  }
  private verified(d:ImplItem,on:Term,vars:Variables){
    if(d.trait?.kind!=="path")return;
    const p=d.trait.path,scope=this.space.ctx.scope,b=scope.find(p.segments);
    if(b?.kind!=="trait"||!b.owner.local)return;
    ensure(!p.qualifier&&!p.call&&p.args.slice(0,-1).every(a=>!a.length)&&callableData(on.def),
      "unsupported trait receiver "+on.name);
    const {api,env,params}=this.indexed(b,d);
    const {items,methods,defaults}=traitParts(api,this.macros.implementation(api.trait,d));
    traitTargets(items,env,t=>this.reader.resolve(t,env));
    traitTargets(items,vars,t=>this.space.resolve(t,vars));
    const associated=Array.from(api.associated.keys(),n=>{
      const key="Self::"+n;
      params.set(key,env.get(key)!);
      return vars.get(key)!;
    });
    const selfBound=needsSelf(api);
    if(selfBound)associated.unshift(on);
    const visible=p.segments.length===1||b.owner===scope||sameBinding(scope.find([b.name]),b);
    for(const [name,fn] of methods){
      match(this.reader,b.owner,api.methods.get(name)!,params,fn,env);
      this.methods.set(fn,{binding:b,visible});
    }
    const args=p.args.at(-1)!.map(a=>this.space.argument(a,vars));
    const head=b.owner===scope?ident(b.name)+types([...args,...associated].map(t=>this.space.spelling(t))):
      this.space.inputTrait(b,p.segments,args,associated,(name,print)=>this.render(api,name,print));
    const regions=on.binding?[]:traitRegions(d,on,vars);
    if(regions.length){
      ensure(!defaults.length,"unsupported generic trait defaults");
      for(const fn of methods.values())this.regionHeads.set(fn,head);
    }else if(defaults.length){
      const local=this.space.local.get(b.name);
      ensure(!on.binding&&on.def.kind==="struct"&&b.owner===scope&&local?.kind==="trait"&&sameRow(local.row,api.trait.row)&&
        !this.parents.has(on.def)&&!needsSelf(api),"unavailable trait default implementation "+head);
      this.parents.set(on.def,{head,trait:local});
      const concrete:Variables=new Map([["Self",on]]);
      api.trait.params.forEach((p,i)=>concrete.set(parameterId(p),args[i]));
      for(const n of api.associated.keys())concrete.set("Self::"+n,vars.get("Self::"+n)!);
      const table=this.space.methods.get(on.name)!.items;
      for(const fn of defaults){
        ensure(!table.has(fn.name)&&!on.def.fields.some(f=>f.name===fn.name),"conflicting default method "+fn.name);
        const sig=this.space.signature(fn,concrete);
        table.set(fn.name,sig);
        this.inherited.add(sig);
        this.methods.set(fn,{binding:b,visible});
      }
    }else if(!on.binding){
      const bases=this.applied.get(on.def)??[];
      ensure(!bases.includes(head),"duplicate trait implementation "+b.name);
      this.applied.set(on.def,[...bases,head]);
    }
    if(!on.binding){
      const applied=this.implemented.get(on.def)??[];
      applied.push({trait:b,args:[...args,...associated.slice(selfBound?1:0)],regions});
      this.implemented.set(on.def,applied);
    }
    return {head,binding:b,members:[...methods.values()]};
  }
}
