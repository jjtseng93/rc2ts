// Imports and typed write calls for the pinned rustc-stable-hash sink.
// The byte sequence is still chosen by the caller and the source impl.
import {compactWord,stableConstructor,stableSink} from "./stable-hasher-input";
import {requireCode} from "./jit-lanes";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {borrowed,ident,integer,term,unit,value,type BodyValues,type Term,type Value,type Variables} from "./body-values";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Path} from "./body-syntax";
import type {Use} from "./use";

const verified=new WeakMap<RecordScope,string[]>();
function check(binding:RecordBinding){
  const cached=verified.get(binding.owner);
  if(cached)return cached;
  const ext=stableConstructor(binding);
  requireCode(ext,"impl<H:ExtendedHasher>Hasher for StableHasher<H>{");
  requireCode(ext,"fn default()->Self{StableHasher{state:Default::default(),}}");
  verified.set(binding.owner,ext);
  return ext;
}

function primitiveWriter(ext:string[],kind:string){
  if(kind==="usize")return;
  if(kind==="isize"){
    requireCode(ext,"fn write_isize(&mut self,i:isize){let value=i as u64;");
    compactWord(ext);
    return;
  }
  const bits=kind.slice(1);
  const input=kind[0]==="i"?"(i as u"+bits+")":"i";
  const body=bits==="8"?"self.state.write_"+kind+"(i);":
    kind==="i128"?"self.state.write(&(i as u128).to_le_bytes());":
    kind==="u128"?"self.write_u64(i as u64);self.write_u64((i>>64) as u64);":
    "self.state.short_write("+input+".to_le_bytes());";
  requireCode(ext,"fn write_"+kind+"(&mut self,i:"+kind+"){"+body+"}");
}

export class StableInput{
  private local?:string;
  private runtime=false;
  private writer?:string;
  private wrote=false;
  constructor(private space:BodyValues){}
  register(u:Use,b:RecordBinding){
    const scope=this.space.ctx.scope;
    if(stableSink(b)&&u.local!=="_"){
      ensure(!this.local&&!this.space.local.has(u.local)&&sameBinding(scope.find([u.local]),b),
        "invalid stable hasher import "+u.local);
      check(b);
      this.local=ident(u.local);
      return true;
    }
    if(b.kind!=="trait"||b.external?.replace(/^std::/,"core::")!=="core::hash::Hasher")return false;
    if(!this.space.items.some(d=>d.kind==="use"&&d.uses.some(x=>!x.extern&&!x.glob&&stableSink(scope.find(x.path)))))return false;
    ensure(!this.writer&&!this.space.local.has(u.local)&&(u.local==="_"||sameBinding(scope.find([u.local]),b)),
      "invalid Hasher trait import");
    this.writer=ident(u.local);
    return true;
  }
  private name(runtime=false){
    this.runtime||=runtime;
    if(!this.local){
      let id="StableHasher";
      while(this.space.used.has(id)||this.space.helpers.has(id))id="$"+id;
      this.local=id;
      this.space.used.add(id);
    }
    return this.local;
  }
  external(b:RecordBinding,args:Term[]){
    ensure(stableSink(b)&&!args.length,"invalid stable hasher type");
    check(b);
    return {...term(b.name),binding:b};
  }
  spelling(){return this.name();}
  projection(){
    this.name();
    return 'import("@rc2ts/hasher").StableHasher';
  }
  call(p:Path,vars:Variables,arity:number){
    const key=p.segments.at(-1)!,ns=p.segments.slice(0,-1);
    if(!ns.length||p.qualifier||!["new","default"].includes(key)||vars.has(ns[0])||this.space.local.has(ns[0]))return;
    const scope=this.space.ctx.scope,b=scope.find(ns);
    if(!stableSink(b))return;
    ensure(!arity&&!p.args.some(a=>a.length)&&(key==="new"||scope.prelude("Default")&&!scope.find(["Default"])),
      "invalid stable hasher constructor");
    return value(this.external(b,[]),this.name(true)+"."+key+"()");
  }
  method(v:Value,name:string,arity:number,argument:(t:Term)=>Value){
    const b=v.type.binding;
    ensure(stableSink(b)&&!v.type.pointee&&this.writer&&arity===1&&v.mutable&&v.type.borrow!=="shared",
      "expected mutable stable hasher and in-scope Hasher");
    const ext=check(b);
    let t:Term;
    if(name==="write")t=borrowed(term("slice",term("u8")),"shared");
    else{
      const kind=name.slice(6);
      ensure(name.startsWith("write_")&&integer(kind),"unverified stable writer "+name);
      primitiveWriter(ext,kind);
      t=term(kind);
    }
    const arg=argument(t);
    this.wrote=true;
    if(name==="write")ensure(!this.space.used.has("Uint8Array"),"shadowed byte conversion in Hasher");
    const data=name==="write"?"new Uint8Array("+arg.ts+")":arg.ts;
    return value(unit,(v.write?.()??v.ts)+"."+name+"("+data+")");
  }
  publish(){
    ensure(!this.writer||this.wrote,"unconsumed Hasher import");
    if(!this.local)return;
    const name="StableHasher"+(this.local==="StableHasher"?"":" as "+this.local);
    const type=this.writer?"import { type Hasher"+(this.writer==="Hasher"?"":" as "+this.writer)+' } from "@rc2ts/hash";\n':"";
    return type+"import { "+(this.runtime?"":"type ")+name+' } from "@rc2ts/hasher";';
  }
}
