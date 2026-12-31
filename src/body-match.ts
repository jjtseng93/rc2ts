// Lower the pattern only. The caller owns the enclosing control flow, guards
// and scopes. In particular no arm installs its bindings in the caller's map.
import type {BindingPattern,Pattern} from "./body-pattern";
import type {Path} from "./body-syntax";
import {identifierName} from "./rust-tokens";

export type MatchValue<T>={ts:string;type:T;mutable?:boolean};
export type MatchBinding<T>=MatchValue<T>&{node:BindingPattern;source:string};
type Cases={key:string;values:string[]};
type Length={fixed:number;rest:boolean};
export type MatchArm<T>={
  condition:string;bindings:Map<string,MatchBinding<T>>;declarations:string[];
  case?:{key:string;value:string};cases?:Cases;failure?:string;tuple?:string;lengths?:Length[];
};
export type MatchPlan<T>={setup:string[];arms:MatchArm<T>[]};
// Omitting fields denotes a unit constructor. Zero and [] respectively
// denote an empty tuple constructor and an empty braced constructor.
export type MatchPath=
  | {kind:"constant";ts:string}
  | {kind:"variant";tag:string;key?:string;fields?:number|readonly string[];mixed?:boolean}
  | {kind:"struct";fields?:number|readonly string[]}
  | {kind:"some"|"none"|"ok"|"err"|"flowBreak"|"flowBreakUnit"|"flowContinue"};
export type MatchOps<T>={
  compact?:boolean;
  // A failed guard can retry an overlapping alternative. Preserve each
  // successful match in source order, including repeated wildcards.
  guarded?:boolean;
  fresh:()=>string;
  equal:(a:T,b:T)=>boolean;
  resolve:(path:Path,type:T)=>MatchPath|undefined;
  literal:(token:string,negative:boolean,type:T)=>string;
  field:(type:T,key:string|number,path?:Path)=>{type:T;name?:string};
  bind:(name:string,node:BindingPattern,source:MatchValue<T>)=>MatchValue<T>&{
    initializer?:string;alias?:boolean;annotation?:string;
  };
  tuple?:(type:T)=>number;
  slice?:(type:T)=>{element:T;rest:T;length?:number;view?:(source:string,start:number,tail:number)=>string};
  deref?:(value:MatchValue<T>,mutable:boolean)=>MatchValue<T>;
  compare?:(value:MatchValue<T>,op:"==="|">="|"<"|"<=",rhs:string)=>string|undefined;
};
const identifier=(name:string)=>/^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u.test(name);
const reserved=new Set(("arguments await break case catch class const continue debugger default delete do else enum eval export "+
  "extends false finally for function if implements import in instanceof interface let new null package private protected "+
  "public return static super switch this throw true try typeof var void while with yield").split(" "));
const local=(name:string)=>identifier(name)&&!reserved.has(name);
const canonical=(name:string)=>identifierName(name).normalize("NFC");
function need(ok:unknown,reason:string):asserts ok{if(!ok)throw SyntaxError(reason);}
function projection(source:string,key:number|string){
  if(typeof key==="number")return source+"["+key+"]";
  return identifier(key)?source+"."+key:source+"["+JSON.stringify(key)+"]";
}

// Hoist once before inspecting several arms. Field and index expressions
// must also be read just once (they can be getters or include calls).
export function matchInput<T>(value:MatchValue<T>,ops:Pick<MatchOps<T>,"fresh">,force=false){
  if(!force&&identifier(value.ts))return {setup:[] as string[],value};
  const ts=ops.fresh();
  need(local(ts)&&ts!==value.ts,"invalid match temporary");
  return {setup:["const "+ts+" = "+value.ts+";"],value:{...value,ts}};
}

