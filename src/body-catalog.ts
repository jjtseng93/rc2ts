// A catalog describes source declarations. It neither executes a provider
// nor claims a conditional impl's bounds have been proven by its caller.
import {standardFrom} from "./body-into";
import {memberExpansion} from "./body-member-macros";
import {bodyDeclaration,type BodyDeclarationOptions,type EnumItem,type Field,type FnItem,
  type ImplItem,type Item,type StructItem,type TraitItem,type TypeItem} from "./body-declarations";
import {parseBodyArgument,parseBodyType,type BodyArgument,type BodyBound,type BodyParam,type BodyPath,
  type BodyPredicate,type BodyType} from "./body-type";
import {sameBinding} from "./input-shapes";
import {inputRegions} from "./body-elision";
import {metadataAttribute} from "./item-attributes";
import {selfType} from "./associated-functions";
import {functionHeader,parts} from "./item-syntax";
import {standardDerive} from "./body-derive-input";
import {attributes,declaration,recordDeclarations,type Declaration,type RecordBinding,type RecordScope} from "./record-index";
import {groupEnd,identifierName,identifierToken,itemEnd} from "./rust";
import {visibility} from "./use";

export type BodyDefinition=StructItem|EnumItem|TraitItem|TypeItem;
export type BodySubstitution={scope:RecordScope;argument:BodyArgument};
export type BodySubstitutions=ReadonlyMap<string,BodySubstitution>;
type Bindings=Map<string,BodySubstitution>;
export type CatalogReceiver={
  binding:RecordBinding;scope:RecordScope;type:BodyType;definition:BodyDefinition;
  substitutions:BodySubstitutions;borrow?:"shared"|"mut";
};
export type CatalogField={owner:RecordScope;definition:StructItem;field:Field;type:BodyType;substitutions:BodySubstitutions};
export type CatalogMethod={
  owner:RecordScope;impl:ImplItem;signature:FnItem;substitutions:BodySubstitutions;
  signatureOwner:RecordScope;trait?:RecordBinding;
};
export type BodyMethodOptions={
  from?:RecordScope;trait?:RecordBinding;traitArgs?:BodyArgument[];args?:BodyArgument[];static?:boolean;
  strict?:boolean;
};
type TraitSelector=RecordBinding|((binding:RecordBinding)=>boolean);
const keyOf=(p:BodyParam)=>p.kind==="lifetime"?"$"+p.name:p.name;
const argumentOf=(type:BodyType):BodyArgument=>({kind:"type",type,row:type.row});
export function namedBodyType(name:string,args:BodyArgument[]):BodyType{
  const row=[name];
  if(args.length){
    row.push("<");
    args.forEach((a,i)=>{if(i)row.push(",");row.push(...a.row);});
    row.push(">");
  }
  return {kind:"path",path:{segments:[name],args:[args],row},row};
}
function plainPath(t:BodyType){
  if(t.kind==="path"&&!t.path.qualifier&&!t.path.call&&t.path.args.slice(0,-1).every(args=>!args.length))
    return t.path;
}
function variable(t:BodyType){
  const p=plainPath(t);
  return p&&p.segments.length===1&&!p.args[0].length?p.segments[0]:undefined;
}
function strip(t:BodyType){
  while(t.kind==="group")t=t.inner;
  return t;
}
function selfName(d:Declaration){
  let i=d.start;
  while(["unsafe","safe","async","default","const","final","auto"].includes(d.row[i]))i++;
  if(d.row[i]==="extern"){i++;if(d.row[i]?.startsWith('"'))i++;}
  return {kind:d.row[i],name:identifierName(d.row[i+1]),at:i};
}
function selected(name:string):BodyDeclarationOptions{
  return {signaturesOnly:true,member:d=>{
    const item=selfName(d);
    return item.kind==="fn"&&item.name===name;
  }};
}
const expansions=new WeakMap<string[],ReturnType<typeof recordDeclarations>>();
function expanded(b:RecordBinding){
  const row=b.owner.expansion?.(b.name);
  if(!row)return;
  let source=expansions.get(row);
  if(!source){source=recordDeclarations(row);expansions.set(row,source);}
  return source;
}
function registry(b:RecordBinding){
  if(!b.owner.local&&b.owner.registry&&b.kind==="struct"&&!b.external&&!b.foreignItem)
    return b.owner.registryStruct?.(b.name);
}
function registryInput(item:Item,owner:RecordScope){
  if(item.kind!=="struct"||item.vis!=="pub"||item.modifiers.length||item.predicates.length||
     item.params.some(p=>p.kind==="const"||p.bounds.length||p.attrs.length))return false;
  // Public generic inputs often default their storage or hash builder.
  // Check defaults in the declaration's scope even when the consumer
  // supplies the argument. parameters() substitutes only omitted slots.
  const names=new Set<string>();
  let optional=false;
  for(const p of item.params){
    if(p.kind!=="type")continue;
    if(names.has(p.name))return false;
    if(p.default){
      optional=true;
      const path=plainPath(p.default);
      if(!path||path.args.at(-1)!.length)return false;
      const name=path.segments.length===1?path.segments[0]:undefined;
      if(name&&item.params.some(q=>q.kind==="type"&&q.name===name)){
        if(!names.has(name))return false;
      }else if(!name||!/^(?:bool|char|str|[iu](?:8|16|32|64|128|size)|f(?:32|64))$/.test(name)||!owner.primitive(name)){
        const b=owner.find(path.segments);
        if(!b||b.kind!=="struct"&&b.kind!=="enum"&&b.kind!=="type")return false;
      }
    }else if(optional)return false;
    names.add(p.name);
  }
  // Derives can contribute additional impls, but do not rewrite fields.
  // Only direct, unmodified inherent methods are visible on these inputs.
  return item.attrs.every(a=>metadataAttribute(a)||a[0]==="derive"&&a[1]==="("&&a.at(-1)===")"&&
      parts(a.slice(2,-1)).every(p=>p.length===1&&standardDerive(owner,p[0])))&&
    item.fields.every(f=>!f.default&&f.attrs.every(a=>metadataAttribute(a,"member")));
}
function declared(b:RecordBinding){
  if(!b.owner.local){
    const item=b.owner.inlineAlias?.(b.name)??registry(b)?.items.get(b.name);
    if(item)return item;
    throw SyntaxError("non-local declaration "+b.name);
  }
  if(b.foreignItem)return declaration(b.foreignItem.item);
  const source=b.owner.source();
  const d=source.items.get(b.name)??b.expandedDeclaration??b.expandedRecord??expanded(b)?.items.get(b.name);
  if(d)return d;
  // recordDeclarations indexes ordinary types and functions. A qualified
  // fn, unsafe trait or union can also have a binding in the module index.
  const t=source.tokens;
  for(let i=0;i<t.length;){
    if(t[i]==="#"&&t[i+1]==="!"){i=groupEnd(t,i+2);continue;}
    if(t[i]===";"){i++;continue;}
    const start=visibility(t,attributes(t,i).end).end;
    const end=itemEnd(t,start);
    if(end<=i)throw SyntaxError("invalid declaration boundary");
    const item=selfName({row:t,start,attrs:[],vis:""});
    if(item.kind===b.kind&&item.name===b.name)return declaration(t.slice(i,end));
    if(b.kind==="type"&&item.kind==="{"&&t.slice(start,item.at).includes("extern")){
      const foreign=recordDeclarations(t.slice(item.at+1,end-1)).items.get(b.name);
      if(foreign&&foreign.row[foreign.start]==="type")return foreign;
    }
    i=end;
  }
  throw SyntaxError("missing declaration "+b.name);
}

