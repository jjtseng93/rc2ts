// Resolve standard-library declarations by definition identity. Explicit
// imports retain their original local names, including renamed imports.
import {BugCalls} from "./body-bug";
import {derivedEquality} from "./body-equality";
import {AttributeCalls} from "./body-attribute";
import {ReaderValues} from "./body-readers";
import {DebugValues} from "./body-debug-values";
import {EnumDisplay} from "./body-enum-display";
import {EnumConversions} from "./body-enum-conversions";
import {BodyBindings} from "./body-bindings";
import {bindDefaults,inlineBounds,standardBounds} from "./body-bound-default";
import {BodyTracing} from "./body-tracing";
import {BodyTraits} from "./body-traits";
import {ParameterTraits} from "./body-bound-traits";
import {traitGuard} from "./body-trait-input";
import type {InferredMethod} from "./body-inference";
import {bindCallables,callType} from "./body-callables";
import {iterationType,iteratorObject} from "./body-iterator-bounds";
import {PathValues,pathBound} from "./body-path";
import {HashValues} from "./body-hash";
import {NonZeroValues} from "./body-nonzero";
import {MarkerValues,phantom} from "./body-marker";
import {RangeValues} from "./body-ranges";
import {FlowValues} from "./body-control-flow";
import {IndexValues} from "./body-indexed";
import {Utf8Values} from "./body-utf8";
import {CowValues,cowTarget,recordCow} from "./body-cow";
import {IoValues} from "./body-io";
import {sameBinding} from "./input-shapes";
import {ensure} from "./body-inputs";
import {written,formatter} from "./body-write";
import {same,term,ident,parameterId,plain,value,type Value,type Variables,type Term,type FieldAccess} from "./body-values";
import type {Import,Item,FnItem} from "./body-declarations";
import type {BodyType} from "./body-type";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";

