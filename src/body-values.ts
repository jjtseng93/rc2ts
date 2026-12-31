// An expression's Rust type is independent of its TS spelling. In
// particular numeric slots, regions and two reexports of one definition
// must remain distinguishable until the call has been checked.
import {type BodyArgument,type BodyType,type BodyParam,parseBodyType} from "./body-type";
import type {Case,EnumItem,Field,FnItem,Generics,Item,StructItem,TraitItem,TypeItem} from "./body-declarations";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {identifierName,tsName} from "./rust-tokens";
import {types} from "./receiver-types";
import type {Row} from "./item-syntax";
import {ensure} from "./body-inputs";
import {BodyContainers,sameContainer,type Container} from "./body-containers";
import {inputRegions,usedRegions} from "./body-elision";

export type Definition=StructItem|EnumItem|TraitItem|TypeItem;
export type Term={
  name:string;args:Term[];def?:Definition;binding?:RecordBinding;
  container?:Container;
  indexed?:"IndexVec"|"IndexSlice"|"Idx";
  region?:boolean;parameter?:boolean;borrow?:"mut"|"shared";pointee?:Term;length?:number;
  // Exact machine word, distinct from both ordinary usize and explicit u64.
  word?:true;
  doubleEnded?:boolean;exactSize?:boolean;peek?:boolean;
  opaqueIterator?:true;iteration?:Term;
  defaultBound?:true;staticBound?:true;
  traitKey?:object;
  projection?:{owner:string;field:string;source?:Term;input?:object};
  evidence?:{input:object;slots:ReadonlyMap<string,Term>};
  qualifiedName?:string;
  callKind?:"Fn"|"FnMut"|"FnOnce";callable?:Term;callbackRegions?:string[];
};
export type Value={type:Term;ts:string;assign?:(rhs:string)=>string;mutable?:boolean;write?:()=>string;stringPlace?:string;handle?:"fresh"|"scoped"|"loan";
  // A fresh, owned sequence. Any bound cursor or applied adapter loses
  // this shortcut so its current position and side effects are preserved.
  intoItems?:string;
  // The closure has a single argument and returns its representation
  // unchanged, with no setup, captures or executable conversions.
  identity?:true;
  lease?:{name:string;init?:string;root:boolean}};
