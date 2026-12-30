// Resolve standard-library declarations by definition identity. Explicit
// imports retain their original local names, including renamed imports.
import {BodyBindings} from "./body-bindings";
import {sameBinding} from "./input-shapes";
import {ensure} from "./body-inputs";
import {term,ident,parameterId,type Variables,type Term} from "./body-values";
import type {Import,Item,FnItem} from "./body-declarations";
import type {BodyType} from "./body-type";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";

const atomic="std::sync::atomic::";
const natives=new Map([["AtomicUsize",atomic+"AtomicUsize"],["Ordering",atomic+"Ordering"]]);
export const word:Term={...term("u64"),word:true};
export class StandardBindings extends BodyBindings{
  readonly native=new Map<string,string>();
  readonly derives=new Map<string,Set<string>>();
  readonly constantsOf=new Map<string,Map<string,Term>>();
  readonly debugging=new Set<string>();
  constructor(ctx:RecordIndex,items:Item[],readonly cfg:ReadonlySet<string>=new Set()){
    super(ctx,items);
  }
  get wide(){return this.native.has("AtomicUsize");}
  useNative(key:string){
    const local=this.native.get(key);
    if(local)return local;
    ensure(!this.used.has(key),"shadowed runtime "+key);
    this.used.add(key);
    this.native.set(key,key);
    return key;
  }
  override scalarCopy(t:Term){
    if(t.def?.kind==="enum"&&!t.binding&&t.borrow!=="mut"&&t.def.cases.every(c=>c.form==="unit"))
      return !!this.derives.get(t.name)?.has("Copy");
    return super.scalarCopy(t);
  }
  override signature(fn:FnItem,outer?:Variables){
    const sig=super.signature(fn,outer),scope=this.ctx.scope;
    for(const p of fn.params){
      if(p.kind!=="type"||p.bounds.length!==1)continue;
      const b=p.bounds[0];
      if(b.kind!=="trait"||b.negative||b.constant||b.optional||b.async||b.binders.length)continue;
      const path=b.path;
      if(path.call||path.qualifier||path.args.some(a=>a.length)||path.segments.join("::")!=="Copy")continue;
      ensure(scope.prelude("Copy")&&!scope.find(path.segments),"shadowed Copy bound");
      (sig.constraints??=new Map()).set(parameterId(p),"boolean | number | bigint | string");
    }
    if(sig.constraints)sig.verify=concrete=>{
      for(const name of sig.constraints!.keys()){
        const t=concrete.get(name);
        ensure(t&&this.scalarCopy(t),"unverified Copy argument "+name);
      }
    };
    return sig;
  }
  override register(d:Import){
    const scope=this.ctx.scope;
    super.register({...d,uses:d.uses.filter(u=>{
      if(u.vis||u.glob||u.extern||u.local==="_")return true;
      const key=u.path.at(-1)!;
      if(!natives.has(key)||this.runtime(u.path)!==natives.get(key))return true;
      const b=scope.find(u.path);
      ensure(b&&sameBinding(scope.find([u.local]),b)&&!this.native.has(key)&&!this.local.has(u.local),
        "invalid library import "+key);
      if(key==="AtomicUsize")ensure(this.cfg.has("target_pointer_width=64")&&this.cfg.has("target_has_atomic=64"),
        "unsupported atomic width");
      this.native.set(key,ident(u.local));
      if(key==="AtomicUsize")this.useNative("usize");
      return false;
    })});
  }
  override named(path:Row,args:Term[],vars:Variables,scope=this.ctx.scope):Term{
    if(this.wide&&path.join("::")==="usize"&&!args.length&&!vars.has("usize")&&scope.primitive("usize"))return word;
    return super.named(path,args,vars,scope);
  }
  override external(...input:Parameters<BodyBindings["external"]>):Term{
    const [b,,args]=input;
    const external=b.external?.replace(/^core::/,"std::");
    for(const [key,id] of natives)if(id===external){
      ensure(this.native.has(key)&&!args.length,"invalid atomic type "+key);
      return term(key);
    }
    if(external==="std::fmt::Formatter"){
      ensure(!args.length||args.length===1&&args[0].region,"formatter lifetime");
      return term("std.fmt.Formatter");
    }
    if(external==="std::fmt::Result"){
      ensure(!args.length,"invalid fmt result");
      return term("std.fmt.Result");
    }
    return super.external(...input);
  }
  override resolve(t:BodyType|undefined,vars:Variables,scope=this.ctx.scope):Term{
    if(t?.kind==="impl"&&t.bounds.length===1){
      const b=t.bounds[0];
      ensure(b.kind==="trait"&&!b.optional&&!b.constant&&!b.async&&!b.negative&&!b.binders.length,"unsupported callback");
      const p=b.path,n=p.segments.join("::");
      ensure(!p.qualifier&&p.args.every(a=>!a.length)&&p.call&&n==="Fn"&&scope.prelude(n)&&!scope.find(p.segments),
        "expected std Fn bound");
      return term("fn",...p.call.params.map(a=>this.resolve(a,vars,scope)),this.resolve(p.call.result,vars,scope));
    }
    return super.resolve(t,vars,scope);
  }
  override spelling(t:Term):string{
    if(t.word)return this.useNative("usize");
    if(!t.def&&!t.binding&&!t.parameter){
      if(natives.has(t.name))return this.useNative(t.name);
      if(t.name.startsWith("std.fmt."))return this.useNative("std")+t.name.slice(3);
    }
    return super.spelling(t);
  }
  override publish(){
    const lines=super.publish();
    if(this.native.size){
      const imports=Array.from(this.native,([k,v])=>(k==="std"?"type ":"")+k+(v===k?"":" as "+v));
      lines.unshift('import { '+imports.join(", ")+' } from "@rc2ts/atomic-words";');
    }
    return lines;
  }
}