type Access={base:string;key:string|number;tuple:boolean};
type Place<T>=MatchValue<T>&{access?:Access};
type Capture<T>={node:BindingPattern;source:Place<T>};
type Branch<T>={tests:string[];bound:Map<string,Capture<T>>;cases?:Cases;lengths?:Length[]};
function branch<T>(test?:string,key?:string,value?:string):Branch<T>{
  return {tests:test?[test]:[],bound:new Map(),cases:key&&value?{key,values:[value]}:undefined};
}
function condition<T>(b:Branch<T>){return b.tests.join(" && ")||"true";}
function combine<T>(parents:Branch<T>[],children:Branch<T>[]){
  const out:Branch<T>[]=[];
  for(const a of parents)for(const b of children){
    const bound=new Map(a.bound);
    for(const [name,v] of b.bound){
      need(!bound.has(name),"duplicate pattern binding "+name);
      bound.set(name,v);
    }
    const cases=!a.tests.length?b.cases:!b.tests.length?a.cases:undefined;
    const lengths=!a.tests.length?b.lengths:!b.tests.length?a.lengths:undefined;
    out.push({bound,tests:a.tests.concat(b.tests),cases,lengths});
  }
  return out;
}

// Even when two alternatives have the same names they may bind different
// fields. Keep those branches separate so TS narrows before each projection.
function alternatives<T>(arms:Branch<T>[],ops:MatchOps<T>){
  const first=arms[0];
  need(first,"empty pattern alternatives");
  let shared=true;
  for(const arm of arms.slice(1)){
    need(arm.bound.size===first.bound.size,"inconsistent bindings in alternatives");
    for(const [name,{node,source}] of first.bound){
      const other=arm.bound.get(name);
      need(other&&node.byRef===other.node.byRef&&node.mutable===other.node.mutable&&node.pinned===other.node.pinned&&
        ops.equal(source.type,other.source.type),"inconsistent binding "+name);
      if(source.ts!==other.source.ts||source.mutable!==other.source.mutable)shared=false;
    }
  }
  if(ops.guarded||!shared||arms.length===1)return arms;
  const key=first.cases?.key;
  const cases=key&&arms.every(a=>a.cases?.key===key)?{key,values:arms.flatMap(a=>a.cases!.values)}:undefined;
  const tests=arms.some(a=>!a.tests.length)?[]:["("+arms.map(condition).join(" || ")+")"];
  const lengths=arms.flatMap(a=>a.lengths??[]);
  return [{bound:first.bound,tests,cases,lengths}];
}

// Only combine direct projections with identical binding modes. Array
// destructuring is reserved for ordinary TS tuples, never a tagged object.
type Part=Access&{name:string;mutable:boolean};
function compact(lines:string[],parts:Part[]){
  if(!parts.length||parts.length!==lines.length)return;
  const {base,tuple,mutable}=parts[0];
  if(parts.length===1&&!tuple)return;
  if(!parts.every(p=>p.base===base&&p.tuple===tuple&&p.mutable===mutable))return;
  const size=lines.join("").length,fields:string[]=[];
  for(const {name,key} of parts){
    if(tuple){
      if(typeof key!=="number"||key<fields.length||key>size)return;
      fields[key]=name;
    }else{
      const prop=typeof key==="number"||identifier(key)?key:JSON.stringify(key);
      fields.push(prop===name?name:prop+": "+name);
    }
  }
  const lhs=tuple?"["+fields.join(", ")+"]":"{ "+fields.join(", ")+" }";
  const code=(mutable?"let ":"const ")+lhs+" = "+base+";";
  // A single elision, as in (_, value), retains the checked tuple shape
  // without a separate, dynamically indexed access in the native build.
  if(code.length<size||tuple&&fields.length===parts.length+1)lines.splice(0,lines.length,code);
  if(tuple)return {base,lhs};
}

export function exhaustiveSlice<T>(arms:MatchArm<T>[]){
  const lengths=new Set<number>();
  let minimum=Infinity;
  for(const arm of arms)for(const {fixed,rest}of arm.lengths??[]){
    if(rest)minimum=Math.min(minimum,fixed);
    else lengths.add(fixed);
  }
  if(minimum>lengths.size)return false;
  for(let i=0;i<minimum;i++)if(!lengths.has(i))return false;
  return true;
}

export function matchPattern<T>(pattern:Pattern,input:MatchValue<T>,ops:MatchOps<T>):MatchPlan<T>{
  return plan(pattern,input,ops);
}