// Substituted ASTs retain each node's source row for diagnostics. A name
// inside an inserted argument remains in the supplying scope, even if an
// identically spelled import exists in the impl's module.
class Instantiate{
  constructor(private readonly scope:RecordScope,private readonly env:BodySubstitutions,
    private readonly origins:WeakMap<object,RecordScope>){}
  private mark<T extends object>(node:T,source=this.scope){
    this.origins.set(node,source);
    return node;
  }
  private nested(vars:BodyParam[]){
    if(!vars.length)return this;
    const env=new Map(this.env);
    for(const v of vars)env.delete(keyOf(v));
    return new Instantiate(this.scope,env,this.origins);
  }
  private life(name?:string){
    if(!name)return name;
    const entry=this.env.get("$"+name);
    if(!entry)return name;
    if(entry.argument.kind!=="lifetime")throw SyntaxError("lifetime argument expected");
    return entry.argument.name;
  }
  private constant(row:string[]){
    const arg=row.length===1?this.env.get(row[0])?.argument:undefined;
    if(arg?.kind==="const")return arg.value;
    return row;
  }
  private path(p:BodyPath):BodyPath{
    let segments=p.segments,args=p.args.map(group=>group.map(a=>this.argument(a)));
    const call=p.call&&{params:p.call.params.map(t=>this.type(t)),result:p.call.result&&this.type(p.call.result)};
    let qualifier=p.qualifier&&{type:this.type(p.qualifier.type),trait:p.qualifier.trait&&this.path(p.qualifier.trait)};
    if(!qualifier&&segments.length>1&&!args[0].length){
      const ref=this.env.get(segments[0]);
      if(ref?.argument.kind==="type"){
        qualifier={type:this.insert(ref),trait:undefined};
        segments=segments.slice(1);args=args.slice(1);
      }
    }
    return this.mark({...p,segments,args,qualifier,call},this.origins.get(p)??this.scope);
  }
  private insert(ref:BodySubstitution){
    if(ref.argument.kind!=="type")throw SyntaxError("type argument expected");
    const original=ref.argument.type;
    return new Instantiate(this.origins.get(original)??ref.scope,new Map(),this.origins).type(original);
  }
  argument(a:BodyArgument):BodyArgument{
    switch(a.kind){
      case "lifetime":return {...a,name:this.life(a.name)!};
      case "type":{
        const key=variable(a.type),arg=key&&this.env.get(key)?.argument;
        if(arg&&arg.kind==="const")return arg;
        return {...a,type:this.type(a.type)};
      }
      case "const":return {...a,value:this.constant(a.value)};
      case "binding":return {...a,args:a.args.map(v=>this.argument(v)),type:this.type(a.type)};
      case "constraint":return {...a,args:a.args.map(v=>this.argument(v)),bounds:a.bounds.map(b=>this.bound(b))};
    }
  }
  private bound(b:BodyBound):BodyBound{
    if(b.kind==="lifetime")return {...b,name:this.life(b.name)!};
    if(b.kind==="use")return {...b,args:b.args.map(a=>this.argument(a))};
    const env=this.nested(b.binders);
    return {...b,binders:b.binders.map(p=>env.param(p)),path:env.path(b.path)};
  }
  private param(p:BodyParam):BodyParam{
    if(p.kind==="const")return {...p,type:this.type(p.type),default:p.default&&this.constant(p.default)};
    const bounds=p.bounds.map(b=>this.bound(b));
    return p.kind==="type"?{...p,bounds,default:p.default&&this.type(p.default)}:{...p,bounds};
  }
  private predicate(p:BodyPredicate):BodyPredicate{
    if(p.kind==="lifetime")return {...p,name:this.life(p.name)!,bounds:p.bounds.map(b=>this.bound(b))};
    const env=this.nested(p.binders),type=env.type(p.type),binders=p.binders.map(v=>env.param(v));
    return p.kind==="equal"?{...p,type,binders,value:env.type(p.value)}:{...p,type,binders,bounds:p.bounds.map(b=>env.bound(b))};
  }
  type(t:BodyType):BodyType{
    if(t.kind==="macro"){
      const scope=this.origins.get(t)??this.scope;
      const expansion=scope.expand(t.path.segments,t.input);
      // Follow only one verified expansion. A nested invocation may
      // need its own textual macro scope and remains explicit.
      if(expansion&&!expansion.includes("!"))return this.type(parseBodyType(expansion));
    }
    const p=plainPath(t);
    const key=p&&p.segments.length===2&&!p.args[1].length?p.segments.join("::"):variable(t);
    const ref=key&&this.env.get(key);
    if(ref)return this.insert(ref);
    return this.mark(this.node(t),this.origins.get(t)??this.scope);
  }
  private node(t:BodyType):BodyType{
    switch(t.kind){
      case "path":return {...t,path:this.path(t.path)};
      case "reference":return {...t,lifetime:this.life(t.lifetime),target:this.type(t.target)};
      case "pointer":return {...t,target:this.type(t.target)};
      case "slice":return {...t,element:this.type(t.element)};
      case "array":return {...t,element:this.type(t.element),length:this.constant(t.length)};
      case "tuple":return {...t,items:t.items.map(v=>this.type(v))};
      case "group":return {...t,inner:this.type(t.inner)};
      case "fn":{
        const env=this.nested(t.binders);
        return {...t,binders:t.binders.map(p=>env.param(p)),params:t.params.map(p=>({...p,type:env.type(p.type)})),
          result:t.result&&env.type(t.result)};
      }
      case "dyn":case "impl":return {...t,bounds:t.bounds.map(b=>this.bound(b))};
      case "macro":case "infer":case "never":return {...t};
    }
  }
  signature(f:FnItem):FnItem{
    f=inputRegions(f,this.env);
    const r=f.receiver,params=f.params.filter(p=>!this.env.has(keyOf(p)));
    // In Wrap<U>::build<U> the caller's U and the callee's U bind
    // separately. Freshen only a binder that would capture an input.
    const occupied=new Set<string>();
    if(params.length)for(const {argument} of this.env.values()){
      const words=argument.row;
      words.forEach((word,i)=>{
        if(identifierToken(word))occupied.add((words[i-1]==="'"?"$":"")+identifierName(word));
      });
    }
    const env=new Map(this.env),taken=new Set([...occupied,...params.map(keyOf)]);
    const renamed=params.map(p=>{
      if(!occupied.has(keyOf(p)))return p;
      let name=p.name+"_";
      while(taken.has(p.kind==="lifetime"?"$"+name:name))name+="_";
      const renamed={...p,name};
      taken.add(keyOf(renamed));
      const argument:BodyArgument=p.kind==="lifetime"?{kind:"lifetime",name,row:["'",name]}:
        p.kind==="const"?{kind:"const",value:[name],row:[name]}:argumentOf(namedBodyType(name,[]));
      env.set(keyOf(p),{scope:this.scope,argument});
      return renamed;
    });
    const s=env.size===this.env.size?this:new Instantiate(this.scope,env,this.origins);
    return {...f,params:renamed.map(p=>s.param(p)),
      predicates:f.predicates.map(p=>s.predicate(p)),args:f.args.map(a=>({...a,type:s.type(a.type)})),
      receiver:r&&{...r,lifetime:s.life(r.lifetime),type:r.type&&s.type(r.type)},result:f.result&&s.type(f.result)};
  }
}

