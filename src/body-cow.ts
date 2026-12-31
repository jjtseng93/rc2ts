// Only the canonical Cow and supported ToOwned pairs can use this adapter.
// A string's tag survives even though both payloads are JS strings.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {parseBodyType} from "./body-type";
import {metadataAttribute} from "./item-attributes";
import {borrowed,ident,same,str,term,value,type BodyValues,type Term,type Value,type Variables} from "./body-values";
import type {Expr,Path} from "./body-syntax";
import type {Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Use} from "./use";

type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
const bytes=term("slice",term("u8")),vec=term("Vec",term("u8")),string=term("String");
const cow="std.borrow.Cow";
const native=(t:Term)=>!t.def&&!t.binding&&!t.parameter&&!t.region&&!t.container;
const shared=(t:Term)=>borrowed(t,"shared");
const owned=(target:Term)=>target.name==="str"?string:vec;
export const cowText=term(cow,str);
export const recordCow=(t:Term)=>term("std.borrow.RecordCow",t);
export const recordCowTarget=(t:Term)=>native(t)&&t.name==="std.borrow.RecordCow"?t.args[0]:undefined;
export const cowTarget=(t:Term)=>native(t)&&t.name===cow?t.args[0]:undefined;
export function cowView(v:Value){
  const raw=recordCowTarget(v.type);
  if(raw)return value(shared(raw),v.ts);
  const target=cowTarget(v.type);
  if(target)return value(shared(target),v.ts+".as_ref()");
}
function keyOf(b?:RecordBinding){
  if(!b?.external||b.kind!=="external"&&b.owner.local)return;
  const id=b.external.replace(/^alloc::/,"std::");
  if(id==="std::borrow::Cow")return "Cow";
  if(id==="std::borrow::Cow::Borrowed")return "Borrowed";
  if(id==="std::borrow::Cow::Owned")return "Owned";
}
function byteList(t:Term){
  return native(t)&&["Vec","slice","array"].includes(t.name)&&t.args.length===1&&
    !t.args[0].borrow&&same(t.args[0],bytes.args[0]);
}
export class CowValues{
  private readonly names=new Map<string,string>();
  constructor(readonly space:BodyValues){}
  private use(key:string){
    const local=this.names.get(key);
    if(local)return local;
    ensure(!this.space.used.has(key),"shadowed Cow helper "+key);
    this.names.set(key,key);
    this.space.used.add(key);
    return key;
  }
  register(u:Use){
    if(u.vis||u.glob||u.extern||u.local==="_")return false;
    const scope=this.space.ctx.scope,b=scope.find(u.path),key=keyOf(b);
    if(!key)return false;
    const local=scope.find([u.local]);
    ensure(b&&sameBinding(local,b)&&keyOf(local)===key&&!this.names.has(key)&&!this.space.local.has(u.local),
      "invalid Cow import "+u.local);
    this.names.set(key,ident(u.local));
    return true;
  }
  external(b:RecordBinding,args:Term[]){
    if(keyOf(b)!=="Cow")return;
    ensure(args.length===1||args.length===2&&args[0].region,"expected Cow lifetime and target");
    const t=args.at(-1)!;
    ensure(!t.borrow&&native(t)&&(same(t,str)||t.name==="slice"&&byteList(t)),"unverified Cow target "+t.name);
    return term(cow,t);
  }
  // Keep aliases in the caller's own signature. A field can expose the
  // native representation only if the declaration itself fixes the target.
  alias(t:Term,resolve:(v:Term)=>Term){
    const b=t.binding,d=t.def;
    if(!b||t.borrow||!d||d.kind!=="type"||d.target?.kind!=="path"||d.modifiers.length||
      d.bounds.length||d.predicates.length||!d.attrs.every(a=>metadataAttribute(a))||
      d.params.some(p=>p.kind!=="type"||p.default||p.attrs.length||p.bounds.length)||
      t.args.some(a=>!same(a,str)||a.borrow||!native(a)))return;
    const path=d.target.path,args=path.args.at(-1);
    if(path.qualifier||path.call||keyOf(b.owner.find(path.segments))!=="Cow"||
      args?.length!==2||args[0].kind!=="lifetime"||args[0].name!=="static")return;
    const target=resolve(t);
    if(cowTarget(target)?.name==="str")return target;
  }
  syntax(t:Term,from:RecordScope){
    const target=cowTarget(t);
    if(!target)return;
    const ns=["std","borrow","Cow"];
    ensure(keyOf(from.find(ns))==="Cow","unverified Cow argument");
    return parseBodyType(["std","::","borrow","::","Cow","<",...target.name==="str"?["str"]:["[","u8","]"],">"]);
  }
  projection(t:Term,args:Row=[]){
    const raw=recordCowTarget(t);
    if(raw)return raw.name==="str"?"string":"Readonly<"+args[0]+">";
    const target=cowTarget(t);
    if(target)return 'import("@rc2ts/cow-values").Cow<'+(target.name==="str"?"string":"readonly number[]")+">";
  }
  spelling(t:Term){
    const raw=recordCowTarget(t);
    if(raw)return this.space.spelling(shared(raw));
    const target=cowTarget(t);
    if(target)return this.use("Cow")+"<"+this.space.spelling(shared(target))+">";
  }
  publish(){
    if(!this.names.size)return;
    const imports=Array.from(this.names,([key,id])=>key==="Borrowed"||key==="Owned"?"":key+(id===key?"":" as "+id)).filter(Boolean);
    if(!imports.length)return;
    return 'import { '+imports.join(", ")+' } from "@rc2ts/cow-values";';
  }
  private variant(p:Path){
    const ns=p.segments.slice(0,-1),name=p.segments.at(-1),scope=this.space.ctx.scope;
    if((name==="Borrowed"||name==="Owned")&&ns.length&&keyOf(scope.find(ns))==="Cow")return name;
    if(name!=="Borrowed"&&name!=="Owned"&&name!==this.names.get("Borrowed")&&name!==this.names.get("Owned"))return;
    const k=keyOf(scope.find(p.segments));
    if(k==="Borrowed"||k==="Owned")return k;
  }
  pattern(p:Path,t:Term){
    const target=cowTarget(t);
    if(!target||p.qualifier||p.args.some(a=>a.length))return;
    const variant=this.variant(p);
    if(variant)return {kind:"variant" as const,tag:JSON.stringify(variant),fields:1};
  }
  field(t:Term,k:string|number,p?:Path){
    const target=cowTarget(t);
    if(!target||!p)return;
    const variant=this.variant(p);
    ensure(variant&&String(k)==="0","invalid Cow variant field");
    const type=variant==="Borrowed"?shared(target):owned(target);
    ensure(t.borrow!=="mut","mutable Cow pattern needs an assignable place");
    return {name:"_0",type:t.borrow?shared(type):type};
  }
  private trait(name:string){
    const scope=this.space.ctx.scope;
    ensure(scope.prelude(name)&&!scope.find([name]),"unverified "+name+" for Cow");
  }
  private construct(v:Value,want?:Term,variant?:"Borrowed"|"Owned"){
    const t=v.type;
    ensure(native(t)&&!t.pointee&&t.borrow!=="mut"&&!v.write&&!v.lease,"unsupported Cow source");
    const tag=variant??(t.borrow?"Borrowed":"Owned");
    const target=t.name==="str"||t.name==="String"?str:byteList(t)?bytes:undefined;
    ensure(target&&(!want||!want.borrow&&same(want,term(cow,target))),"incompatible Cow target");
    if(tag==="Borrowed"){
      ensure(t.borrow==="shared","Cow::Borrowed requires a borrow");
      if(variant&&!want)ensure(t.name==="str"||t.name==="slice","missing Cow target for deref coercion");
    }else ensure(!t.borrow&&same(t,owned(target)),"invalid Cow::Owned argument");
    const ctor=this.use(target.name==="str"?"Cow":"ByteCow")+"."+tag;
    return value(term(cow,target),ctor+"("+v.ts+")");
  }
  call(p:Path,vars:Variables,args:Expr[],out:Row,want:Term|undefined,expr:Evaluate){
    if(p.qualifier||p.args.at(-1)?.length||p.args.slice(0,-2).some(a=>a.length))return;
    const ns=p.segments.slice(0,-1);
    if(vars.has(ns.join("::")))return;
    const variant=this.variant(p),from=p.segments.at(-1)==="from"&&ns.length&&keyOf(this.space.ctx.scope.find(ns))==="Cow";
    if(!variant&&!from)return;
    if(from)this.trait("From");
    ensure(args.length===1,"expected one Cow argument");
    const params=p.args.at(-2);
    if(params?.length){
      ensure(keyOf(this.space.ctx.scope.find(ns))==="Cow","invalid Cow type arguments");
      const path=ns.flatMap((name,i)=>i?["::",name]:[name]);
      const args=params.flatMap((row,i)=>i?[",",...row]:row);
      const actual=this.space.annotation([...path,"<",...args,">"],vars);
      ensure(cowTarget(actual)&&(!want||same(want,actual)),"unmatched explicit Cow type");
      want=actual;
    }
    const hint=want&&cowTarget(want);
    return this.construct(expr(args[0],out,hint&&variant==="Owned"?owned(hint):undefined),want,variant);
  }
  coerce(v:Value,want?:Term){
    const t=v.type;
    const target=cowTarget(t);
    if(t.borrow&&want?.borrow==="shared"&&target&&same(target,want))return cowView(v)!;
    if(native(t)&&t.name==="std.borrow.CowStr")return value(cowText,this.use("Cow")+".Borrowed("+v.ts+")");
    return v;
  }
  method(input:Value,name:string,args:Expr[],types:Row[],want?:Term){
    const t=input.type,target=cowTarget(t);
    if(types.length)return;
    if(name==="into"&&want&&cowTarget(want)&&!target){
      this.trait("Into");
      ensure(!args.length,"unexpected Into arguments");
      return this.construct(input,want);
    }
    if(name==="as_deref"&&native(t)&&t.name==="Option"&&!t.args[0].borrow){
      const inner=cowTarget(t.args[0]);
      if(inner){
        ensure(!args.length,"unexpected as_deref arguments");
        return value(term("Option",shared(inner)),"("+input.ts+"?.as_ref() ?? null)");
      }
    }
    if(recordCowTarget(t)&&name==="as_ref"&&!args.length){
      this.trait("AsRef");
      return cowView(input);
    }
    if(!target||args.length)return;
    ensure(name!=="to_mut","Cow::to_mut requires a mutable variant slot");
    if(name==="len")return value(term("usize"),input.ts+".len()");
    if(name==="is_empty")return value(term("bool"),input.ts+".is_empty()");
    if(name==="as_ref"){
      this.trait("AsRef");
      return cowView(input);
    }
    if(name==="into_owned"){
      ensure(!t.borrow&&!input.write&&!input.lease,"cannot consume borrowed Cow");
      return value(owned(target),input.ts+".into_owned()");
    }
    if(name==="clone"||name==="to_owned"){
      this.trait(name==="clone"?"Clone":"ToOwned");
      return value(term(cow,target),input.ts+".clone()");
    }
  }
}
