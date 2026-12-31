// The storage in host-hash uses JS Map/Set equality. Type-only uses and
// empty constructors do not compare keys. Verify the actual key type at
// every operation that does, including the borrowed argument to a lookup.
import {directHashKey,hashCall} from "./body-hash-key";
import {verifyHashBuilder} from "./collection-aliases";
import {indexedAlias} from "./body-index-alias";
import {StableInput} from "./body-stable-hasher";
import {stableSink} from "./stable-hasher-input";
import {emptySlot,inferEmpty,open} from "./body-construct";
import {cursor,defaultValue,exact,inferred} from "./body-iter";
import {hashMap as map,hashCollection as collection,orderedMap,standardCollection} from "./body-hash-type";
import {iteration,iteratorPayload,sourceItem} from "./body-iterator-bounds";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {bool,borrowed,ident,numeric,plain,same,term,unit,value,
  type BodyValues,type Term,type Value,type Variables} from "./body-values";
import {types} from "./receiver-types";
import type {Expr,Path} from "./body-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Use} from "./use";
import type {Row} from "./item-syntax";

type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
const builder=(b?:RecordBinding)=>b?.kind==="struct"&&b.name==="FxBuildHasher"&&b.owner.id==="rustc_hash"&&
  b.owner.registry==="rustc-hash-2.1.4";