function nominal(p:BodyPath,s:RecordScope,q:BodyPath,t:RecordScope){
  const a=s.find(p.segments),b=t.find(q.segments);
  if(a||b)return !!b&&sameBinding(a,b);
  if(p.segments.length!==1||q.segments.length!==1||p.segments[0]!==q.segments[0])return false;
  const name=p.segments[0];
  if(/^(?:bool|char|str|[iu](?:8|16|32|64|128|size)|f(?:32|64))$/.test(name))
    return s.primitive(name)&&t.primitive(name);
  if(["Vec","String","Box","Option","Result"].includes(name))return s.prelude(name)&&t.prelude(name);
  // Without a declaration two unresolved identifiers cannot establish a
  // concrete specialization, even if they have the same spelling.
  return false;
}
function sameLifetime(a:string|undefined,b:string|undefined){
  return !a||a==="_"||a===b;
}

// Match the complete impl receiver before considering a method. Concrete
// specializations and repeated variables are never widened to wildcards.
type CompareInput=(a:BodyType,b:BodyType)=>boolean|undefined;
class Matcher{
  readonly env:Bindings=new Map();
  private readonly params:Map<string,BodyParam>;
  constructor(private readonly scope:RecordScope,params:BodyParam[],private readonly origins:WeakMap<object,RecordScope>,
    private readonly compare?:CompareInput){
    this.params=new Map(params.map(p=>[keyOf(p),p]));
  }
  private bind(name:string,arg:BodyArgument,scope:RecordScope){
    const p=this.params.get(name);
    if(!p||p.kind!==arg.kind)return false;
    const prior=this.env.get(name);
    if(!prior){this.env.set(name,{scope,argument:arg});return true;}
    return new Matcher(prior.scope,[],this.origins,this.compare).argument(prior.argument,arg,scope);
  }
  private life(name:string|undefined,value:string|undefined,scope:RecordScope){
    if(name&&this.params.has("$"+name)){
      const actual=value??"_";
      return this.bind("$"+name,{kind:"lifetime",name:actual,row:["'",actual]},scope);
    }
    return sameLifetime(name,value);
  }
  private argument(a:BodyArgument,b:BodyArgument,scope:RecordScope):boolean{
    if(a.kind==="lifetime")return b.kind==="lifetime"&&this.life(a.name,b.name,scope);
    if(a.kind==="const"){
      if(a.value.length===1&&this.params.get(a.value[0])?.kind==="const")
        return this.bind(a.value[0],b,scope);
      return b.kind==="const"&&a.value.join(" ")===b.value.join(" ");
    }
    if(a.kind!=="type")return false;
    const v=variable(a.type);
    if(v&&this.params.has(v))return this.bind(v,b,scope);
    return b.kind==="type"&&this.type(a.type,b.type,scope);
  }
  args(a:BodyArgument[],b:BodySubstitution[]){
    return a.length===b.length&&a.every((arg,i)=>this.argument(arg,b[i].argument,b[i].scope));
  }
  private type(a:BodyType,b:BodyType,s:RecordScope):boolean{
    const scope=this.origins.get(b)??s;
    const v=variable(a);
    if(v&&this.params.has(v))return this.bind(v,argumentOf(b),scope);
    if(a.kind==="group")return this.type(a.inner,b,scope);
    if(b.kind==="group")return this.type(a,b.inner,scope);
    const supplied=this.compare?.(a,b);
    if(supplied!==undefined)return supplied;
    switch(a.kind){
      case "path":{
        const p=plainPath(a),q=plainPath(b);
        if(!p||!q||!nominal(p,this.origins.get(a)??this.scope,q,scope))return false;
        return this.args(p.args.at(-1)!,q.args.at(-1)!.map(argument=>({scope,argument})));
      }
      case "tuple":return b.kind==="tuple"&&a.items.length===b.items.length&&a.items.every((item,i)=>this.type(item,b.items[i],scope));
      case "reference":return b.kind==="reference"&&a.mutable===b.mutable&&this.life(a.lifetime,b.lifetime,scope)&&this.type(a.target,b.target,scope);
      case "pointer":return b.kind==="pointer"&&a.mutable===b.mutable&&this.type(a.target,b.target,scope);
      case "slice":return b.kind==="slice"&&this.type(a.element,b.element,scope);
      case "array":return b.kind==="array"&&a.length.join(" ")===b.length.join(" ")&&this.type(a.element,b.element,scope);
      case "never":return b.kind==="never";
      default:return false;
    }
  }
}

