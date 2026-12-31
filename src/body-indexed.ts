// Keep the key slot in the Rust term even when two instantiations use
// ordinary JS numbers. Only verified Idx implementations erase to ordinals.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {rustTokens} from "./rust";
import {selfType} from "./associated-functions";
import {indexBrand} from "./index-type";
import {indexKind,verifiedIndex,verifiedIndexIterator} from "./body-index-source";
import {cursor} from "./body-iter";
import {borrowed,compatible,id,ident,parameterId,same,term,value,
  type Signature,type Term,type Value,type Variables} from "./body-values";
import type {BodyBindings} from "./body-bindings";
import type {FnItem} from "./body-declarations";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Use} from "./use";
import type {Expr,Path} from "./body-syntax";
import type {Row} from "./item-syntax";

const usize=term("usize"),u32=term("u32");
const primitive=(t:Term)=>same(t,usize)||same(t,u32);
const validKey=(t:Term)=>!t.borrow&&(primitive(t)||t.indexed==="Idx");
const table=(t:Term)=>t.indexed==="IndexVec"||t.indexed==="IndexSlice";
const types=(name:string,args:Row,borrow?:Term["borrow"])=>{
  const ty=name+"<"+args.join(", ")+">";
  return borrow==="shared"?"Readonly<"+ty+">":ty;
};
type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
function namedKey(b:RecordBinding){
  if(!b.indexType||!b.indexMax||b.kind!=="struct")return false;
  const expansion=b.owner.expansion?.(b.name);
  if(!expansion)return false;
  const code=" "+expansion.join(" ")+" ";
  const has=(s:string)=>code.includes(" "+rustTokens(s).join(" ")+" ");
  return has("#[derive(Clone,Copy)]")&&has(`impl ::std::cmp::Eq for ${b.name}{}`)&&
    has(`impl rustc_index::Idx for ${b.name}{
    fn new(value:usize)->Self{Self::from_usize(value)}
    fn index(self)->usize{self.as_usize()}}`)&&
    has(`impl ::std::cmp::PartialEq for ${b.name}{
      fn eq(&self,other:&Self)->bool{self.as_u32().eq(&other.as_u32())}}`);
}

// A generated key may have ordinary Rust methods in addition to the
// newtype expansion. Such inputs retain their nominal method surface.
const custom=new WeakMap<RecordScope,Map<string,boolean>>();
function hasMethods(b:RecordBinding){
  let cache=custom.get(b.owner);
  if(!cache)custom.set(b.owner,cache=new Map());
  const key=b.name;
  const known=cache.get(key);
  if(known!==undefined)return known;
  const scopes=new Set([b.owner,...b.owner.implScopes?.(b)??b.owner.implementations(b.name)]);
  for(const owner of scopes)if(owner.local){
    for(const d of owner.source().implementations){
      const end=d.row.indexOf("{",d.start),head=d.row.slice(d.start,end);
      if(end<0||head.includes("for")||!d.row.includes("fn"))continue;
      const path=selfType(head);
      if(!path||!sameBinding(owner.find(path),b))continue;
      cache.set(key,true);
      return true;
    }
  }
  cache.set(key,false);
  return false;
}

