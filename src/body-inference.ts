// The source catalog keeps Rust syntax and source scopes. This layer
// represents checked types in the expression evaluator's own vocabulary.
import {functionPointer,type Term,type Variables,type Signature,type Definition} from "./body-values";
import {callType} from "./body-callables";
import {iterationType,iteratorObject} from "./body-iterator-bounds";
import {associatedFields,associatedInput} from "./body-associated-fields";
import {BodyCatalog,namedBodyType,type BodySubstitutions} from "./body-catalog";
import type {BodyType,BodyArgument,BodyParam} from "./body-type";
import {bodyDeclaration,type Field,type FnItem,type ImplItem} from "./body-declarations";
import type {RecordBinding,RecordScope} from "./record-index";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import {tsName} from "./rust-tokens";
import {container,containerTerm,sameContainer} from "./body-containers";
import {phantom} from "./body-marker";
import {standardInto,standardToString} from "./body-into";

export type InferredTerm=Term&{lifetime?:Term;constant?:boolean};
export type InferredField={type:InferredTerm;name:string;owner:RecordScope;field:Field};
export type InferredMethod=Signature&{
  owner:RecordScope;signatureOwner:RecordScope;impl:ImplItem;trait?:RecordBinding;
};
export type InferenceOptions={
  args?:Term[];from?:RecordScope;static?:boolean;trait?:RecordBinding;traitArgs?:Term[];mutable?:boolean;
  strict?:boolean;
};
type NameOf=(binding:RecordBinding,definition:Definition)=>string;
const value=(name:string,...args:Term[]):InferredTerm=>({name,args});
const paramKey=(p:BodyParam)=>p.kind==="lifetime"?"$"+p.name:p.name;
const paramName=(p:BodyParam)=>p.kind==="lifetime"?"$"+p.name:tsName(p.name);
const param=(p:BodyParam):InferredTerm=>({...value(paramName(p)),parameter:true,
  region:p.kind==="lifetime",constant:p.kind==="const"});