const cache=new WeakMap<Declaration,Item>();
const implHeaders=new WeakMap<Declaration,Item>();
const declarations=new WeakMap<RecordScope,Map<string,Declaration>>();
function missing(name:string):never{throw SyntaxError("unavailable source declaration "+name);}
function indexedItem(binding:RecordBinding,from:RecordScope,options?:BodyDeclarationOptions){
  const canonical=binding.owner.find([binding.name]);
  if(!canonical||!sameBinding(canonical,binding))throw SyntaxError("stale binding "+binding.name);
  let map=declarations.get(canonical.owner);
  if(!map)declarations.set(canonical.owner,map=new Map());
  const key=canonical.kind+"::"+canonical.name;
  let d=map.get(key);
  if(!d){d=declared(canonical);map.set(key,d);}
  if(!from.accessible(binding.owner,d.vis))throw SyntaxError("inaccessible binding "+binding.name);
  let item=cache.get(d);
  if(!item){
    item=bodyDeclaration(d,options??{signaturesOnly:true});
    if(!canonical.owner.local){
      if(canonical.owner.inlineAlias?.(binding.name)===d){
        if(item.kind!=="type"||!item.target||item.modifiers.length||item.bounds.length||item.predicates.length||
           item.attrs.some(a=>!metadataAttribute(a))||item.params.some(p=>p.kind==="const"||p.attrs.length||p.bounds.length))
          throw SyntaxError("unverified inline alias "+binding.name);
      }else if(!registryInput(item,canonical.owner))throw SyntaxError("unverified registry declaration "+binding.name);
    }
    if(!options)cache.set(d,item);
  }
  if(item.kind!==binding.kind||!("name" in item)||item.name!==binding.name)return missing(binding.name);
  return item;
}
function actual(p:BodyParam,arg:BodyArgument):BodyArgument{
  if(arg.kind===p.kind)return arg;
  // A single const identifier is syntactically indistinguishable from a
  // type argument until the declaration's parameter kind is known.
  if(p.kind==="const"&&arg.kind==="type"&&variable(arg.type))
    return {kind:"const",value:arg.row,row:arg.row};
  throw SyntaxError("wrong generic argument kind "+p.name);
}