const atomic="std::sync::atomic::";
const natives=new Map([["AtomicUsize",atomic+"AtomicUsize"],["Ordering",atomic+"Ordering"]]);
export const word:Term={...term("u64"),word:true};
export class StandardBindings extends BodyBindings{
  readonly tracing=new BodyTracing(this);
  readonly traits=new BodyTraits(this);
  readonly parametersOf=new ParameterTraits(this);
  override parameterMethod(t:Term,name:string){return this.parametersOf.method(t,name);}
  protected override traitInput(receiver:Term,method:InferredMethod){return traitGuard(this,receiver,method);}
  readonly native=new Map<string,string>();
  readonly paths:PathValues;
  readonly io:IoValues;
  readonly readers:ReaderValues;
  readonly cow=new CowValues(this);
  readonly utf8=new Utf8Values(this);
  readonly indices=new IndexValues(this);
  readonly hashes:HashValues;
  readonly nonzero=new NonZeroValues(this);
  readonly markers=new MarkerValues(this);
  readonly ranges=new RangeValues(this);
  readonly flows=new FlowValues(this);
  readonly derives=new Map<string,Set<string>>();
  readonly constantsOf=new Map<string,Map<string,Term>>();
  readonly bugs=new BugCalls(this);
  readonly attributes=new AttributeCalls(this);
  readonly debugValues=new DebugValues(this);
  readonly enumDisplay=new EnumDisplay(this);
  readonly enumConversions=new EnumConversions(this);
  readonly debugging=new Set<string>();
  readonly displaying=new Set<string>();
  readonly fmtImports=new Map<string,string>();
  private readonly standardSums=new Set<string>();
  readonly formatFns=new Map<FnItem,string>();
  readonly formatScopes=new WeakMap<Variables,string>();
  readonly defaultInputs=new WeakMap<Variables,ReadonlySet<string>>();
  constructor(ctx:RecordIndex,items:Item[],readonly cfg:ReadonlySet<string>=new Set()){
    super(ctx,items);
    this.paths=new PathValues(this,cfg);
    this.io=new IoValues(this,cfg);
    this.readers=new ReaderValues(this,cfg);
    this.hashes=new HashValues(this,cfg);
    this.infer.runtime={
      associated:(on,name,trait)=>this.parametersOf.associated(on,name,trait),
      external:(b,args)=>this.paths.external(b,args)??this.io.external(b,args)??this.cow.external(b,args)??this.utf8.external(b,args)??this.indices.external(b,args)??this.hashes.external(b,args)??this.nonzero.external(b,args)??this.markers.external(b,args)??this.ranges.external(b,args)??this.flows.external(b,args),
      projection:(t,args)=>this.paths.projection(t)??this.io.projection(t)??this.cow.projection(t,args)??this.utf8.projection(t)??this.indices.projection(t,args)??this.hashes.projection(t,args)??this.nonzero.projection(t,args)??this.markers.projection(t,args)??this.ranges.projection(t,args)??this.flows.projection(t,args),
      syntax:(t,from)=>this.paths.syntax(t,from)??this.io.syntax(t,from)??this.cow.syntax(t,from)??this.utf8.syntax(t,from),
      bound:(t,vars,scope,resolve)=>this.paths.bound(t,vars,scope,resolve),
    };
  }
  get wide(){return this.native.has("AtomicUsize");}
  useNative(key:string){
    const local=this.native.get(key);
    if(local)return local;
    ensure(!this.used.has(key)||key==="Debug"&&this.fmtImports.get(key)===key,"shadowed runtime "+key);
    this.used.add(key);
    this.native.set(key,key);
    return key;
  }
  protected override parameters(fn:FnItem,outer?:Variables){
    const vars=standardBounds(fn,this.indices.parameters(fn,super.parameters(fn,outer)),this.ctx.scope);
    return this.parametersOf.parameters(fn,vars);
  }
  protected override inputType(t:BodyType,vars:Variables){
    if(t.kind==="impl"){
      const arg=this.paths.bound(t,vars,this.ctx.scope,ty=>this.resolve(ty,vars));
      if(arg)return arg;
    }
    return super.inputType(t,vars);
  }
  override inputConstant(path:Row){
    return this.indices.inputConstant(path)??super.inputConstant(path);
  }
  override indexOrdinal(key:Value){return this.indices.ordinal(key);}
  override comparison(item:Value){
    if(!item.type.binding?.indexType||item.type.indexed)return item;
    const ordinal=this.indices.ordinal({...item,type:plain(item.type)});
    return value({...item.type,indexed:"Idx"},ordinal);
  }
  override equality(left:Value,op:"=="|"!=",right:Value){return derivedEquality(this,left,op,right);}
  override scalarCopy(t:Term){
    if(t.indexed==="Idx"||phantom(t))return t.borrow!=="mut";
    if(t.def?.kind==="enum"&&!t.binding&&t.borrow!=="mut"&&t.def.cases.every(c=>c.form==="unit"))
      return !!this.derives.get(t.name)?.has("Copy");
    return super.scalarCopy(t);
  }
  override signature(item:FnItem,outer?:Variables){
    const fn=inlineBounds(item);
    const sig=super.signature(fn,outer),scope=this.ctx.scope;
    const trait=this.formatFns.get(item);
    if(trait)this.formatScopes.set(sig.vars,trait);
    for(const p of fn.params){
      if(p.kind!=="type"||p.bounds.length!==1)continue;
      const b=p.bounds[0];
      if(b.kind!=="trait"||b.negative||b.constant||b.optional||b.async||b.binders.length)continue;
      const path=b.path;
      if(path.call||path.qualifier||path.args.some(a=>a.length)||path.segments.join("::")!=="Copy")continue;
      ensure(scope.prelude("Copy")&&!scope.find(path.segments),"shadowed Copy bound");
      (sig.constraints??=new Map()).set(parameterId(p),"boolean | number | bigint | string");
    }
    const copied=[...sig.constraints?.keys()??[]];
    if(copied.length)sig.verify=concrete=>{
      for(const name of copied){
        const t=concrete.get(name);
        ensure(t&&this.scalarCopy(t),"unverified Copy argument "+name);
      }
    };
    this.indices.constrain(sig);
    bindCallables(sig,this);
    bindDefaults(sig,this);
    this.debugValues.constrain(sig);
    this.parametersOf.constrain(sig);
    if(sig.defaults?.size)this.defaultInputs.set(sig.vars,sig.defaults);
    sig.fn=item;
    return sig;
  }
  override register(d:Import){
    const scope=this.ctx.scope;
    super.register({...d,uses:d.uses.filter(u=>{
      if(u.vis||u.glob||u.extern)return true;
      if(this.bugs.register(u)||this.indices.register(u)||this.hashes.register(u)||this.nonzero.register(u)||this.readers.register(u))return false;
      if(this.markers.register(u)||this.attributes.register(u))return false;
      if(this.ranges.register(u)||this.flows.register(u))return false;
      if(u.local==="_"&&this.runtime(u.path)!=="std::fmt::Write")return true;
      if(this.paths.register(u)||this.io.register(u)||this.cow.register(u)||this.utf8.register(u)||this.tracing.register(u))return false;
      const key=u.path.at(-1)!;
      if((key==="Result"||key==="Option")&&key===u.local&&
        this.runtime(u.path)==="std::"+key.toLowerCase()+"::"+key){
        const b=scope.find(u.path);
        const clashes=this.items.some(d=>d.kind==="use"?d.uses.some(x=>x!==u&&x.local===key):
          "name" in d&&d.name===key);
        ensure(b&&sameBinding(scope.find([key]),b)&&!clashes&&!this.standardSums.has(key),
          "conflicting standard import "+key);
        // It is the same type imported by the library helper. Reserve it
        // even when the first actual use of this annotation is later.
        this.standardSums.add(key);
        this.used.delete(key);
        this.helper(key,false);
        return false;
      }
      if(["fmt","Debug","Display","Formatter","Result","Write"].includes(key)&&
          this.runtime(u.path)===(key==="fmt"?"std::fmt":"std::fmt::"+key)){
        const b=scope.find(u.path);
        ensure(b&&(u.local==="_"?b.kind==="trait"&&!this.used.has("_"):sameBinding(scope.find([u.local]),b))&&
          !this.fmtImports.has(key)&&!this.local.has(u.local),
          "invalid formatter import "+key);
        this.fmtImports.set(key,ident(u.local));
        return false;
      }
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
  override collect(target:Term,item:Term,input:Value){
    return this.hashes.collect(target,item,input);
  }
  override named(path:Row,args:Term[],vars:Variables,scope=this.ctx.scope):Term{
    if(this.wide&&path.join("::")==="usize"&&!args.length&&!vars.has("usize")&&scope.primitive("usize"))return word;
    const id=path.join("::");
    if(path.length===2&&!args.length&&!vars.has(id)){
      const binder=vars.get(ident(path[0]));
      const slot=binder?.traitKey&&this.parametersOf.associated(binder,path[1]);
      if(slot)return slot;
    }
    if(!vars.has(id)&&!(scope===this.ctx.scope&&this.local.has(id))){
      const b=scope.find(path),t=b&&this.infer.runtime?.external(b,args);
      if(t)return t;
      if(b&&scope===this.ctx.scope&&this.standardSums.has(id))return this.infer.external(b,args,scope);
    }
    const def=scope===this.ctx.scope&&!vars.has(id)&&this.local.get(id);
    if(def&&(def.kind==="struct"||def.kind==="enum"))args=this.parametersOf.complete(def,args);
    return this.parametersOf.application(super.named(path,args,vars,scope));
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
      return formatter;
    }
    if(external==="std::fmt::Result"){
      ensure(!args.length,"invalid fmt result");
      return written;
    }
    if(external==="std::fmt::Error"&&!args.length)return written.args[1];
    return super.external(...input);
  }
  override resolve(t:BodyType|undefined,vars:Variables,scope=this.ctx.scope):Term{
    if(t?.kind==="path"&&t.path.qualifier&&!t.path.call&&t.path.segments.length===1&&!t.path.args[0].length){
      const q=t.path.qualifier,on=this.resolve(q.type,vars,scope);
      if(on.parameter&&on.traitKey&&!on.borrow){
        const path=q.trait,trait=path&&scope.find(path.segments);
        ensure(!path||trait?.kind==="trait"&&!path.qualifier&&!path.call&&path.args.slice(0,-1).every(a=>!a.length),
          "unknown associated type qualifier");
        const slot=this.parametersOf.associated(on,t.path.segments[0],trait&&path&&{
          trait,args:path.args.at(-1)!.map(a=>this.argument(a,vars,scope)),
          path:scope===this.ctx.scope?path.segments:undefined});
        if(slot)return slot;
      }
    }
    if(t?.kind==="reference"&&t.target.kind==="dyn"){
      const iter=this.debugValues.dynamic(t,scope)??iteratorObject(t,vars,scope,ty=>this.resolve(ty,vars,scope));
      if(iter){
        ensure(!t.lifetime||t.lifetime==="static"||t.lifetime==="_"||vars.get("$"+t.lifetime)?.region,
          "unknown trait object lifetime");
        return iter;
      }
    }
    if(t?.kind==="impl"||t?.kind==="dyn"){
      if(t.kind==="dyn"){
        const path=this.paths.bound(t,vars,scope,ty=>this.resolve(ty,vars,scope));
        if(path)return path;
      }
      const callback=callType(t.bounds,vars,scope,(ty,env)=>this.resolve(ty,env,scope));
      if(callback)return callback;
      if(t.kind==="impl"){
        const iter=iterationType(t.bounds,vars,scope,ty=>this.resolve(ty,vars,scope));
        if(iter)return iter;
      }
    }
    return super.resolve(t,vars,scope);
  }
  protected override fieldType(t:Term,stringField=false){
    const type=(stringField?undefined:this.records.alias(t))??this.cow.alias(t,v=>this.infer.representation(v))??super.fieldType(t);
    if(!stringField)return type;
    const text=cowTarget(type);
    ensure(text?.name==="str"&&!type.borrow,"inconsistent Cow<str> field");
    return recordCow(text);
  }
  override field(...input:Parameters<BodyBindings["field"]>):FieldAccess{
    return this.io.field(input[0],input[1])??this.ranges.field(input[0],input[1])??super.field(...input);
  }
  override spelling(t:Term):string{
    const marker=this.markers.spelling(t)??this.ranges.spelling(t)??this.flows.spelling(t);
    if(marker)return marker;
    const debug=this.debugValues.spelling(t);
    if(debug)return debug;
    if(t.name==="slice"&&t.borrow==="shared"&&pathBound(t.args[0]))
      return "readonly "+this.spelling(t.args[0])+"[]";
    if(t.word)return this.useNative("usize");
    if(same(t,written.args[1])&&this.fmtImports.has("fmt"))return this.fmtImports.get("fmt")+".Error";
    if(same(t,written)||same(t,formatter)){
      const key=same(t,written)?"Result":"Formatter";
      return this.fmtImports.get(key)??(this.fmtImports.get("fmt")??this.useNative("std")+".fmt")+"."+key;
    }
    if(!t.def&&!t.binding&&!t.parameter){
      if(natives.has(t.name))return this.useNative(t.name);
      if(t.name.startsWith("std.fmt."))return this.useNative("std")+t.name.slice(3);
    }
    return this.paths.spelling(t)??this.io.spelling(t)??this.cow.spelling(t)??this.utf8.spelling(t)??this.indices.spelling(t)??this.hashes.spelling(t)??this.nonzero.spelling(t)??super.spelling(this.indices.nominal(t));
  }
  override publish(){
    const lines=[...this.tracing.publish(),...this.traits.macros.publish(),...super.publish(),...this.enumDisplay.publish(),...this.enumConversions.publish()];
    lines.unshift(...this.indices.publish());
    const nz=this.nonzero.publish();
    if(nz)lines.unshift(nz);
    const marker=this.markers.publish();
    if(marker)lines.unshift(marker);
    const range=this.ranges.publish();
    if(range)lines.unshift(range);
    const flow=this.flows.publish();
    if(flow)lines.unshift(flow);
    const hash=this.hashes.publish();
    if(hash)lines.unshift(hash);
    const paths=this.paths.publish();
    if(paths)lines.unshift(paths);
    const utf8=this.utf8.publish();
    if(utf8)lines.unshift(utf8);
    const cow=this.cow.publish();
    if(cow)lines.unshift(cow);
    const attributes=this.attributes.publish();
    if(attributes){lines.unshift(attributes);lines.push(...this.attributes.discriminants());}
    const bugs=this.bugs.publish();
    if(bugs)lines.unshift(bugs);
    const debug=this.debugValues.publish();
    if(debug)lines.unshift(debug);
    const files=this.readers.publish();
    if(files)lines.unshift(files);
    const io=this.io.publish();
    if(io)lines.unshift(io);
    if(this.native.size||this.fmtImports.size){
      const imports=Array.from(this.native,([k,v])=>(k==="std"?"type ":"")+k+(v===k?"":" as "+v));
      for(const [k,v] of this.fmtImports)if(this.native.get(k)!==v){
        if(k==="Debug"&&this.debugValues.imported&&!this.formatFns.size&&!this.debugging.size)continue;
        imports.push("type "+k+(k===v?"":" as "+v));
      }
      if(imports.length)lines.unshift('import { '+imports.join(", ")+' } from "@rc2ts/atomic-words";');
    }
    return lines;
  }
}