export type FieldAccess={type:Term;name?:string;path?:string;write?:()=>string};
export type Variables=Map<string,Term>;
export const term=(name:string,...args:Term[]):Term=>({name,args});
export const unit=term("()"),never=term("!"),bool=term("bool"),str=term("str");
export const value=(type:Term,ts:string,mutable?:boolean):Value=>({type,ts,mutable});
export const integer=(name:string)=>/^[ui](8|16|32|64|128|size)$/.test(name);
export const big=(name:string)=>/^[ui](64|128)$/.test(name);
export const numeric=(name:string)=>integer(name)||name==="f32"||name==="f64";
export function primitive(name:string){return numeric(name)||["str","bool","char"].includes(name);}
export const plain=(t:Term):Term=>t.pointee??(t.borrow?{...t,borrow:undefined}:t);
export const borrowed=(t:Term,borrow:"mut"|"shared"):Term=>t.borrow?{...t,borrow,pointee:t}:{...t,borrow};
export function same(a:Term,b:Term):boolean{
  if(a===b)return true;
  if((a.callbackRegions?.length??0)!==(b.callbackRegions?.length??0))return false;
  if(a.word!==b.word||a.indexed!==b.indexed||!sameContainer(a,b))return false;
  if(!!a.doubleEnded!==!!b.doubleEnded||!!a.exactSize!==!!b.exactSize||!!a.peek!==!!b.peek)return false;
  if(a.binding||b.binding){
    if(a.binding?.owner!==b.binding?.owner||a.binding?.name!==b.binding?.name)return false;
  }else if(a.name!==b.name||a.parameter!==b.parameter||a.length!==b.length)return false;
  return a.args.length===b.args.length&&a.args.every((p,i)=>same(p,b.args[i]));
}
export function show(t:Term):string{
  return (t.borrow==="mut"?"&mut ":t.borrow?"&":"")+(t.word?"usize":t.name)+types(t.args.map(show));
}
export function compatible(found:Term,expected:Term){
  if(found.name==="!")return;
  ensure(same(found,expected)&&!(expected.borrow==="mut"&&found.borrow==="shared"),
    "E0308 expected "+show(expected)+", found "+show(found));
}
export function unify(params:Variables,pattern:Term,v:Term,bind?:ReadonlySet<string>):void{
  if(v.name==="!")return;
  if(pattern.parameter){
    if(bind&&!bind.has(pattern.name))return compatible(v,pattern);
    const known=params.get(pattern.name);
    if(known)compatible(v,known);
    else params.set(pattern.name,pattern.borrow?plain(v):v);
    return;
  }
  ensure(same({...pattern,args:[]},{...v,args:[]})&&pattern.args.length===v.args.length,"E0308 argument "+show(v)+" for "+show(pattern));
  pattern.args.forEach((p,i)=>unify(params,p,v.args[i],bind));
}
export function substitute(t:Term,params:Variables):Term{
  if(t.callbackRegions?.some(k=>params.has(k))){
    params=new Map(params);
    for(const key of t.callbackRegions)params.delete(key);
  }
  if(t.projection){
    const {owner,field}=t.projection,on=params.get(owner);
    if(on){
      if(on.evidence&&on.evidence.input===t.projection.input){
        const slot=on.evidence.slots.get(field);
        ensure(slot&&!on.borrow,"missing concrete association "+field);
        return t.borrow?borrowed(slot,t.borrow):slot;
      }
      ensure(on.parameter&&on.traitKey&&!on.borrow,"unverified associated type receiver "+owner);
      return {...t,name:on.name+"["+JSON.stringify(field)+"]",projection:{owner:on.name,field,source:on}};
    }
  }
  if(t.parameter&&params.has(t.name)){
    const v=params.get(t.name)!;
    return t.borrow?{...v,borrow:t.borrow}:v;
  }
  return t.args.length?{...t,args:t.args.map(a=>substitute(a,params))}:t;
}
export function ident(word:string){
  const s=tsName(identifierName(word));
  ensure(!["__proto__","arguments","eval"].includes(s),"reserved name "+word);
  return s;
}
export const parameterId=(p:BodyParam)=>p.kind==="lifetime"?"$"+p.name:ident(p.name);
export function variables(g:Generics,outer?:Variables){
  const vars=new Map(outer);
  for(const p of g.params){
    const key=parameterId(p);
    ensure(!vars.has(key)&&!p.attrs.length,"duplicate or attributed generic parameter "+key);
    vars.set(key,{...term(key),parameter:true,region:p.kind==="lifetime"});
  }
  return vars;
}
export function functionPointer(fn:Extract<BodyType,{kind:"fn"}>,outer:Variables,
    resolve:(t:BodyType|undefined,vars:Variables)=>Term){
  const params=fn.binders;
  ensure(!fn.unsafe&&!fn.abi&&!fn.variadic&&params.every(p=>p.kind==="lifetime"&&!p.bounds.length),
    "unsupported function pointer");
  const vars=params.length?variables({params,predicates:[]},outer):outer;
  const inputs=fn.params.map(p=>resolve(p.type,vars));
  const type=term("fn",...inputs,resolve(fn.result,vars));
  if(params.length){
    const used=usedRegions(params,inputs);
    ensure(used.length===params.length,"unbound function pointer lifetime");
    type.callbackRegions=used;
  }
  return type;
}
export function argumentsOf(t:Term){
  const vars:Variables=new Map();
  t.def?.params.forEach((p,i)=>vars.set(parameterId(p),t.args[i]));
  vars.set("Self",t);
  return vars;
}

export type Signature={fn:FnItem;args:Term[];result:Term;vars:Variables;path?:string;constraints?:Map<string,string>;
  defaults?:ReadonlySet<string>;
  inputRegions?:string[];
  traitGuard?:string;
  conversions?:ReadonlyMap<number,RecordBinding>;
  forwardInputs?:boolean;
  verifiedWhere?:boolean;
  verify?:(concrete:Variables,provided:Term[])=>void};