const known=(b?:RecordBinding)=>collection(b)||builder(b);
// The default builder of an input from another crate is part of its
// nominal type. It does not grant a constructor or a BuildHasher impl.
const randomState=(b:RecordBinding)=>b.kind==="struct"&&b.external==="std::hash::random::RandomState";
const typeInput=(b:RecordBinding)=>known(b)||randomState(b);
const runtimeName=(b:RecordBinding)=>b.indexBuilder?b.hashMap?"FxIndexMap":"FxIndexSet":b.name;
const option=(item:Term)=>term("Option",iteratorPayload(item));
const text=(t:Term)=>!t.binding&&!t.def&&!t.parameter&&(t.name==="String"||t.name==="str");
function argument(x:Expr,emit:Evaluate,want?:Term){
  const pre:Row=[],v=emit(x,pre,want&&open(want)?undefined:want);
  ensure(!pre.length,"non-local hash argument");
  if(want)exact(v.type,want);
  return v;
}
function lookup(k:Term,x:Expr,emit:Evaluate){
  if(x.kind==="unary"&&x.op==="&"&&x.value.kind==="literal"&&!text(k))
    return argument(x.value,emit,plain(k)).ts;
  const v=argument(x,emit);
  ensure(v.type.borrow,"hash lookup needs a borrowed key");
  const q=plain(v.type);
  if(!k.borrow&&k.name==="String"&&text(q)&&q.name==="str"&&!q.borrow)return v.ts;
  ensure(same(k,q)&&(!q.borrow||q.borrow===k.borrow),"wrong borrowed hash key "+q.name);
  return q.name==="String"&&v.type.borrow==="mut"?v.ts+".text":v.ts;
}
export class HashValues{
  private readonly names=new Map<string,string>();
  private readonly values=new Set<string>();
  private readonly checked=new Set<RecordScope>();
  private readonly pendingText=new Set<Term>();
  private readonly stable:StableInput;
  constructor(readonly space:BodyValues,readonly cfg:ReadonlySet<string>){
    this.stable=new StableInput(space);
  }
  private verify(b:RecordBinding){
    if(b.indexBuilder){this.verify(b.indexBuilder);return;}
    const owner=b.owner;
    if(randomState(b)||standardCollection(b)||this.checked.has(owner))return;
    verifyHashBuilder(owner,this.cfg);
    ensure(owner.find(["HashMap"])?.external==="std::collections::hash::map::HashMap"&&
      owner.find(["HashSet"])?.external==="std::collections::hash::set::HashSet"&&
      builder(owner.find(["FxBuildHasher"])),"unexpected hash storage");
    this.checked.add(owner);
  }
  private use(b:RecordBinding,needed=false){
    this.verify(b);
    const name=runtimeName(b);
    if(needed)this.values.add(name);
    const local=this.names.get(name);
    if(local)return local;
    ensure(!this.space.used.has(name),"shadowed hash runtime "+name);
    this.space.used.add(name);
    this.names.set(name,name);
    return name;
  }
  hasher(key:"Hasher"|"Hash"="Hasher",runtime=false){
    if(runtime)this.values.add(key);
    const local=this.names.get(key);
    if(local)return local;
    let name:string=key;
    while(this.space.used.has(name))name="$"+name;
    this.space.used.add(name);
    this.names.set(key,name);
    return name;
  }
  register(u:Use){
    if(u.vis||u.glob||u.extern)return false;
    const s=this.space.ctx.scope,raw=s.find(u.path),b=raw&&indexedAlias(raw,s);
    if(b&&this.stable.register(u,b))return true;
    if(!b||!typeInput(b)||u.local==="_")return false;
    this.verify(b);
    const name=runtimeName(b);
    ensure(!this.names.has(name)&&sameBinding(s.find([u.local]),b)&&!this.space.local.has(u.local),
      "invalid hash binding "+u.local);
    this.names.set(name,ident(u.local));
    return true;
  }
  external(b:RecordBinding,args:Term[]):Term|undefined{
    if(stableSink(b))return this.stable.external(b,args);
    b=indexedAlias(b,this.space.ctx.scope);
    if(!typeInput(b))return;
    this.verify(b);
    ensure(args.length===(map(b)?2:collection(b)?1:0)&&!args.some(a=>a.region),"invalid hash arity "+b.name);
    if(orderedMap(b)&&!open(args[0])&&args[0].name!=="_"){
      // Idx, Eq and Hash alone do not imply the Ord required by BTreeMap.
      ensure(!args[0].indexed,"missing ordered key");
      if(!this.space.orderedInput?.(args[0]))directHashKey(args[0],b);
    }
    return {...term(b.name,...args),binding:b};
  }
  spelling(t:Term){
    if(stableSink(t.binding))return this.stable.spelling();
    if(t.binding&&typeInput(t.binding))return this.use(t.binding)+types(t.args.map(a=>this.space.spelling(a)));
  }
  projection(t:Term,args:Row){
    if(stableSink(t.binding))return this.stable.projection();
    if(!t.binding||!typeInput(t.binding))return;
    this.use(t.binding);
    return 'import("@rc2ts/hash").'+runtimeName(t.binding)+types(args);
  }
  publish(){
    // A lookup borrows its key. It cannot choose between String and &str.
    // Require a separate constraint to resolve the empty collection.
    for(const k of this.pendingText)ensure(text(k)&&!k.pointee&&
      (k.name==="str"?k.borrow==="shared":!k.borrow),"unverified Borrow<str> key");
    const stable=this.stable.publish();
    if(!this.names.size)return stable;
    const list=Array.from(this.names,([key,id])=>(this.values.has(key)?"":"type ")+key+(key===id?"":" as "+id));
    return (stable?stable+"\n":"")+'import { '+list.join(", ")+' } from "@rc2ts/hash";';
  }
  constant(p:Path,vars:Variables){
    if(p.qualifier||p.args.some(a=>a.length)||vars.has(p.segments.join("::")))return;
    const b=this.space.ctx.scope.find(p.segments);
    if(b&&builder(b))return value(this.external(b,[])!,this.use(b,true));
  }
  private owner(p:Path,vars:Variables,want?:Term){
    const ns=p.segments.slice(0,-1),name=ns.join("::"),op=p.segments.at(-1)!;
    if(!ns.length||p.qualifier||p.args.at(-1)!.length||p.args.slice(0,-2).some(r=>r.length)||
       vars.has(name)||this.space.local.has(name)||!["new","with_hasher","default","from","from_iter"].includes(op))return;
    const s=this.space.ctx.scope;
    if(name==="Default"&&op==="default"&&s.prelude("Default")&&!s.find(ns)&&known(want?.binding))return want?.binding;
    const raw=s.find(ns),b=raw&&indexedAlias(raw,s);
    if(b&&known(b)&&(!["new","from"].includes(op)||standardCollection(b)))return b;
  }
  private target(b:RecordBinding,p:Path,vars:Variables,want?:Term,allowOpen=false){
    const n=map(b)?2:collection(b)?1:0;
    const params=p.args.at(-2)!;
    ensure(!params.length||params.length===n,"wrong hash type argument count");
    if(want)ensure(!want.borrow&&sameBinding(want.binding,b),"unexpected hash constructor result");
    const args=Array.from({length:n},(_,i)=>{
      const expected=want?.args[i];
      const explicit=params[i]&&params[i].join("")!=="_"?this.space.annotation(params[i],vars):undefined;
      if(explicit&&expected&&expected.name!=="_")exact(explicit,expected);
      const t=explicit??(expected&&expected.name==="_"&&!open(expected)?undefined:expected);
      ensure(t||allowOpen,"E0282 missing hash type argument");
      return t??emptySlot();
    });
    return this.external(b,args)!;
  }
  empty(x:Expr,vars:Variables,context?:Term,hint?:Term){
    if(x.kind!=="call"||x.callee.kind!=="path")return;
    const p=x.callee.path,b=this.owner(p,vars,hint??context);
    if(!b||!collection(b)||["from","from_iter"].includes(p.segments.at(-1)!))return;
    const want=hint??(sameBinding(context?.binding,b)?context:undefined);
    return this.target(b,p,vars,want,true);
  }
  private receive(target:Term,item:Term){
    const b=target.binding;
    ensure(b&&collection(b),"expected hash collection");
    const pair=map(b);
    if(pair)ensure(!item.borrow&&!item.def&&!item.binding&&!item.parameter&&item.name==="tuple"&&item.args.length===2,
      "expected key-value pair");
    const args=pair?item.args:[item];
    args.forEach((t,i)=>inferEmpty(target.args[i],t));
    const t=inferred(target,this.external(b,args)!);
    directHashKey(t.args[0],b);
    return t;
  }
  collect(target:Term,item:Term,input:Value){
    if(!target.binding||!collection(target.binding))return;
    const result=this.receive(target,item);
    if(orderedMap(target.binding)&&!input.intoItems)
      return value(result,this.use(target.binding,true)+".from_cursor("+input.ts+")");
    const items=input.intoItems??input.ts+".collect()";
    return value(result,this.use(target.binding,true)+".from_iter("+items+")");
  }
  private source(target:Term,op:string,x:Expr,emit:Evaluate){
    const wanted=map(target.binding)?term("tuple",...target.args):target.args[0];
    const hint=x.kind==="array"&&!target.args.some(a=>a.name==="_")
      ?{...term("array",wanted),length:x.items.length}:undefined;
    const v=argument(x,emit,hint),source=iteration(v.type);
    ensure(!source.def&&!source.binding&&!source.parameter&&!source.container,"unsupported hash collection source");
    const cursor=source.name==="Iterator"||source.name==="IntoIterator";
    ensure(cursor?source.borrow!=="shared":["Vec","array","slice"].includes(source.name),"expected IntoIterator");
    if(op==="from")ensure(!source.borrow&&source.name==="array","expected array for From");
    const result=this.receive(target,cursor?source.args[0]:sourceItem(source,"into_iter"));
    return {type:result,ts:v.ts,cursor};
  }
  call(p:Path,vars:Variables,args:Expr[],want:Term|undefined,emit:Evaluate){
    const stable=this.stable.call(p,vars,args.length);
    if(stable)return stable;
    const b=this.owner(p,vars,want);
    if(!b)return;
    const op=p.segments.at(-1)!;
    if(op==="from"||op==="from_iter"){
      const trait=op==="from"?"From":"FromIterator",scope=this.space.ctx.scope;
      ensure(collection(b)&&args.length===1&&scope.prelude(trait)&&!scope.find([trait]),"unresolved "+trait);
      const v=this.source(this.target(b,p,vars,want,true),op,args[0],emit);
      const params=args[0].kind==="array"&&!args[0].items.length?types(v.type.args.map(a=>this.space.spelling(a))):"";
      return value(v.type,this.use(b,true)+"."+op+params+"("+v.ts+(v.cursor?".collect()":"")+")");
    }
    const t=this.target(b,p,vars,want);
    const typeArgs=p.args.at(-2)!.length&&!t.args.some(open)?types(t.args.map(a=>this.space.spelling(a))):"";
    const name=this.use(b,true)+"."+op+typeArgs;
    if(op==="default"){
      const scope=this.space.ctx.scope;
      ensure(!args.length&&scope.prelude("Default")&&!scope.find(["Default"]),"unverified hash Default");
      return value(t,name+"()");
    }
    if(op==="new"){
      ensure(!args.length&&standardCollection(b),"invalid std hash constructor");
      return value(t,name+"()");
    }
    ensure(collection(b)&&!standardCollection(b)&&args.length===1,"invalid hash constructor");
    const build=b.indexBuilder??b.owner.find(["FxBuildHasher"])!;
    const v=argument(args[0],emit,this.external(build,[])!);
    return value(t,name+"("+v.ts+")");
  }
  index(input:Value,key:Expr,emit:Evaluate){
    const {type:t,ts}=input;
    if(!map(t.binding))return;
    const k=lookup(t.args[0],key,emit);
    const v=value(t.args[1],hashCall(this.space,t,ts,"index",[k]));
    v.write=()=>{throw SyntaxError("HashMap has no IndexMut");};
    return v;
  }
  forSource(v:Value){
    const t=v.type;
    if(!collection(t.binding))return;
    if(orderedMap(t.binding)){
      ensure(t.borrow!=="mut","mutable BTreeMap iteration");
      const fields=t.borrow?t.args.map(a=>borrowed(a,"shared")):t.args;
      return cursor(term("tuple",...fields),v.ts,true);
    }
    return this.method(v,"into_iter",[],[],()=>{throw SyntaxError("unexpected iteration argument");});
  }
  method(input:Value,name:string,args:Expr[],fish:Row[],emit:Evaluate){
    const {type:t,ts}=input,b=t.binding;
    if(stableSink(b)){
      ensure(!fish.length,"unexpected writer type arguments");
      return this.stable.method(input,name,args.length,t=>argument(args[0],emit,t));
    }
    if(!b&&!t.def&&!t.parameter&&t.name==="std.collections.MapEntry"){
      const [item,map]=t.args;
      ensure(!t.borrow&&!fish.length&&!item.borrow&&(!orderedMap(map.binding)||name==="or_default"),
        "unsupported entry receiver "+name);
      const vector=()=>item.name==="Vec"&&!item.def&&!item.binding&&!item.parameter;
      let arg:string;
      if(name==="or_default"){
        ensure(!args.length&&!open(item),"unresolved entry default");
        if(orderedMap(map.binding)){
          ensure(vector(),"expected ordered vector entry");
          arg="";
        }else arg="() => "+defaultValue(item);
      }else if(name==="or_insert"){
        ensure(args.length===1,"invalid entry default");
        arg=argument(args[0],emit,item).ts;
      }else{
        ensure(name==="or_insert_with"&&args.length===1,"unsupported entry method "+name);
        const x=args[0];
        if(vector()&&x.kind==="path"&&x.path.segments.join("::")==="Vec::new"&&
          !x.path.qualifier&&!x.path.args.some(a=>a.length)&&this.space.ctx.scope.prelude("Vec")&&
          !this.space.local.has("Vec"))arg="() => []";
        else{
          ensure(!open(item),"unresolved entry initializer");
          const callback=argument(x,emit,term("fn",item));
          if(x.kind==="path"&&!callback.type.callKind)name="or_insert_with_fn";
          arg=callback.ts;
        }
      }
      const slot=ts+"."+name+"("+arg+")";
      if(!item.binding&&!item.def&&!item.parameter&&(numeric(item.name)||["char","bool"].includes(item.name)))
        return value(term("std.collections.EntrySlot",item),slot);
      ensure(!item.borrow&&(vector()||item.def?.kind==="struct"||collection(item.binding)),"unsupported entry value");
      return value(borrowed(item,"mut"),slot+".value",true);
    }
    if(!b||!collection(b))return;
    ensure(!fish.length,"unsupported hash method type arguments");
    const [key,item]=t.args,isMap=map(b);
    const write=()=>{
      ensure(input.mutable&&t.borrow!=="shared","cannot mutate shared hash storage");
      return input.write?.()??ts;
    };
    const invoke=(result:Term,mut:boolean,...params:string[])=>{
      ensure(params.length===args.length,"invalid hash method arity "+name);
      const operand=mut?write():ts;
      const call=hashCall(this.space,t,operand,name,params);
      return value(result,isMap&&result.name==="Option"?"("+call+(orderedMap(b)?"":"?.value")+" ?? null)":call);
    };
    if(name==="len")return invoke(term("usize"),false);
    if(name==="is_empty")return invoke(bool,false);
    if(name==="clear")return invoke(unit,true);
    if(isMap&&name==="entry"){
      ensure(args.length===1&&(!orderedMap(b)||item.name==="Vec"),"invalid map entry");
      const k=argument(args[0],emit,key);
      return invoke(term("std.collections.MapEntry",item,t),true,k.ts);
    }
    if(b.indexBuilder&&name==="get_index"){
      ensure(args.length===1,"invalid index arity");
      const k=argument(args[0],emit,term("usize"));
      const ref=(v:Term)=>borrowed(v,"shared");
      const result=isMap?term("tuple",ref(key),ref(item)):ref(key);
      return value(option(result),ts+".get_index("+k.ts+")");
    }
    if(name==="iter"||name==="into_iter"||isMap&&(name==="keys"||name==="values")){
      ensure(!args.length&&(t.borrow!=="mut"||name!=="into_iter"),"invalid or mutable hash iteration");
      const ref=(element:Term)=>name==="into_iter"&&!t.borrow?element:borrowed(element,"shared");
      const pair=isMap?term("tuple",ref(key),ref(item)):ref(key);
      const result=name==="keys"?ref(key):name==="values"?ref(item):pair;
      if(orderedMap(b)){
        const op=name==="keys"||name==="values"?name:"entries";
        const entries="Array.from("+ts+"."+op+"())";
        return {...cursor(result,"new "+this.space.helper("Iter")+"("+entries+")",true),
          intoItems:op==="entries"?ts+".pairs()":entries};
      }
      return cursor(result,ts+"."+name+"()",false,true);
    }
    if(name==="hasher"){
      ensure(!standardCollection(b),"std RandomState is not an explicit FxBuildHasher");
      const build=b.indexBuilder??b.owner.find(["FxBuildHasher"])!;
      return invoke(borrowed(this.external(build,[])!,"shared"),false);
    }
    if(name==="extend"){
      ensure(args.length===1&&this.space.ctx.scope.prelude("Extend"),"invalid Extend");
      // Extend commits each item before asking for the next, even if
      // producing a later element panics.
      const v=this.source(plain(t),name,args[0],emit);
      return value(unit,write()+(v.cursor?".extend_iter(":".extend(")+v.ts+")");
    }
    if(name==="insert_full"&&b.indexBuilder&&!isMap){
      ensure(args.length===1,"invalid indexed set insertion arity");
      const k=argument(args[0],emit,key);
      return invoke(term("tuple",term("usize"),bool),true,k.ts);
    }
    if(name==="insert"){
      ensure(args.length===(isMap?2:1),"invalid hash insertion arity");
      const k=argument(args[0],emit,key);
      if(!isMap)return invoke(bool,true,k.ts);
      const v=argument(args[1],emit,item);
      return invoke(option(item),true,k.ts,v.ts);
    }
    if(args.length===1){
      if(name===(isMap?"contains_key":"contains")){
        if(!open(key))return invoke(bool,false,lookup(key,args[0],emit));
        const v=argument(args[0],emit),q=v.type;
        ensure(text(q)&&q.name==="str"&&q.borrow==="shared"&&!q.pointee,"unresolved lookup key");
        this.pendingText.add(key);
        // Both proven representations use the same scalar text key.
        return value(bool,hashCall(this.space,{...t,args:[q,...t.args.slice(1)]},ts,name,[v.ts]));
      }
      if(name===(b.indexBuilder?"shift_remove":"remove"))return invoke(isMap?option(item):bool,true,lookup(key,args[0],emit));
      if(isMap&&name==="get")return invoke(option(borrowed(item,"shared")),false,lookup(key,args[0],emit));
    }
    throw SyntaxError("unsupported hash method "+name);
  }
}