// A simple Some(x) can bind its result before the null test. The caller
// must confirm that x does not shadow a name used in the RHS or else block.
export function matchLetElse<T>(pattern:Pattern,input:MatchValue<T>,ops:MatchOps<T>,available:(name:string)=>boolean):MatchPlan<T>{
  return plan(pattern,input,ops,available);
}
function plan<T>(pattern:Pattern,input:MatchValue<T>,ops:MatchOps<T>,available?:(name:string)=>boolean):MatchPlan<T>{
  const one=(test?:string,key?:string,value?:string)=>[branch<T>(test,key,value)];
  function compare(v:MatchValue<T>,op:"==="|">="|"<"|"<=",rhs:string){
    need(rhs,"missing pattern operand");
    const result=ops.compare?.(v,op,rhs);
    if(result===undefined)return {test:v.ts+" "+op+" "+rhs,key:v.ts};
    need(result,"missing pattern comparison");
    return {test:"("+result+")",key:undefined};
  }
  function equal(v:MatchValue<T>,rhs:string){
    const {test,key}=compare(v,"===",rhs);
    return one(test,key,rhs);
  }
  function constant(p:Pattern,type:T){
    if(p.kind==="literal")return ops.literal(p.token,p.negative,type);
    need(p.kind==="path","unresolved pattern constant");
    const c=ops.resolve(p.path,type);
    need(c?.kind==="constant","expected pattern constant");
    return c.ts;
  }
  function capture(p:BindingPattern,v:Place<T>){
    const b=branch<T>();b.bound.set(canonical(p.name),{node:p,source:v});
    return p.sub?combine([b],walk(p.sub,v)):[b];
  }
  function field(v:MatchValue<T>,key:string|number,path?:Path,kind?:MatchPath["kind"]):Place<T>{
    const item=ops.field(v.type,key,path);
    if(kind==="some"||kind==="flowBreak")return {type:item.type,ts:v.ts,mutable:v.mutable};
    if(kind==="flowContinue"||kind==="flowBreakUnit")return {type:item.type,ts:"undefined"};
    const prop=kind==="ok"?"value":kind==="err"?"error":item.name??key;
    const access=ops.compact?{base:v.ts,key:prop,tuple:!path&&typeof prop==="number"}:undefined;
    return {type:item.type,ts:projection(v.ts,prop),mutable:v.mutable,access};
  }
  function items(ps:Pattern[],v:MatchValue<T>,length:number,path?:Path,kind?:MatchPath["kind"]){
    const rest=ps.findIndex(p=>p.kind==="rest");
    const fixed=ps.length-Number(rest>=0);
    need(Number.isSafeInteger(length)&&(rest<0?fixed===length:fixed<=length),"wrong tuple pattern arity");
    let arms=one();
    for(const [i,p] of ps.entries()){
      // '_' in a selected enum case neither reads nor binds the payload.
      // Its position still contributes to the arity check above.
      if(i===rest||kind==="variant"&&p.kind==="wild")continue;
      const index=rest>=0&&i>rest?length-ps.length+i:i;
      arms=combine(arms,walk(p,field(v,index,path,kind)));
    }
    return arms;
  }
  function slice(ps:Pattern[],v:MatchValue<T>){
    const s=ops.slice?.(v.type);
    need(s,"expected slice input");
    const rest=ps.findIndex(p=>p.kind==="rest"||p.kind==="binding"&&p.sub?.kind==="rest");
    const fixed=ps.length-Number(rest>=0);
    const len=v.ts+".length";
    if(s.length!==undefined)need(Number.isSafeInteger(s.length)&&(rest<0?s.length===fixed:s.length>=fixed),"wrong array pattern length");
    let arms=s.length!==undefined||rest>=0&&!fixed?one():rest<0?one(len+" === "+fixed,len,String(fixed)):one(len+" >= "+fixed);
    for(const [i,p] of ps.entries()){
      if(i===rest){
        if(p.kind!=="binding")continue;
        const tail=ps.length-i-1;
        need(s.view||!v.mutable&&!(p.byRef&&p.mutable),"mutable slice pattern requires a shared view");
        const ts=s.view?s.view(v.ts,i,tail):v.ts+".slice("+i+(tail?", -"+tail:"")+")";
        const b=branch<T>();
        b.bound.set(canonical(p.name),{node:p,source:{type:s.rest,ts,mutable:v.mutable}});
        arms=combine(arms,[b]);continue;
      }
      const tail=ps.length-i;
      const index=rest<0||i<rest?i:s.length===undefined?len+" - "+tail:s.length-tail;
      arms=combine(arms,walk(p,{type:s.element,ts:v.ts+"["+index+"]",mutable:v.mutable}));
    }
    // Only the original slice contributes to exhaustiveness. A payload
    // test such as [0, ..] does not cover every slice of that length.
    if(v===value&&s.length===undefined&&(fixed||rest<0)){
      for(const arm of arms)if(arm.tests.length===1)arm.lengths=[{fixed,rest:rest>=0}];
    }
    return arms;
  }
  function constructor(p:Pattern,v:MatchValue<T>,path:Path,r:MatchPath){
    let arms=one(),fields:number|readonly string[]|undefined;
    switch(r.kind){
      case "constant":
        need(p.kind==="path"||p.kind==="binding","constant used as a constructor");
        return equal(v,r.ts);
      case "variant":{
        need(r.tag,"missing discriminant");
        const key=projection(v.ts,r.key??"tag");
        if(r.mixed){
          // A switch needs one key for both number literals and the tagged
          // final payload. Single tests can use the value directly.
          const discriminant='typeof '+v.ts+' === "number" ? '+v.ts+" : "+key;
          const test=r.fields===undefined?v.ts:"typeof "+v.ts+' !== "number" && '+key;
          arms=one(test+" === "+r.tag,discriminant,r.tag);
        }else arms=one(key+" === "+r.tag,key,r.tag);
        fields=r.fields;break;
      }
      case "struct":fields=r.fields;break;
      case "some":arms=one(v.ts+" !== null");fields=1;break;
      case "flowBreak":case "flowBreakUnit":arms=one(v.ts+" !== undefined");fields=1;break;
      case "flowContinue":arms=one(v.ts+" === undefined");fields=1;break;
      case "none":arms=one(v.ts+" === null",v.ts,"null");break;
      case "ok":arms=one(v.ts+".ok",v.ts+".ok","true");fields=1;break;
      case "err":arms=one("!"+v.ts+".ok",v.ts+".ok","false");fields=1;break;
    }
    if(p.kind==="ctor"){
      need(typeof fields==="number","expected tuple constructor");
      return combine(arms,items(p.items,v,fields,path,r.kind));
    }
    if(p.kind==="struct"){
      need(fields!==undefined&&(r.kind==="struct"||r.kind==="variant"),"expected struct constructor");
      const remaining=typeof fields==="number"?undefined:new Set(fields.map(canonical));
      let count=typeof fields==="number"?fields:fields.length;
      for(const f of p.fields){
        need(!f.attrs.length,"unresolved field attribute");
        const name=canonical(f.name),key=remaining?name:Number(name);
        need(remaining?remaining.delete(name):typeof fields==="number"&&/^(0|[1-9]\d*)$/.test(name)&&Number(name)<fields,
          "unknown field "+name);
        count--;
        if(r.kind==="variant"&&f.pattern.kind==="wild")continue;
        arms=combine(arms,walk(f.pattern,field(v,key,path),f.shorthand));
      }
      need(p.rest||count===0,"incomplete struct pattern");
    }else need(fields===undefined,"constructor needs a payload pattern");
    return arms;
  }
  function walk(p:Pattern,v:Place<T>,shorthand=false):Branch<T>[]{
    switch(p.kind){
      case "wild":return one();
      case "group":return walk(p.inner,v);
      case "or":return alternatives(p.items.flatMap(q=>walk(q,v)),ops);
      case "binding":{
        if(!shorthand&&!p.sub&&!p.byRef&&!p.mutable){
          const path={segments:[p.name],args:[[]]},r=ops.resolve(path,v.type);
          if(r)return constructor(p,v,path,r);
        }
        need(!p.pinned,"pinned binding needs an explicit projection");
        return capture(p,v);
      }
      case "literal":return equal(v,constant(p,v.type));
      case "range":{
        const b=branch<T>();
        if(p.start)b.tests.push(compare(v,">=",constant(p.start,v.type)).test);
        if(p.stop)b.tests.push(compare(v,p.op===".."?"<":"<=",constant(p.stop,v.type)).test);
        return [b];
      }
      case "ref":{
        need(!p.pinned&&ops.deref,"unverified borrowed pattern");
        return walk(p.inner,ops.deref(v,p.mutable));
      }
      case "tuple":need(ops.tuple,"unverified tuple input");return items(p.items,v,ops.tuple(v.type));
      case "slice":return slice(p.items,v);
      case "path":case "struct":case "ctor":{
        const r=ops.resolve(p.path,v.type);
        need(r,"unresolved pattern path "+p.path.segments.join("::"));
        return constructor(p,v,p.path,r);
      }
      default:throw SyntaxError("unsupported pattern "+p.kind);
    }
  }
  let {setup,value}=matchInput(input,ops);
  let branches=walk(pattern,value);
  // Avoid a temporal dead zone for e.g. if let Some(x) = x. Rebuild
  // projections against the temporary before requesting local names.
  if(branches.some(b=>b.bound.has(value.ts))){
    ({setup,value}=matchInput(input,ops,true));
    branches=walk(pattern,value);
  }
  const arms=branches.map((b):MatchArm<T>=>{
    const bindings=new Map<string,MatchBinding<T>>(),declarations:string[]=[],used=new Set<string>();
    const parts:Part[]=[];
    let failure:string|undefined;
    for(const [name,{node,source}] of b.bound){
      const bound=ops.bind(name,node,{ts:source.ts,type:source.type,mutable:source.mutable});
      need(!node.byRef||!node.mutable||bound.alias||bound.initializer,"mutable reference requires a place or proxy");
      if(bound.alias){
        need(bound.ts===source.ts&&!bound.initializer&&!bound.annotation,"invalid pattern alias");
        need(!bound.mutable||!setup.length||source.ts!==value.ts,"mutable alias would write to a match temporary");
      }else{
        need(local(bound.ts)&&bound.ts!==value.ts&&!used.has(bound.ts),"conflicting local "+bound.ts);
        used.add(bound.ts);
        const mutable=node.mutable&&!node.byRef;
        const direct=!bound.initializer&&!bound.annotation;
        if(available&&direct&&!mutable&&!node.byRef&&!node.sub&&pattern.kind==="ctor"&&pattern.items[0]===node&&
            branches.length===1&&b.tests.length===1&&b.tests[0]===value.ts+" !== null"&&
            bound.ts!==input.ts&&available(bound.ts)){
          setup=["const "+bound.ts+" = "+input.ts+";"];
          b.tests[0]=bound.ts+" !== null";
          failure=bound.ts+" === null";
        }else{
          declarations.push((mutable?"let ":"const ")+bound.ts+(bound.annotation?": "+bound.annotation:"")+
            " = "+(bound.initializer??source.ts)+";");
          if(direct&&source.access&&projection(source.access.base,source.access.key)===source.ts)
            parts.push({...source.access,name:bound.ts,mutable});
        }
      }
      bindings.set(name,{node,source:failure?bound.ts:source.ts,ts:bound.ts,type:bound.type,mutable:bound.mutable});
    }
    const direct=ops.compact?compact(declarations,parts):undefined;
    const tuple=direct?.base===value.ts&&parts.length===bindings.size?direct.lhs:undefined;
    const cases=ops.guarded?undefined:b.cases;
    return {condition:condition(b),bindings,declarations,cases,failure,tuple,lengths:ops.guarded?undefined:b.lengths,
      case:cases?.values.length===1?{key:cases.key,value:cases.values[0]}:undefined};
  });
  for(const arm of arms.slice(1))for(const [name,b] of arm.bindings){
    const first=arms[0].bindings.get(name);
    need(first&&first.mutable===b.mutable&&ops.equal(first.type,b.type),"inconsistent projected binding "+name);
  }
  return {setup,arms};
}