export type MethodSet={on:Term;vars:Variables;items:Map<string,Signature>};
export function id(binding:RecordBinding){
  return binding.owner.id+"::"+binding.name;
}
export function decimal(text:string){
  const n=Number(text.replaceAll("_",""));
  ensure(Number.isSafeInteger(n)&&n>=0,"expected an unsigned length");
  return n;
}
export abstract class BodyValues{
  readonly local=new Map<string,Definition>();
  readonly functions=new Map<string,Signature>();
  readonly methods=new Map<string,MethodSet>();
  readonly constants=new Map<string,Term>();
  readonly copiedConstants=new Set<string>();
  readonly helpers=new Set<string>();
  readonly helperValues=new Set<string>();
  readonly used=new Set<string>();
  readonly containers:BodyContainers;
  constructor(readonly ctx:RecordIndex,readonly items:Item[]){
    this.containers=new BodyContainers(ctx.scope,this.used);
    for(const d of items){
      if(d.kind==="struct"||d.kind==="enum"||d.kind==="type"||d.kind==="trait"){
        ensure(!this.local.has(d.name),"duplicate definition "+d.name);
        this.local.set(d.name,d);
      }
      if("name" in d)this.used.add(ident(d.name));
      if(d.kind==="use")for(const u of d.uses)if(u.local&&u.local!=="_")this.used.add(ident(u.local));
    }
  }
  collect?(target:Term,item:Term,input:Value):Value|undefined;
  // A Copy type whose TS representation can be assigned directly.
  // Copy records still need field-by-field construction.
  scalarCopy(t:Term){
    return !t.def&&!t.binding&&!t.parameter&&t.borrow!=="mut"&&primitive(t.name)&&(t.name!=="str"||!!t.borrow);
  }
  helper(name:string,runtime=true){
    ensure(!this.used.has(name),"shadowed library function "+name);
    this.helpers.add(name);
    if(runtime)this.helperValues.add(name);
    return name;
  }
  runtime(path:Row,scope=this.ctx.scope){
    const b=scope.find(path);
    return b?.external?.replace(/^(core|alloc)::/,"std::");
  }
  named(path:Row,args:Term[],vars:Variables,scope=this.ctx.scope):Term{
    const name=path.join("::");
    const local=vars.get(name);
    if(local){
      ensure(!args.length,"generic argument to type parameter "+name);
      return local;
    }
    if(scope===this.ctx.scope){
      const def=this.local.get(name);
      if(def){
        ensure(def.params.length===args.length,"incorrect arity for "+name);
        return {name,args,def};
      }
    }
    if(primitive(name)&&!args.length&&scope.primitive(name))return term(name);
    const arity=new Map([["Option",1],["Result",2],["Vec",1],["Box",1],["String",0]]);
    if(arity.has(name)&&scope.prelude(name)){
      ensure(arity.get(name)===args.length,"incorrect arity for "+name);
      return term(name,...args);
    }
    const binding=scope.find(path);
    ensure(binding&&["struct","type","enum","trait"].includes(binding.kind),"unresolved type "+name);
    return this.external(binding,path,args,scope);
  }
  abstract external(binding:RecordBinding,path:Row,args:Term[],scope:RecordScope):Term;
  indexOrdinal(key:Value){return key.ts;}
  comparison(item:Value){return item;}
  equality?(left:Value,op:"=="|"!=",right:Value):Value|undefined;
  convertArgument?(v:Value,target:Term,trait:RecordBinding):Value;
  parameterMethod?(t:Term,name:string):Signature|undefined;
  sequenceAlias?(t:Term):Term|undefined;
  sequenceConstructor?(t:Term,path:Row):string|undefined;
  abstract inputMethod(t:Term,key:string,mutable:boolean):Signature|undefined;
  inputConstant?(path:Row):Value|undefined;
  abstract inputFunction(path:Row):{signature:Signature;local:string}|undefined;
  numericCases?(t:Term):import("./body-enum-input").NumericCases|undefined;
  recordCases?(t:Term):import("./body-record-enums").RecordEnum|undefined;
  orderedInput?(t:Term):boolean;
  abstract inputVariant(t:Term,path:Row):Case|undefined;
  abstract inputConstructor(t:Term,path:Row,variant?:Case):string|undefined;
  abstract inputStatic(t:Term,path:Row,key:string):{signature:Signature;local:string}|undefined;
  argument(arg:BodyArgument,vars:Variables,scope=this.ctx.scope):Term{
    if(arg.kind==="type")return this.resolve(arg.type,vars,scope);
    if(arg.kind==="lifetime"){
      const key="$"+arg.name;
      if(key==="$static"||key==="$_")return {...term(key),region:true};
      const local=vars.get(key);
      ensure(local?.region,"undeclared lifetime "+arg.name);
      return local;
    }
    if(arg.kind==="const"&&arg.value.length===1)return term(String(decimal(arg.value[0])));
    throw SyntaxError("associated binding requires resolution "+arg.row.join(""));
  }
  resolve(t:BodyType|undefined,vars:Variables,scope=this.ctx.scope):Term{
    if(!t)return unit;
    switch(t.kind){
      case "group":return this.resolve(t.inner,vars,scope);
      case "never":return never;
      case "reference":{
        if(t.lifetime&&t.lifetime!=="static"&&t.lifetime!=="_")ensure(vars.get("$"+t.lifetime)?.region,"unbound lifetime "+t.lifetime);
        const v=this.resolve(t.target,vars,scope);
        ensure(!v.borrow||!t.mutable,"nested mutable reference requires its own place");
        return borrowed(v,t.mutable?"mut":"shared");
      }
      case "slice":return term("slice",this.resolve(t.element,vars,scope));
      case "array":{
        ensure(t.length.length===1,"non-literal array length");
        const length=decimal(t.length[0]);
        return {...term("array",this.resolve(t.element,vars,scope)),length};
      }
      case "tuple":return t.items.length?term("tuple",...t.items.map(v=>this.resolve(v,vars,scope))):unit;
      case "path":{
        const p=t.path;
        ensure(!p.call&&!p.qualifier&&p.args.slice(0,-1).every(a=>!a.length),"qualified associated type "+t.row.join(""));
        return this.named(p.segments,(p.args.at(-1)??[]).map(a=>this.argument(a,vars,scope)),vars,scope);
      }
      case "fn":return functionPointer(t,vars,(type,env)=>this.resolve(type,env,scope));
      default:throw SyntaxError("unsupported value type "+t.row.slice(0,12).join(""));
    }
  }
  annotation(row:Row,vars:Variables){return this.resolve(parseBodyType(row),vars);}
  spelling(t:Term):string{
    const n=t.name;
    if(t.parameter)return n;
    if(t.region)return JSON.stringify(n.slice(1));
    if(t.container)return this.containers.reference(t.container)+this.containers.argument(t.container,t.args[0],a=>this.spelling(a));
    const args=t.args.map(a=>this.spelling(a));
    if(t.binding||t.def)return ident(n)+types(args);
    if(n==="core.cmp.Ordering")return "-1 | 0 | 1";
    if(n==="()")return "void";
    if(n==="!")return "never";
    if(n==="tuple")return "["+args.join(", ")+"]";
    if(n==="fn")return types(t.callbackRegions??[])+"("+args.slice(0,-1).map((x,i)=>"a"+i+": "+x).join(", ")+") => "+args.at(-1);
    if(n==="slice"||n==="array")return (t.borrow==="shared"?"ReadonlyArray":"Array")+types(args);
    if(n==="String")return t.borrow==="mut"?this.helper("$String",false):"string";
    if(n==="Iterator"&&t.opaqueIterator){
      if(t.doubleEnded)return this.helper("DoubleEndedIterator",false)+types(t.exactSize?[...args,"true"]:args);
      return this.helper(t.exactSize?"ExactSizeIterator":"Iterator",false)+types(args);
    }
    if(n==="Iterator")return this.helper("IterView",false)+types([...args,String(!!t.doubleEnded),String(!!t.exactSize),String(!!t.peek)]);
    if(n==="Box")return args[0];
    if(/^\d+$/.test(n))return n;
    return this.helper(n,false)+types(args);
  }
  field(t:Term,key:string,fields?:Field[]):FieldAccess{
    if(t.name==="tuple"){
      const slot=t.args[decimal(key)];
      ensure(slot,"missing tuple slot "+key);
      return {type:slot};
    }
    if(!fields&&t.def?.kind==="struct")fields=t.def.fields;
    const field=fields?.find(f=>f.name===key);
    ensure(field,"E0609 unknown field "+key+" on "+show(t));
    const name=/^\d+$/.test(key)?"_"+key:key;
    return {name,type:this.resolve(field.type,argumentsOf(t),t.binding?.owner)};
  }
  protected parameters(fn:FnItem,outer?:Variables){return variables(fn,outer);}
  protected inputType(t:BodyType,vars:Variables){return this.resolve(t,vars);}
  signature(fn:FnItem,outer?:Variables):Signature{
    const bound=inputRegions(fn,outer??new Map());
    const vars=this.parameters(bound,outer);
    const args=bound.args.map(a=>this.inputType(a.type,vars));
    const sig:Signature={fn,vars,args,result:this.resolve(fn.result,vars)};
    if(bound!==fn)sig.inputRegions=usedRegions(bound.params.slice(fn.params.length),args);
    return sig;
  }
}