export class IndexValues{
  private readonly names=new Map<string,string>();
  private readonly keys=new Map<string,{binding:RecordBinding;local:string;value:boolean}>();
  private readonly constants=new Map<string,{binding:RecordBinding;key:RecordBinding;used:boolean}>();
  private trait=false;
  private readonly projected=new Set<string>();
  private readonly storage=new Set<string>();
  private readonly projectedKeys=new Set<string>();
  constructor(readonly space:BodyBindings){}
  private numeric(b:RecordBinding){
    return namedKey(b)&&!hasMethods(b);
  }
  private projectedKey(t:Term){
    return !!t.binding&&this.projectedKeys.has(id(t.binding));
  }
  ordinal(v:Value){
    if(validKey(v.type)||!v.type.borrow&&this.projectedKey(v.type))return v.ts;
    const {binding:b}=v.type;
    ensure(b&&namedKey(b)&&!v.type.borrow,"unsupported projected index");
    const sig=this.space.inputMethod(v.type,"index",false);
    ensure(sig?.fn.receiver?.kind==="owned"&&!sig.args.length&&!sig.fn.params.length&&
      !sig.path&&!sig.result.borrow&&same(sig.result,usize),"unverified index accessor");
    sig.verify?.(new Map(),[]);
    return v.ts+".index()";
  }
  private local(key:string){
    this.storage.add(key);
    const known=this.names.get(key);
    if(known)return known;
    ensure(!this.space.used.has(key),"shadowed index runtime "+key);
    this.space.used.add(key);
    this.names.set(key,key);
    return key;
  }
  private key(b:RecordBinding,needed=false,alias?:string){
    const k=id(b),prior=this.keys.get(k);
    if(prior){
      ensure(!alias||prior.local===alias,"multiple imports of index key "+k);
      if(needed)prior.value=true;
      return prior.local;
    }
    const local=alias??ident(b.name);
    ensure(alias||!this.space.used.has(local),"shadowed index name "+local);
    this.space.used.add(local);
    this.keys.set(k,{binding:b,local,value:needed});
    return local;
  }
  register(u:Use){
    if(u.vis||u.glob||u.extern)return false;
    const s=this.space.ctx.scope,b=s.find(u.path);
    if(!b)return false;
    const kind=indexKind(b);
    if(!kind&&!b.indexConstantType&&!this.numeric(b))return false;
    ensure((kind==="Idx"&&u.local==="_"||sameBinding(s.find([u.local]),b))&&!this.space.local.has(u.local),
      "invalid index import "+u.local);
    if(b.indexConstantType)this.addConstant(ident(u.local),b);
    else if(!kind)this.key(b,false,ident(u.local));
    else{
      verifiedIndex(b);
      if(kind==="Idx")this.trait=true;
      if(u.local!=="_"){
        ensure(!this.names.has(kind),"duplicate index binding "+kind);
        this.names.set(kind,ident(u.local));
      }
    }
    return true;
  }
  private addConstant(local:string,b:RecordBinding){
    const key=b.indexConstantType&&b.owner.find([b.indexConstantType]);
    ensure(key&&key.owner===b.owner&&key.owner!==this.space.ctx.scope&&namedKey(key)&&
      !this.constants.has(local),"unverified index constant "+local);
    const entry={binding:b,key,used:false};
    this.constants.set(local,entry);
    return entry;
  }
  inputConstant(path:Row){
    const b=this.space.ctx.scope.find(path);
    if(!b?.indexConstantType||b.owner===this.space.ctx.scope)return;
    const local=ident(path.at(-1)!);
    let entry=this.constants.get(local);
    if(path.length>1){
      if(entry)ensure(sameBinding(entry.binding,b),"conflicting index constant "+local);
      else{
        ensure(!this.space.used.has(local),"shadowed index constant "+local);
        this.space.used.add(local);
        entry=this.addConstant(local,b);
      }
    }
    if(!entry)return;
    entry.used=true;
    // The provider always stores the checked ordinal. A method-bearing
    // object can be compared via index(), but cannot be constructed here.
    return value({...term(entry.key.name),binding:entry.key,indexed:"Idx"},local);
  }
  external(b:RecordBinding,args:Term[]):Term|undefined{
    const kind=indexKind(b);
    if(kind==="IndexVec"||kind==="IndexSlice"){
      verifiedIndex(b);
      ensure(args.length===2,"invalid index arity");
      const key=args[0];
      if(!validKey(key)){
        if(key.parameter||key.binding&&!namedKey(key.binding))return;
        ensure(key.binding&&namedKey(key.binding)&&!key.borrow,"unsupported Idx "+key.name+" for "+kind);
      }
      return {...term(b.name,...args),binding:b,indexed:kind};
    }
    if(!this.numeric(b))return;
    ensure(!args.length,"unexpected index key parameters");
    // A non-receiver associated function still needs the declaring type
    // and its parameters, even when operations use the ordinal directly.
    const d=b.owner===this.space.ctx.scope?this.space.infer.catalog.declaration(b):undefined;
    ensure(!d||d.kind==="struct"&&!d.params.length,"invalid index declaration");
    return {...term(b.name),binding:b,indexed:"Idx",def:d};
  }
  parameters(fn:FnItem,vars:Variables){
    for(const p of fn.params){
      if(p.kind!=="type"||p.bounds.length!==1)continue;
      const bound=p.bounds[0];
      if(bound.kind!=="trait"||bound.negative||bound.constant||bound.optional||bound.async||bound.binders.length)continue;
      const path=bound.path;
      if(path.qualifier||path.call||path.args.some(a=>a.length))continue;
      const b=this.space.ctx.scope.find(path.segments);
      if(b&&indexKind(b)==="Idx"){
        verifiedIndex(b);
        vars.get(parameterId(p))!.indexed="Idx";
      }
    }
    return vars;
  }
  constrain(sig:Signature){
    const keys=sig.fn.params.map(parameterId).filter(name=>sig.vars.get(name)?.indexed==="Idx");
    if(!keys.length)return;
    for(const name of keys)(sig.constraints??=new Map()).set(name,this.local("Idx"));
    const prior=sig.verify;
    sig.verify=(concrete,provided)=>{
      prior?.(concrete,provided);
      for(const k of keys){
        const actual=concrete.get(k);
        ensure(actual&&validKey(actual),"unverified Idx argument "+k);
      }
    };
  }
  nominal(t:Term){
    const kind=t.binding&&!t.indexed&&indexKind(t.binding);
    if(kind==="IndexVec"||kind==="IndexSlice"){
      this.projected.add(kind);
      return {...t,name:"$"+t.name};
    }
    return t;
  }
  spelling(t:Term):string|undefined{
    if(t.indexed==="Idx"&&t.binding)return this.key(t.binding);
    if(table(t))return types(this.local(t.indexed!),t.args.map(a=>this.space.spelling(a)),t.borrow);
  }
  projection(t:Term,args:string[]){
    if(table(t))return types('import("@rc2ts/collections").IndexVec',args,t.borrow);
    if(t.indexed==="Idx"&&t.binding)return "number & "+indexBrand(id(t.binding));
  }
  publish(){
    const lines:Row=[];
    const names=[...this.names].filter(([key])=>!this.projected.has(key)||this.storage.has(key));
    if(names.length){
      const list=Array.from(names,([key,local])=>{
        const name=key==="IndexSlice"?"IndexVec":key;
        return (["U32","Usize"].includes(name)?"":"type ")+name+(local===name?"":" as "+local);
      });
      lines.push('import { '+list.join(", ")+' } from "@rc2ts/collections";');
    }
    const groups=new Map<string,{key:RecordBinding;names:Row}>();
    for(const [local,{binding,key,used}] of this.constants){
      ensure(used,"unused index constant "+local);
      const group=groups.get(id(key))??{key,names:[]};
      const name=ident(binding.name);
      group.names.push(name+(local===name?"":" as "+local));
      groups.set(id(key),group);
    }
    for(const {binding,local,value} of this.keys.values()){
      const name=ident(binding.name),alias=name+(name===local?"":" as "+local);
      const group=groups.get(id(binding));
      if(group)group.names.unshift((value?"":"type ")+alias);
      else{
        const spec=this.space.ctx.indexImport?.(binding);
        ensure(spec,"unverified index provider "+id(binding));
        lines.push("import "+(value?"":"type ")+"{ "+alias+" } from "+JSON.stringify(spec)+";");
      }
    }
    for(const {key,names} of groups.values()){
      const spec=this.space.ctx.indexImport?.(key);
      ensure(spec,"unverified index provider "+id(key));
      lines.push("import { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
    }
    return lines;
  }
  private maximum(key:Term){
    ensure(validKey(key)&&!key.parameter,"unknown Idx maximum");
    return key.binding?this.key(key.binding,true)+".MAX_AS_U32":key.name==="usize"?"Number.MAX_SAFE_INTEGER":"0xffff_ffff";
  }
  private create(t:Term,ordinal:string){
    ensure(validKey(t)&&!t.parameter,"unknown Idx constructor "+t.name);
    if(t.binding)return value(t,this.key(t.binding,true)+".from_usize("+ordinal+")");
    return value(t,this.local(t.name==="usize"?"Usize":"U32")+".new("+ordinal+")");
  }
  constant(p:Path,vars:Variables){
    const ns=p.segments.slice(0,-1),name=p.segments.at(-1)!;
    if(!ns.length||p.qualifier||p.args.some(a=>a.length)||vars.has(ns.join("::"))||
       !["ZERO","MAX","MAX_AS_U32"].includes(name))return;
    const b=this.space.ctx.scope.find(ns);
    if(!b||!namedKey(b))return;
    if(!this.numeric(b)){
      // A provider constant is already an ordinal. It cannot be used
      // as an object with user-defined methods. Comparisons normalize
      // the other operand through its verified index() projection.
      let alias="$"+ident(b.name);
      while(this.space.used.has(alias))alias="$"+alias;
      const local=this.key(b,true,this.keys.has(id(b))?undefined:alias);
      return value(name==="MAX_AS_U32"?u32:{...term(b.name),binding:b,indexed:"Idx"},local+"."+name);
    }
    return value(name==="MAX_AS_U32"?u32:this.external(b,[])!,this.key(b,true)+"."+name);
  }
  call(p:Path,vars:Variables,args:Expr[],out:Row,want:Term|undefined,emit:Evaluate){
    const ns=p.segments.slice(0,-1),op=p.segments.at(-1)!;
    if(!ns.length||p.qualifier||p.args.at(-1)!.length||p.args.slice(0,-2).some(a=>a.length)||
      vars.has(ns.join("::"))||this.space.local.has(ns.join("::"))||
      !["from_u32","from_u16","from_usize","new","from_raw","from_raw_mut"].includes(op))return;
    const b=this.space.ctx.scope.find(ns),fish=p.args.at(-2)!;
    if(!b&&op==="new"&&this.trait&&ns.length===1&&["usize","u32"].includes(ns[0])&&
        this.space.ctx.scope.primitive(ns[0])){
      ensure(!fish.length&&args.length===1,"invalid primitive index constructor");
      return this.create(term(ns[0]),emit(args[0],out,usize).ts);
    }
    if(!b)return;
    const kind=indexKind(b);
    if(op==="new"&&kind==="Idx"){
      verifiedIndex(b);
      ensure(!fish.length&&want&&args.length===1,"unresolved Idx::new");
      return this.create(want,emit(args[0],out,usize).ts);
    }
    if(this.numeric(b)&&["from_u32","from_u16","from_usize","new"].includes(op)){
      ensure(!fish.length&&args.length===1,"invalid key constructor");
      const t=this.external(b,[])!;
      if(op==="new"){
        ensure(this.trait,"missing Idx import");
        return this.create(t,emit(args[0],out,usize).ts);
      }
      const ordinal=emit(args[0],out,term(op.slice(5)));
      ensure(!ordinal.type.borrow,"borrowed index ordinal");
      return value(t,this.key(b,true)+"."+op+"("+ordinal.ts+")");
    }
    if(kind!=="IndexVec"&&kind!=="IndexSlice")return;
    ensure(!fish.length||fish.length===2,"wrong index type arity");
    const hint=want?.indexed===kind?want:undefined;
    const params=[0,1].map(i=>{
      const tokens=fish[i];
      if(!tokens||tokens.join("")==="_")return hint?.args[i];
      const t=this.space.annotation(tokens,vars);
      if(hint)compatible(t,hint.args[i]);
      return t;
    });
    const vec=kind==="IndexVec",mut=op==="from_raw_mut";
    const [key,item]=params;
    ensure(key,"unknown index key");
    if(vec&&op==="new"){
      ensure(!args.length&&item,"ambiguous IndexVec constructor");
      const t=this.external(b,[key,item])!;
      return value(t,"[] as "+this.spelling(t));
    }
    ensure((op==="from_raw"||!vec&&mut)&&args.length===1,"invalid index constructor");
    const hintRaw=item&&(vec?term("Vec",item):borrowed(term("slice",item),mut?"mut":"shared"));
    const raw=emit(args[0],out,hintRaw);
    ensure(!raw.type.binding&&!raw.type.def&&(vec?raw.type.name==="Vec"&&!raw.type.borrow:
      raw.type.name==="slice"&&raw.type.borrow&&(!mut||raw.type.borrow==="mut")),"invalid raw index storage");
    const t=this.external(b,[key,item??raw.type.args[0]])!;
    const result=vec?t:borrowed(t,mut?"mut":"shared");
    return value(result,hint?raw.ts:"("+raw.ts+" as "+this.spelling(result)+")",mut);
  }
  method(input:Value,name:string,args:Expr[],typeArgs:Row[],out:Row,emit:Evaluate){
    if(typeArgs.length)return;
    const {type:t,ts}=input;
    if(!args.length){
      if(name==="index"&&(t.indexed==="Idx"||this.projectedKey(t)||primitive(t)&&this.trait)){
        ensure(t.binding||t.parameter||this.trait,"missing Idx trait");
        return value(usize,ts);
      }
      if((t.indexed==="Idx"||this.projectedKey(t))&&t.binding&&(name==="as_usize"||name==="as_u32"))
        return value(name==="as_u32"?u32:usize,ts);
    }
    if(!table(t))return;
    const [key,item]=t.args;
    const mutable=()=>{
      ensure(input.mutable&&t.borrow!=="shared","cannot mutate shared indexed storage");
      return input.write?.()??ts;
    };
    if(t.indexed==="IndexVec"){
      if(!args.length&&(name==="as_slice"||name==="as_mut_slice")){
        const slice=verifiedIndex(t.binding!).slice,mut=name==="as_mut_slice";
        return value(borrowed(this.external(slice,t.args)!,mut?"mut":"shared"),mut?mutable():ts,mut);
      }
      if(name==="push"&&args.length===1){
        const target=mutable(),arg=emit(args[0],out,item);
        ensure(!!arg.type.borrow===!!item.borrow,"invalid pushed reference");
        const max=this.maximum(key);
        return value(key,this.space.helper("pushIndexed")+"("+target+", "+arg.ts+", "+max+")");
      }
    }
    if(!args.length&&(name==="indices"||name==="iter_enumerated")){
      verifiedIndexIterator(t.binding!,name);
      const payload=name==="indices"?key:term("tuple",key,borrowed(item,"shared"));
      return cursor(payload,this.space.helper("Iter")+"."+name+"("+ts+", "+this.maximum(key)+")",true);
    }
    if(!args.length&&name==="next_index")return this.create(key,ts+".length");
    if(name==="get"&&args.length===1){
      const k=emit(args[0],out,key);
      ensure(!k.type.borrow&&item.name!=="Option"&&item.name!=="()","unsupported optional index");
      return value(term("Option",borrowed(item,"shared")),"("+ts+"["+this.ordinal(k)+"] ?? null)");
    }
  }
  sequence(input:Value,name:string){
    const t=input.type;
    if(!table(t)||!["len","is_empty","iter","iter_mut"].includes(name))return;
    return {...input,type:{...term("slice",t.args[1]),borrow:t.borrow}};
  }
  coerce(v:Value,want?:Term){
    const t=v.type;
    if(t.indexed==="Idx"&&t.binding&&!t.borrow&&want?.binding&&!want.indexed&&!want.borrow&&
       sameBinding(t.binding,want.binding)&&namedKey(t.binding)&&hasMethods(t.binding)&&
       t.binding.owner!==this.space.ctx.scope&&want.def?.kind==="struct"&&!t.args.length&&!want.args.length){
      compatible({...t,indexed:undefined},want);
      this.space.ordinalInput(want,this.projection(t,[])!);
      this.projectedKeys.add(id(t.binding));
      return {...v,type:want};
    }
    if(t.indexed==="IndexVec"&&t.borrow&&want?.indexed==="IndexSlice"&&want.borrow){
      const slice=verifiedIndex(t.binding!).slice;
      const target=borrowed(this.external(slice,t.args)!,t.borrow);
      compatible(target,want);
      return {...v,type:want};
    }
    return v;
  }
}