export class BodyCatalog{
  private readonly origins=new WeakMap<object,RecordScope>();
  constructor(readonly scope:RecordScope,private readonly compare?:CompareInput){}
  scopeOf(node:BodyType|BodyPath,fallback=this.scope){return this.origins.get(node)??fallback;}
  declaration(b:RecordBinding,from=this.scope):BodyDefinition{
    const d=indexedItem(b,from);
    if(d.kind==="struct"||d.kind==="union"||d.kind==="type"||d.kind==="enum"||d.kind==="trait")return d;
    return missing(b.name);
  }
  function(b:RecordBinding,from=this.scope):FnItem{
    const d=indexedItem(b,from);
    return d.kind==="fn"?d:missing(b.name);
  }
  substitute(t:BodyType,env:BodySubstitutions,scope=this.scope){
    return new Instantiate(scope,env,this.origins).type(t);
  }
  private parameters(params:BodyParam[],args:BodyArgument[],source:RecordScope,owner:RecordScope,env:Bindings,partial=false){
    let i=0;
    for(const p of params){
      const name=keyOf(p);
      if(env.has(name))throw SyntaxError("duplicate parameter "+name);
      let scope=source,arg=args[i];
      if(p.kind==="lifetime"&&arg?.kind!=="lifetime"){
        if(partial)continue;
        arg={kind:"lifetime",name:"_",row:["'","_"]};
      }else if(arg)i++;
      else{
        if(partial)continue;
        if(p.kind==="lifetime"||!p.default)throw SyntaxError("missing parameter "+p.name);
        scope=owner;
        arg=p.kind==="type"?argumentOf(this.substitute(p.default,env,owner)):parseBodyArgument(p.default);
      }
      const argument=actual(p,arg);
      env.set(name,{scope:argument.kind==="type"?this.scopeOf(argument.type,scope):scope,argument});
    }
    if(i!==args.length)throw SyntaxError("excess generic arguments");
  }
  resolve(type:BodyType,scope=this.scope):CatalogReceiver|undefined{
    let t=strip(type),borrow:CatalogReceiver["borrow"];
    while(t.kind==="reference"){
      if(borrow!=="shared")borrow=t.mutable?"mut":"shared";
      t=strip(t.target);
    }
    const path=plainPath(t);
    if(!path)return;
    scope=this.scopeOf(t,scope);
    const binding=scope.find(path.segments);
    if(!binding||!binding.owner.local&&!registry(binding)||!["type","struct","enum","trait","union"].includes(binding.kind))return;
    const definition=this.declaration(binding,scope),substitutions:Bindings=new Map();
    this.parameters(definition.params,path.args.at(-1)!,scope,binding.owner,substitutions);
    substitutions.set("Self",{scope,argument:argumentOf(t)});
    return {binding,scope,type:t,definition,substitutions,borrow};
  }
  // A resolved binding does not have to be visible under its original
  // name at the use site. Keep Self in the declaration's lexical scope
  // and each supplied argument in its own source scope.
  receiver(binding:RecordBinding,args:BodyArgument[],from=this.scope):CatalogReceiver{
    const definition=this.declaration(binding,from),substitutions:Bindings=new Map();
    this.parameters(definition.params,args,from,binding.owner,substitutions);
    const actuals=definition.params.map(p=>{
      const {scope,argument}=substitutions.get(keyOf(p))!;
      return argument.kind==="type"?argumentOf(this.substitute(argument.type,new Map(),scope)):argument;
    });
    const type=this.substitute(namedBodyType(binding.name,actuals),new Map(),binding.owner);
    substitutions.set("Self",{scope:binding.owner,argument:argumentOf(type)});
    return {binding,scope:binding.owner,type,definition,substitutions};
  }
  specialize(fn:FnItem,owner:RecordScope,args:BodyArgument[],from=this.scope){
    const substitutions:Bindings=new Map();
    this.parameters(fn.params,args,from,owner,substitutions,true);
    const signature=new Instantiate(owner,substitutions,this.origins).signature(fn);
    return {signature,substitutions};
  }
  private pattern(def:BodyDefinition,binding:RecordBinding,args:BodyArgument[],owner:RecordScope,self?:BodySubstitution){
    if(def.params.length===args.length)return args;
    const env:Bindings=new Map();
    if(self)env.set("Self",self);
    this.parameters(def.params,args,owner,binding.owner,env);
    return def.params.map(p=>env.get(keyOf(p))!.argument);
  }
  private *targets(receiver:CatalogReceiver){
    const visited:RecordBinding[]=[];
    for(let r:CatalogReceiver|undefined=receiver;r;){
      const {binding,definition,substitutions}=r;
      if(visited.some(b=>sameBinding(b,binding)))throw SyntaxError("recursive type alias "+binding.name);
      visited.push(binding);
      yield r;
      if(definition.kind!=="type"||!definition.target)return;
      const target=this.substitute(definition.target,substitutions,binding.owner);
      r=this.resolve(target,binding.owner);
    }
  }
  field(receiver:CatalogReceiver,key:string,from=this.scope,strict=false):CatalogField|undefined{
    for(const {binding,definition,substitutions} of this.targets(receiver)){
      if(definition.kind!=="struct"&&definition.kind!=="union")continue;
      const field=definition.fields.find(f=>f.name===key),owner=binding.owner;
      if(!field)return;
      if(!from.accessible(owner,field.vis)){
        if(strict)throw SyntaxError("E0616 private field "+key);
        return;
      }
      return {owner,definition,field,substitutions,type:this.substitute(field.type,substitutions,owner)};
    }
  }
  private *implementations(r:CatalogReceiver,key:string,trait?:TraitSelector,origins:RecordScope[]=[],externalArity=0){
    const b=r.binding;
    const scopes=new Set<RecordScope>([b.owner]);
    if(trait&&typeof trait!=="function")scopes.add(trait.owner);
    // An impl can also reside in the crate defining a trait argument.
    // These scopes supply candidates only. Match the entire signature below.
    for(const origin of new Set([...scopes,...origins])){
      for(const s of origin.implScopes?.(b)??origin.implementations(b.name))scopes.add(s);
    }
    for(const owner of scopes){
      if(!b.owner.local&&(trait||owner!==b.owner))continue;
      const ds=owner.local?owner.source().implementations:
        owner===b.owner?registry(b)?.implementations:undefined;
      if(!ds)continue;
      // A declarative macro can implement a struct declared separately.
      // If the receiver itself came from an expansion, its own indexed
      // tokens already include those impls. Do not select them twice.
      const source=owner===b.owner&&b.kind!=="enum"?expanded(b):undefined;
      const entries=!owner.local?ds:source?[...ds,...source.implementations]:
        b.kind==="enum"||b.kind==="struct"?[...ds,...owner.expandedImpls()]:ds;
      const extension=trait&&typeof trait!=="function"&&owner===trait.owner?expanded(trait):undefined;
      const candidates=extension&&extension!==source?[...entries,...extension.implementations]:entries;
      for(const d of candidates){
        if(!trait&&!d.row.includes(key)&&!d.row.includes("r#"+key))continue;
        const at=d.row.indexOf("impl",d.start),open=d.row.indexOf("{",at);
        if(at<0||open<0)continue;
        const path=selfType(d.row.slice(at,open));
        if(path&&!sameBinding(owner.find(path),b))continue;
        let item=!key?implHeaders.get(d):undefined;
        if(!item){
          const options=selected(key),expanded:FnItem[]=[];
          if(key&&!trait&&owner.local&&d.localMacros){
            const direct=options.member!;
            options.member=member=>{
              if(direct(member))return true;
              expanded.push(...memberExpansion(d,member,key));
              return false;
            };
          }
          item=bodyDeclaration(d,options);
          if(item.kind==="impl"&&expanded.length)item.items.push(...expanded);
          if(!key)implHeaders.set(d,item);
        }
        if(item.kind!=="impl"||item.negative&&typeof trait!=="function"||!!item.trait!==!!trait)continue;
        const self=plainPath(item.self);
        if(!self||item.params.some(p=>p.kind==="type"&&p.name===self.segments[0])||!sameBinding(owner.find(self.segments),b))continue;
        const tr=item.trait&&plainPath(item.trait);
        if(trait){
          let symbol=tr&&owner.find(tr.segments);
          if(!symbol&&tr?.segments.length===1&&tr.segments[0]==="From"&&typeof trait!=="function"&&
              standardFrom(trait)&&owner.prelude("From")&&owner.libraryItem?.("From")===trait.external)
            symbol=owner.find(["core","convert","From"]);
          if(!symbol||!tr)continue;
          if(typeof trait==="function"){
            if(tr.args.slice(0,-1).some(a=>a.length)||tr.args.at(-1)!.length!==externalArity||
               !symbol.external||!trait(symbol))continue;
          }else if(!sameBinding(symbol,trait))continue;
        }
        yield {owner,impl:item,self,tr};
      }
    }
    // This index stores a generated query API with exactly one lifetime
    // parameter. The actual expanded impl supplies its binder and receiver.
    if(!trait&&b.owner.local&&r.definition.params.length===1&&r.definition.params[0].kind==="lifetime"){
      const generated=b.owner.generatedMethod(b.name,key);
      if(generated?.implementation){
        const owner=generated.scope,impl=bodyDeclaration(generated.implementation(),selected(key));
        if(impl.kind!=="impl"||impl.trait||impl.negative)throw SyntaxError("invalid generated impl "+key);
        const self=plainPath(impl.self);
        if(!self||!sameBinding(owner.find(self.segments),b))throw SyntaxError("invalid generated receiver "+key);
        yield {owner,impl,self,tr:undefined};
      }
    }
  }
  private associated(fn:FnItem,impl:ImplItem,owner:RecordScope,source:BodySubstitutions,env:Bindings){
    // Load only the associated type definitions referenced by this
    // signature. Generic associated types remain explicit projections.
    const end=functionHeader(fn.row,fn.start+fn.modifiers.length)?.body;
    if(end===undefined)throw SyntaxError("invalid method signature "+fn.name);
    const names=new Set<string>();
    for(let i=0;i+2<end;i++)if(fn.row[i]==="Self"&&fn.row[i+1]==="::"&&fn.row[i+3]!=="<")
      names.add(identifierName(fn.row[i+2]));
    if(!names.size)return;
    const pending=new Set<string>(),done=new Set<string>(),bindings=new Map(source);
    const resolve=(name:string)=>{
      if(done.has(name))return;
      const key="Self::"+name;
      if(pending.has(name))throw SyntaxError("recursive associated type "+key);
      pending.add(name);
      const selected=bodyDeclaration(impl,{signaturesOnly:true,member:d=>
        d.row[d.start]==="type"&&identifierName(d.row[d.start+1])===name});
      if(selected.kind!=="impl")throw SyntaxError("invalid associated type owner");
      if(selected.items.length>1||env.has(key))throw SyntaxError("duplicate associated type "+key);
      const item=selected.items[0];
      if(item?.kind==="type"&&item.target&&!item.params.length){
        const row=item.target.row;
        for(let i=0;i+2<row.length;i++)if(row[i]==="Self"&&row[i+1]==="::"&&row[i+3]!=="<")
          resolve(identifierName(row[i+2]));
        const entry={scope:owner,argument:argumentOf(this.substitute(item.target,bindings,owner))};
        bindings.set(key,entry);
        env.set(key,entry);
      }
      pending.delete(name);
      done.add(name);
    };
    for(const name of names)resolve(name);
  }
  private *matches(r:CatalogReceiver,key:string,from:RecordScope,trait?:TraitSelector,options:{
    decl?:TraitItem;traitArgs?:BodyArgument[];origins?:RecordScope[];externalArity?:number;
  }={}){
    const {decl,traitArgs,origins,externalArity}=options;
    const actuals=r.definition.params.map(p=>r.substitutions.get(keyOf(p))!);
    for(const {owner,impl,self,tr} of this.implementations(r,key,trait,origins,externalArity)){
      const matcher=new Matcher(owner,impl.params,this.origins,this.compare);
      if(!matcher.args(this.pattern(r.definition,r.binding,self.args.at(-1)!,owner),actuals))continue;
      const traitPattern=tr&&trait&&typeof trait!=="function"?
        decl?this.pattern(decl,trait,tr.args.at(-1)!,owner,r.substitutions.get("Self")):tr.args.at(-1):undefined;
      if(traitPattern&&traitArgs&&!matcher.args(traitPattern,traitArgs.map(argument=>({scope:from,argument}))))continue;
      matcher.env.set("Self",{scope:r.scope,argument:argumentOf(r.type)});
      yield {owner,impl,traitPattern,matcher};
    }
  }
  // Match a unique resolved external trait in the impl's own module.
  // Consumers opting into type arguments must verify them in that scope.
  externalImplementation(receiver:CatalogReceiver,select:(trait:RecordBinding)=>boolean,arity=0){
    const hits=Array.from(this.targets(receiver)).flatMap(r=>Array.from(this.matches(r,"",r.scope,select,{externalArity:arity})));
    if(hits.length>1)throw SyntaxError("ambiguous external implementation for "+receiver.binding.name);
    if(!hits.length||hits[0].impl.negative)return;
    const {owner,impl,matcher}=hits[0];
    return {owner,impl,substitutions:matcher.env as BodySubstitutions};
  }
  // A matching header is a candidate, not proof. The caller must check
  // its parameter bounds and where clause under the returned substitution.
  implementation(receiver:CatalogReceiver,trait:RecordBinding,args:BodyArgument[],from=this.scope,origins?:RecordScope[]){
    const decl=standardFrom(trait)&&args.length===1?undefined:indexedItem(trait,from,{signaturesOnly:true,member:()=>false});
    if(decl&&(decl.kind!=="trait"||decl.alias))throw SyntaxError("expected a declared trait "+trait.name);
    for(const r of this.targets(receiver)){
      const hits=Array.from(this.matches(r,"",from,trait,{decl,traitArgs:args,origins}));
      if(hits.length>1)throw SyntaxError("ambiguous trait implementation "+trait.name+" for "+r.binding.name);
      if(hits.length){
        const {owner,impl,matcher}=hits[0];
        return {owner,impl,substitutions:matcher.env as BodySubstitutions};
      }
    }
  }
  method(receiver:CatalogReceiver,key:string,options:BodyMethodOptions={}):CatalogMethod|undefined{
    const from=options.from??this.scope,trait=options.trait;
    const decl=trait&&indexedItem(trait,from,selected(key));
    if(decl&&decl.kind!=="trait")throw SyntaxError("expected trait binding");
    const inherited=decl?.kind==="trait"?decl.items.find((i):i is FnItem=>i.kind==="fn"&&i.name===key):undefined;
    if(trait&&!inherited)return;
    const found:CatalogMethod[]=[];
    for(const r of this.targets(receiver)){
      for(const {owner,impl,matcher,traitPattern} of this.matches(r,key,from,trait,{decl,traitArgs:options.traitArgs})){
        const entries=impl.items.filter((i):i is FnItem=>i.kind==="fn"&&i.name===key);
        if(entries.length>1)throw SyntaxError("duplicate impl method "+key);
        let fn:FnItem|undefined=entries[0],signatureOwner=owner;
        let env=matcher.env;
        if(fn){
          if(!trait&&!from.accessible(owner,fn.vis)){
            if(options.strict)throw SyntaxError("E0624 private method "+key);
            continue;
          }
          if(fn.row.at(-1)!=="}")throw SyntaxError("missing method implementation "+key);
          if(!owner.local&&(!fn.receiver||fn.receiver.kind==="owned"||fn.receiver.type||fn.vis!=="pub"||
            impl.vis||impl.modifiers.length||!impl.attrs.every(a=>metadataAttribute(a))||
            !fn.attrs.every(a=>metadataAttribute(a))||fn.args.some(p=>p.attrs.length)))
            throw SyntaxError("unverified registry method "+key);
        }else{
          if(!trait||!traitPattern||!inherited||inherited.row.at(-1)!=="}"||decl?.kind!=="trait")continue;
          const converter=new Instantiate(owner,env,this.origins);
          const params=traitPattern.map(a=>converter.argument(a));
          env=new Map();
          this.parameters(decl.params,params,owner,trait.owner,env);
          fn=inherited;signatureOwner=trait.owner;
        }
        if(options.static!==undefined&&options.static===!!fn.receiver)continue;
        if(fn.receiver?.kind==="mut"&&receiver.borrow==="shared"){
          if(options.strict)throw SyntaxError("E0596 expected mutable receiver "+key);
          continue;
        }
        env.set("Self",{scope:r.scope,argument:argumentOf(r.type)});
        if(trait)this.associated(fn,impl,owner,matcher.env,env);
        this.parameters(fn.params,options.args??[],from,signatureOwner,env,true);
        const signature=new Instantiate(signatureOwner,env,this.origins).signature(fn);
        found.push({owner,impl,signature,signatureOwner,trait,substitutions:env});
      }
      if(found.length>1)throw SyntaxError("ambiguous method "+r.binding.name+"."+key);
      if(found.length)return found[0];
    }
  }
}