const primitive=/^(?:bool|char|str|[iu](?:8|16|32|64|128|size)|f(?:32|64))$/;
const prelude=new Map([["Option",1],["Result",2],["Vec",1],["Box",1],["String",0]]);
const library=new Map([
  ["option::Option","Option"],["result::Result","Result"],["vec::Vec","Vec"],
  ["boxed::Box","Box"],["string::String","String"]
]);
function check(ok:unknown,message:string):asserts ok{if(!ok)throw SyntaxError(message);}
function integer(text:string){
  const clean=text.replaceAll("_","");
  check(/^\d+$/.test(clean)&&Number.isSafeInteger(Number(clean)),"invalid unsigned constant "+text);
  return Number(clean);
}
function plain(t:InferredTerm):Term{
  if(t.pointee)return t.pointee;
  if(!t.borrow)return t;
  const result={...t,borrow:undefined,lifetime:undefined};
  return result;
}
function dereferenced(t:Term){
  while(t.borrow)t=plain(t);
  return t;
}
function collect(t:InferredTerm,vars:Variables){
  if(t.region||t.constant)vars.set(t.name,t);
  if(t.lifetime)collect(t.lifetime,vars);
  if(t.pointee){collect(t.pointee,vars);return;}
  t.args.forEach(v=>collect(v,vars));
}
function region(name:string,vars:Variables):Term{
  const id="$"+name;
  if(name==="_"||name==="static")return {...value(id),region:true};
  const r=vars.get(id);
  check(r?.region,"unbound lifetime "+name);
  return r;
}
function constant(row:string[],vars:Variables):InferredTerm{
  check(row.length===1,"unsupported const expression "+row.join(" "));
  const formal:InferredTerm|undefined=vars.get(row[0]);
  if(formal){
    check(formal.constant||/^\d+$/.test(formal.name),"expected const argument "+row[0]);
    return formal;
  }
  return {...value(String(integer(row[0]))),constant:true};
}
function standard(name:string,args:Term[]){
  check(prelude.get(name)===args.length,"incorrect arity for "+name);
  return value(name,...args);
}
function comma(rows:string[][]){
  return rows.flatMap((r,i)=>i?[",",...r]:r);
}
function fromType(type:BodyType):BodyArgument{return {kind:"type",type,row:type.row};}
function oneName(t:BodyType|undefined,name:string){
  return t?.kind==="path"&&t.path.segments.length===1&&t.path.segments[0]===name&&
    !t.path.call&&!t.path.qualifier&&!t.path.args[0].length;
}
function conversion(f:FnItem,parameter:string){
  return f.receiver?.kind==="owned"&&!f.receiver.mutable&&!f.receiver.type&&!f.modifiers.length&&
    !f.params.length&&!f.predicates.length&&!f.args.length&&!f.variadic&&oneName(f.result,parameter);
}
function concrete(t:Term):boolean{
  if(t.parameter||t.region||t.borrow)return false;
  if(!t.binding)return !t.def&&primitive.test(t.name)&&t.name!=="str";
  return (t.def?.kind==="struct"||t.def?.kind==="enum")&&t.args.every(concrete);
}
const conversions=new WeakMap<Definition,boolean>();
function identityConversion(b:RecordBinding,trait:Definition){
  const known=conversions.get(trait);
  if(known!==undefined)return known;
  const ok=checkConversion(b,trait);
  conversions.set(trait,ok);
  return ok;
}
function checkConversion(b:RecordBinding,trait:Definition){
  if(trait.kind!=="trait"||trait.alias||trait.params.length!==1||trait.predicates.length||
      trait.bounds.length||trait.items.length!==1||trait.modifiers.length)return false;
  const p=trait.params[0],f=trait.items[0];
  if(p.kind!=="type"||p.bounds.length||p.default||p.attrs.length||f.kind!=="fn"||
      !conversion(f,p.name)||f.row.at(-1)!==";")return false;
  let count=0;
  for(const d of b.owner.source().implementations){
    const t=d.row,start=d.start,end=t.indexOf("{",start);
    if(t[start+1]!=="<"||t[start+3]!==">"||t[end-2]!=="for"||t[end-1]!==t[start+2])continue;
    const header=bodyDeclaration(d,{signaturesOnly:true,member:()=>false});
    if(header.kind!=="impl"||header.trait?.kind!=="path")continue;
    const path=header.trait.path;
    if(path.call||path.qualifier||!sameBinding(b.owner.find(path.segments),b))continue;
    const item=bodyDeclaration(d,{signaturesOnly:true});
    if(item.kind!=="impl")return false;
    const key=item.params[0],args=path.args.at(-1)!,method=item.items[0];
    if(item.negative||item.modifiers.length||item.predicates.length||item.params.length!==1||
        key.kind!=="type"||key.bounds.length||key.default||key.attrs.length||
        !oneName(item.self,key.name)||path.args.slice(0,-1).some(a=>a.length)||args.length!==1||
        args[0].kind!=="type"||!oneName(args[0].type,key.name)||item.items.length!==1||
        method.kind!=="fn"||method.name!==f.name||!conversion(method,key.name)||
        method.row.slice(-3).join(" ")!=="{ self }")return false;
    count++;
  }
  return count===1;
}

export class BodyInference{
  readonly catalog:BodyCatalog;
  // A declaration in this translation unit may come back as the field
  // or return type of an imported item. Resolve it only after checking
  // the access path, owner and actual generic arguments.
  localDefinition?:(binding:RecordBinding,indexed:Definition)=>Definition|undefined;
  // Optional native types must be resolved identically in a local signature,
  // an input field and a generic argument sent back to the source catalog.
  runtime?:{
    external(b:RecordBinding,args:Term[]):Term|undefined;
    associated?(on:Term,name:string,qualified?:{trait:RecordBinding;args:Term[]}):Term|undefined;
    bound?(type:BodyType,vars:Variables,scope:RecordScope,resolve:(ty:BodyType)=>Term):Term|undefined;
    syntax(t:Term,from:RecordScope):BodyType|undefined;
    projection(t:Term,args:string[]):string|undefined;
  };
  private readonly defaults=new Set<Definition>();
  private readonly aliases=new Set<Definition>();
  // Instantiation retains the original row of a supplied argument. Its
  // Term therefore survives an identically named generic in the callee.
  private readonly supplied=new WeakMap<string[],InferredTerm>();
  constructor(readonly scope:RecordScope,private readonly name:NameOf=b=>b.name){
    this.catalog=new BodyCatalog(scope,(a,b)=>{
      const left=this.supplied.get(a.row),right=this.supplied.get(b.row);
      // An input parameter is identified by its binder, never by a
      // same-named nominal declaration in the consumer's module.
      if(left?.parameter||right?.parameter)return left===right;
    });
  }
  private encode(t:InferredTerm,from:RecordScope):BodyArgument{
    if(t.region){
      check(t.name.startsWith("$")&&!t.borrow&&!t.args.length,"invalid lifetime "+t.name);
      const name=t.name.slice(1);
      return {kind:"lifetime",name,row:["'",name]};
    }
    if(t.constant||/^\d+$/.test(t.name)){
      check(!t.borrow&&!t.args.length,"invalid const argument "+t.name);
      const row=[t.name];
      return {kind:"const",value:row,row};
    }
    return fromType(this.encodeType(t,from));
  }
  private encodeType(t:InferredTerm,from:RecordScope):BodyType{
    let type:BodyType;
    if(t.borrow){
      const target=this.encodeType(plain(t),from),mutable=t.borrow==="mut";
      const lifetime=t.lifetime?.name.slice(1);
      type={kind:"reference",mutable,target,lifetime,
        row:["&",...lifetime?["'",lifetime]:[],...mutable?["mut"]:[],...target.row]};
    }else if(t.binding||t.def||t.parameter||t.container){
      type=namedBodyType(t.binding?.name??t.name,t.args.map(a=>this.encode(a,from)));
    }else if(t.name==="!"){
      type={kind:"never",row:["!"]};
    }else if(t.name==="()"||t.name==="tuple"){
      const items=t.args.map(a=>this.encodeType(a,from));
      type={kind:"tuple",items,row:["(",...comma(items.map(i=>i.row)),...items.length===1?[","]:[],")"]};
    }else if(t.name==="array"||t.name==="slice"){
      check(t.args.length===1,"invalid sequence type");
      const element=this.encodeType(t.args[0],from);
      if(t.name==="array"){
        check(t.length!==undefined,"array length required");
        const length=[String(integer(String(t.length)))];
        type={kind:"array",element,length,row:["[",...element.row,";",...length,"]"]};
      }else type={kind:"slice",element,row:["[",...element.row,"]"]};
    }else if(t.name==="fn"){
      check(t.args.length,"function result required");
      const result=this.encodeType(t.args.at(-1)!,from);
      const params=t.args.slice(0,-1).map(a=>{
        const type=this.encodeType(a,from);
        return {type,row:type.row,attrs:[]};
      });
      type={kind:"fn",unsafe:false,variadic:false,binders:[],params,result,
        row:["fn","(",...comma(params.map(a=>a.row)),")","->",...result.row]};
    }else{
      const runtime=this.runtime?.syntax(t,from);
      if(runtime)type=runtime;
      else{
        check(primitive.test(t.name)&&!t.args.length||prelude.get(t.name)===t.args.length,
          "missing nominal binding "+t.name);
        type=namedBodyType(t.name,t.args.map(a=>this.encode(a,from)));
      }
    }
    this.supplied.set(type.row,t);
    return this.catalog.substitute(type,new Map(),t.binding?.owner??t.container?.source.owner??from);
  }
  private argument(a:BodyArgument,vars:Variables,scope:RecordScope):InferredTerm{
    if(a.kind==="lifetime")return region(a.name,vars);
    if(a.kind==="const")return constant(a.value,vars);
    if(a.kind==="type")return this.resolve(a.type,vars,scope);
    throw SyntaxError("associated argument requires a trait binding "+a.name);
  }
  private receiver(t:Term,from:RecordScope){
    check(t.binding,"expected a nominal receiver "+t.name);
    const receiver=this.catalog.receiver(t.binding,t.args.map(a=>this.encode(a,from)),from);
    check(!t.def||t.def===receiver.definition,"stale declaration "+t.name);
    return {...receiver,borrow:t.borrow};
  }
  generic(t:Term):Term{
    check(t.def&&t.binding,"expected a declared receiver "+t.name);
    return {...dereferenced(t),args:t.def.params.map(param)};
  }
  // A type alias imports the enum's data, not a second set of variants.
  // Follow the target in the defining module with the alias's own binders.
  // Keep the original term when spelling the caller's signature.
  representation(t:Term):Term{
    const seen=new Set<Definition>();
    while(t.def?.kind==="type"&&t.def.target&&t.binding){
      const d=t.def;
      check(!seen.has(d)&&d.params.length===t.args.length,"invalid or recursive type alias "+d.name);
      seen.add(d);
      const vars:Variables=new Map();
      d.params.forEach((p,i)=>vars.set(paramKey(p),t.args[i]));
      t=this.resolve(d.target,vars,t.binding.owner);
      check(!t.borrow,"alias to reference requires explicit dereference");
    }
    return t;
  }
  implementation(t:Term,trait:RecordBinding,args:Term[],from=this.scope){
    if(!t.binding||t.borrow)return;
    const receiver=this.receiver(t,this.scope);
    const origins=args.flatMap(a=>a.binding?.owner.local?[a.binding.owner]:[]);
    const hit=this.catalog.implementation(receiver,trait,args.map(v=>this.encode(v,from)),from,origins);
    if(hit)return this.instantiated(t,hit,args);
  }
  externalImplementation(t:Term,select:(trait:RecordBinding)=>boolean,arity=0){
    if(!t.binding||t.borrow)return;
    const hit=this.catalog.externalImplementation(this.receiver(t,this.scope),select,arity);
    if(hit)return this.instantiated(t,hit,[]);
  }
  private instantiated(t:Term,hit:{owner:RecordScope;impl:ImplItem;substitutions:BodySubstitutions},args:Term[]){
    const vars:Variables=new Map();
    collect(t,vars);
    args.forEach(a=>collect(a,vars));
    for(const [key,entry] of hit.substitutions)
      vars.set(key,key==="Self"?t:this.argument(entry.argument,vars,entry.scope));
    return {owner:hit.owner,impl:hit.impl,vars};
  }
  external(b:RecordBinding,args:Term[],from=this.scope):Term{
    const c=container(b);
    if(c)return containerTerm(c,args);
    const id=b.external?.replace(/^(?:std|core|alloc)::/,"");
    const builtIn=id&&library.get(id);
    if(builtIn)return standard(builtIn,args);
    const vars:Variables=new Map();
    args.forEach(a=>collect(a,vars));
    const receiver=this.catalog.receiver(b,args.map(a=>this.encode(a,from)),from);
    const def=receiver.definition;
    // A public field or method may name a private type alias in its own
    // module. The catalog checked the declaration's lexical access above.
    // Resolve such an alias there, exposing only its independently checked
    // target. Private nominal inputs and direct private imports stay invalid.
    const hidden=!this.scope.accessible(b.owner,def.vis);
    const inline=def.kind==="type"&&!b.owner.local&&b.owner.inlineAlias?.(b.name);
    if(hidden||inline)check((inline||from!==this.scope)&&def.kind==="type"&&def.target&&(inline||def.target.kind==="path")&&
      !def.predicates.length&&!def.bounds.length&&!def.modifiers.length&&
      def.params.every(p=>p.kind!=="const"&&!p.attrs.length&&!p.bounds.length)&&
      def.attrs.every(a=>metadataAttribute(a))&&!this.aliases.has(def),"inaccessible input type "+b.name);
    const omitted=args.length<def.params.length;
    if(omitted){
      check(!this.defaults.has(def),"recursive generic default "+def.name);
      this.defaults.add(def);
    }
    try{
      const actuals=def.params.map(p=>{
        const entry=receiver.substitutions.get(paramKey(p))!;
        return this.argument(entry.argument,vars,entry.scope);
      });
      if((hidden||inline)&&def.kind==="type"&&def.target){
        const env:Variables=new Map();
        def.params.forEach((p,i)=>env.set(paramKey(p),actuals[i]));
        this.aliases.add(def);
        try{
          const target=this.resolve(def.target,env,b.owner);
          check(!target.borrow||inline&&target.borrow==="shared","alias to reference requires explicit dereference");
          return target;
        }finally{this.aliases.delete(def);}
      }
      const own=this.localDefinition?.(b,def);
      if(own)return {name:own.name,args:actuals,def:own};
      return {name:this.name(b,def),args:actuals,binding:b,def};
    }finally{if(omitted)this.defaults.delete(def);}
  }
  resolve(type:BodyType|undefined,vars:Variables,scope=this.scope):InferredTerm{
    if(!type)return value("()");
    const supplied=this.supplied.get(type.row);
    if(supplied)return supplied;
    scope=this.catalog.scopeOf(type,scope);
    switch(type.kind){
      case "group":return this.resolve(type.inner,vars,scope);
      case "never":return value("!");
      case "reference":{
        const lifetime=type.lifetime?region(type.lifetime,vars):undefined;
        const iter=iteratorObject(type,vars,scope,t=>this.resolve(t,vars,scope));
        if(iter)return {...iter,lifetime};
        const target=this.resolve(type.target,vars,scope);
        check(!target.borrow||!type.mutable,"nested mutable reference requires its own place");
        return {...target,borrow:type.mutable?"mut":"shared",lifetime,pointee:target.borrow?target:undefined};
      }
      case "slice":return value("slice",this.resolve(type.element,vars,scope));
      case "array":{
        const n=constant(type.length,vars);
        check(!n.parameter,"symbolic array length requires a const instantiation");
        return {...value("array",this.resolve(type.element,vars,scope)),length:integer(n.name)};
      }
      case "tuple":return value(type.items.length?"tuple":"()",...type.items.map(t=>this.resolve(t,vars,scope)));
      case "fn":return functionPointer(type,vars,(t,env)=>this.resolve(t,env,scope));
      case "path":{
        const p=type.path;
        if(p.qualifier&&!p.call&&p.segments.length===1&&!p.args[0].length){
          const on=this.resolve(p.qualifier.type,vars,scope);
          const path=p.qualifier.trait;
          if(on.binding&&!on.borrow&&!on.parameter&&path&&!path.qualifier&&!path.call&&path.args.every(a=>!a.length)){
            const trait=scope.find(path.segments);
            if(trait?.kind==="trait"&&trait.owner.local)
              return associatedInput(this,on,trait,scope,p.segments[0],type.row.join(""));
          }
          if(on.parameter&&on.traitKey&&!on.borrow&&this.runtime?.associated){
            const trait=path&&scope.find(path.segments);
            check(!path||trait?.kind==="trait"&&!path.qualifier&&!path.call&&path.args.slice(0,-1).every(a=>!a.length),
              "unknown associated type qualifier");
            const slot=this.runtime.associated(on,p.segments[0],trait&&path&&{
              trait,args:path.args.at(-1)!.map(a=>this.argument(a,vars,scope))});
            if(slot)return slot;
          }
        }
        check(!p.call&&!p.qualifier&&p.args.slice(0,-1).every(a=>!a.length),
          "qualified associated type "+type.row.join(" "));
        const name=p.segments.join("::"),formal=vars.get(name)??vars.get(tsName(name));
        const args=p.args.at(-1)!;
        if(formal){
          check(!args.length,"applied type parameter "+name);
          return formal;
        }
        if(!args.length&&p.segments.length===2&&this.runtime?.associated){
          const on=vars.get(p.segments[0])??vars.get(tsName(p.segments[0]));
          if(on?.traitKey&&on.parameter&&!on.borrow){
            const slot=this.runtime.associated(on,p.segments[1]);
            if(slot)return slot;
          }
        }
        if(primitive.test(name)&&!args.length&&scope.primitive(name))return value(name);
        const actuals=args.map(a=>this.argument(a,vars,scope));
        if(prelude.has(name)&&scope.prelude(name))return standard(name,actuals);
        const b=scope.find(p.segments);
        const runtime=b&&this.runtime?.external(b,actuals);
        if(runtime)return runtime;
        check(b&&["struct","enum","union","type","trait"].includes(b.kind),"unresolved type "+name);
        return this.external(b,actuals,scope);
      }
      case "impl":case "dyn":{
        if(type.kind==="dyn"){
          const target=this.runtime?.bound?.(type,vars,scope,t=>this.resolve(t,vars,scope));
          if(target)return target;
        }
        const callback=callType(type.bounds,vars,scope,(t,env)=>this.resolve(t,env,scope));
        if(callback)return callback;
        if(type.kind==="impl"){
          const iter=iterationType(type.bounds,vars,scope,t=>this.resolve(t,vars,scope));
          if(iter)return iter;
        }
        throw SyntaxError("unsupported input type "+type.row.join(" "));
      }
      default:throw SyntaxError("unsupported input type "+type.row.join(" "));
    }
  }
  field(t:Term,key:string,fields?:Field[],from=this.scope,strict=false):InferredField|undefined{
    if(!t.binding)return;
    if(fields&&t.def?.kind==="type")t=this.representation(t);
    const r=this.receiver(t,from),vars:Variables=new Map();
    collect(t,vars);
    const name=/^\d+$/.test(key)?"_"+key:key;
    if(r.definition.kind==="enum"){
      // Rust enum payloads inherit the enum's visibility. Reject a field
      // table supplied by an unrelated enum, even if all names coincide.
      check(fields&&r.definition.cases.some(c=>c.fields===fields),"expected a selected enum variant");
      const field=fields.find(f=>f.name===key);
      if(!field)return;
      const owner=r.binding.owner;
      const substitutions=new Map(r.substitutions);
      if(field.type.row.includes("::")){
        for(const [name,selected] of associatedFields(this,t,r,field.type))
          substitutions.set(name,{scope:owner,argument:this.encode(selected,owner)});
      }
      const ast=this.catalog.substitute(field.type,substitutions,owner);
      return {name,owner,field,type:this.resolve(ast,vars,owner)};
    }
    const f=this.catalog.field(r,key,from,strict);
    if(!f)return;
    check(f.definition.kind!=="union","unsafe union field access "+key);
    return {name,owner:f.owner,field:f.field,type:this.resolve(f.type,vars,f.owner)};
  }
  private input(t:BodyType,vars:Variables,owner:RecordScope,conversion:(trait:RecordBinding)=>void){
    if(t.kind==="impl"){
      const target=this.runtime?.bound?.(t,vars,owner,ty=>this.resolve(ty,vars,owner));
      if(target)return target;
    }
    // An upstream parameter "impl Trait<K>" can admit K itself, but only
    // after proving the actual identity conversion in the trait's module.
    // Keep FnItem intact and never specialize an opaque return this way.
    if(t.kind!=="impl"||owner===this.scope||t.bounds.some(b=>b.kind==="trait"&&!!b.path.call))
      return this.resolve(t,vars,owner);
    const iter=iterationType(t.bounds,vars,owner,t=>this.resolve(t,vars,owner));
    if(iter)return iter;
    const bound=t.bounds[0];
    check(t.bounds.length===1&&bound.kind==="trait"&&!bound.optional&&!bound.negative&&
      !bound.async&&!bound.constant&&!bound.binders.length,"unsupported opaque input bound");
    const path=bound.path,args=path.args.at(-1)!;
    check(!path.qualifier&&!path.call&&path.args.slice(0,-1).every(a=>!a.length),"unsupported opaque input arguments");
    const scope=this.catalog.scopeOf(path,owner),trait=scope.find(path.segments);
    const string=!args.length&&standardToString(scope,path.segments,trait);
    if(string){
      conversion(string);
      return standard("String",[]);
    }
    check(args.length===1&&args[0].kind==="type","unsupported opaque input arguments");
    const into=standardInto(scope,path.segments,trait);
    if(into){
      const input=this.resolve(args[0].type,vars,scope);
      const known=(v:Term):boolean=>!v.pointee&&!v.callable&&!v.opaqueIterator&&!v.borrow&&
        (v.region||!v.parameter&&v.name!=="_"&&v.name!=="!"&&v.args.every(known));
      check(known(input),"non-concrete Into target "+input.name);
      conversion(into);
      return input;
    }
    check(trait?.kind==="trait"&&trait.owner.local&&identityConversion(trait,this.catalog.declaration(trait,scope)),
      "unproven identity conversion "+path.segments.join("::"));
    const input=this.resolve(args[0].type,vars,scope);
    check(concrete(input),"non-concrete conversion target "+input.name);
    conversion(trait);
    return input;
  }
  private signature(fn:FnItem,owner:RecordScope,env:BodySubstitutions,inputs:Term[],self?:Term):Signature{
    check(!fn.variadic,"unsupported variadic input "+fn.name);
    check(fn.modifiers.every(m=>m==="const"),"unsupported input modifier "+fn.modifiers.join(" "));
    const vars:Variables=new Map();
    inputs.forEach(v=>collect(v,vars));
    if(self)vars.set("Self",dereferenced(self));
    for(const [key,a] of env){
      if(key==="Self"||key.startsWith("Self::"))continue;
      vars.set(key,this.argument(a.argument,vars,a.scope));
    }
    const own=new Set<string>();
    for(const p of fn.params){
      const name=paramName(p);
      check(!own.has(name)&&!p.attrs.length,"duplicate or attributed function parameter "+name);
      own.add(name);
      vars.set(name,param(p));
    }
    const conversions=new Map<number,RecordBinding>();
    const args=fn.args.map((a,i)=>this.input(a.type,vars,owner,b=>conversions.set(i,b)));
    const result=this.resolve(fn.result,vars,owner);
    if(fn.receiver?.type){
      const explicit=this.resolve(fn.receiver.type,vars,owner);
      check(self&&sameType(plain(explicit),dereferenced(self)),"unsupported explicit receiver "+fn.name);
      if(explicit.borrow)fn={...fn,receiver:{...fn.receiver,kind:explicit.borrow,
        mutable:explicit.borrow==="mut",lifetime:explicit.lifetime?.name.slice(1)}};
    }
    return conversions.size?{fn,vars,args,result,conversions}:{fn,vars,args,result};
  }
  method(t:Term,key:string,options:InferenceOptions={}):InferredMethod|undefined{
    if(!t.binding)return;
    const from=options.from??this.scope,r=this.receiver(t,from);
    const m=this.catalog.method(r,key,{from,static:options.static,trait:options.trait,strict:options.strict,
      args:options.args?.map(a=>this.encode(a,from)),traitArgs:options.traitArgs?.map(a=>this.encode(a,from))});
    if(!m)return;
    const inputs=[t,...options.args??[],...options.traitArgs??[]];
    const signature=this.signature(m.signature,m.signatureOwner,m.substitutions,inputs,t);
    const recv=signature.fn.receiver;
    if(recv?.kind==="mut")check(t.borrow!=="shared"&&(options.mutable!==false||t.borrow==="mut"),
      "E0596 expected mutable receiver "+key);
    // A borrowed method contract cannot promote the shared receiver to an
    // exclusive reference. An independently borrowed result may still
    // have the same type (for example a method returning its other input).
    if(recv?.kind==="shared"&&signature.result.borrow==="mut"&&sameType(plain(signature.result),dereferenced(t))){
      const result=signature.fn.result;
      check(result?.kind==="reference"&&result.lifetime&&result.lifetime!=="_"&&
        result.lifetime!==recv.lifetime,"unverified mutable receiver result "+key);
    }
    if(recv?.kind==="owned"&&t.borrow)check(copy(dereferenced(t)),"E0507 cannot move out of borrowed receiver "+t.name);
    return {...signature,owner:m.owner,signatureOwner:m.signatureOwner,impl:m.impl,trait:m.trait};
  }
  function(b:RecordBinding,args:Term[]=[],from=this.scope):Signature{
    const fn=this.catalog.function(b,from);
    check(!b.foreignItem,"foreign function requires ABI resolution "+b.name);
    const m=this.catalog.specialize(fn,b.owner,args.map(a=>this.encode(a,from)),from);
    return this.signature(m.signature,b.owner,m.substitutions,args);
  }
}
function sameType(a:Term,b:Term):boolean{
  if(!sameContainer(a,b))return false;
  if(a.binding||b.binding){
    if(!b.binding||!sameBinding(a.binding,b.binding))return false;
  }else if(a.name!==b.name||a.parameter!==b.parameter||a.region!==b.region)return false;
  return a.borrow===b.borrow&&a.length===b.length&&a.args.length===b.args.length&&a.args.every((v,i)=>sameType(v,b.args[i]));
}
// By-value receivers cannot generally be called through a reference.
// Be conservative for a manual Copy impl or an unproven generic bound.
export function copy(t:Term):boolean{
  if(t.borrow)return t.borrow==="shared";
  if(t.indexed==="Idx"||phantom(t))return true;
  if(!t.binding&&!t.def&&!t.parameter){
    if(t.region||t.name==="()"||t.name==="fn"||primitive.test(t.name)&&t.name!=="str")return true;
    if(t.name==="tuple"||t.name==="array")return t.args.every(copy);
  }
  if(!t.binding||!t.def||!t.binding.owner.prelude("Copy"))return false;
  if(!t.def.attrs.some(a=>a[0]==="derive"&&a[1]==="("&&a.some((x,i)=>
    x==="Copy"&&["(",","].includes(a[i-1])&&[",",")"].includes(a[i+1]))))return false;
  return t.args.every((a,i)=>t.def!.params[i].kind!=="type"||copy(a));
}
