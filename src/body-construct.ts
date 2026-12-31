// Constructors must belong to the standard prelude or to a binding whose
// identity is known to the module index. Never claim a local Vec or Box.
import {ensure} from "./body-inputs";
import {hashCollection} from "./body-hash-type";
import {parts,type Row} from "./item-syntax";
import {groupEnd} from "./rust-tokens";
import {container,containerTerm,sameContainer} from "./body-containers";
import {boxedSignature,callSignature,checkCallKind} from "./body-callables";
import type {Expr,Path} from "./body-syntax";
import {borrowed,compatible,never,primitive,term,value,
  type BodyValues,type Term,type Value,type Variables} from "./body-values";

type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
const usize=term("usize"),string=term("String");
const native=(t:Term)=>!t.def&&!t.binding&&!t.parameter&&!t.region;
export const ownedString=(t:Term)=>native(t)&&t.name==="String";
export const boxed=(t:Term)=>native(t)&&t.name==="Box"&&t.args.length===1;
export function unboxed(t:Term){
  while(boxed(t))t=t.borrow?borrowed(t.args[0],t.borrow):t.args[0];
  return t;
}
const standards=new Map([
  ["std::vec::Vec","Vec"],["std::string::String","String"],["std::boxed::Box","Box"],
  ["std::option::Option","Option"],["std::result::Result","Result"],
]);
const classes=new Set(standards.values());
function owner(space:BodyValues,vars:Variables,p:Path){
  if(p.qualifier||p.segments.length<2||p.args.slice(0,-2).some(a=>a.length))return;
  const ns=p.segments.slice(0,-1),id=ns.join("::");
  if(vars.has(id)||space.local.has(id))return;
  if(classes.has(id)&&space.ctx.scope.prelude(id))return id;
  const def=space.runtime(ns);
  if(def)return standards.get(def);
}
const blank=(row:Row)=>row.length===1&&row[0]==="_";
function variant(space:BodyValues,vars:Variables,p:Path,want:Term|undefined){
  const name=p.segments.at(-1)!;
  const opt=name==="None"||name==="Some",kind=opt?"Option":"Result";
  if(!opt&&name!=="Ok"&&name!=="Err")return;
  if(p.segments.length===1){
    if(!p.args[0].length||p.qualifier||!space.ctx.scope.prelude(name))return;
  }else if(owner(space,vars,p)!==kind)return;
  const args=p.args.at(-2)??[],fish=p.args.at(-1)!;
  ensure(!args.length||!fish.length,"duplicate variant arguments");
  const actual=args.length?args:fish;
  ensure(!actual.length||actual.length===(opt?1:2),"invalid "+kind+" arity");
  ensure(!want||native(want)&&want.name===kind&&!want.borrow,"unexpected "+name);
  const types=Array.from({length:opt?1:2},(_,i)=>{
    const arg=actual[i];
    const hint=want?.args[i];
    if(!arg||blank(arg))return hint?.name==="_"?undefined:hint;
    const t=space.annotation(arg,vars);
    if(hint&&hint.name!=="_")compatible(t,hint);
    return t;
  });
  return {name,opt,types};
}
function payload(t:Term){
  ensure(!["Option","()","!","_"].includes(t.name)&&!t.parameter&&t.def?.kind!=="type","ambiguous nullable Option");
  if(t.name==="Box")payload(t.args[0]);
}
export function noneValue(space:BodyValues,vars:Variables,p:Path,want?:Term){
  if(p.segments.at(-1)!=="None")return;
  const v=variant(space,vars,p,want);
  if(!v)return;
  const slot=want?.name==="Option"&&want.args[0];
  if(!v.types[0]&&slot&&open(slot))return value(want!,space.helper("None"));
  const item=v.types[0];
  ensure(item,"missing Option target");
  payload(item);
  return value(term("Option",item),space.helper("None"));
}
function vectorMacroPath(space:BodyValues,p:Path){
  if(p.qualifier||p.args.some(a=>a.length)||space.ctx.scope.macro(p.segments))return false;
  if(p.segments.length===1&&p.segments[0]==="vec")return space.ctx.scope.prelude("vec");
  return space.runtime(p.segments)==="std::vec";
}

// Empty collections and None can have unknown types at declaration. The marker
// belongs to a single binding and is shared with all borrows of that local.
// No global or user-defined term is changed by inference.
const vacant=Symbol("empty collection argument");
type Slot=Term&{[vacant]:true};
export function emptySlot():Term{return {...term("_"),[vacant]:true} as Slot;}
export function open(t:Term):t is Slot{return t.name==="_"&&vacant in t;}
function unresolved(t:Term):boolean{return t.name==="_"||t.name==="!"||t.args.some(unresolved);}
function fill(slot:Slot,t:Term){
  ensure(!unresolved(t),"cannot infer collection argument");
  Object.assign(slot,t);
}
export function inferEmpty(a:Term,b:Term){
  if(a===b)return;
  if(open(a))fill(a,b);
  else if(open(b))fill(b,a);
  else if(a.name==="Option"&&b.name==="Option"&&native(a)&&native(b)&&
      (open(a.args[0])||open(b.args[0]))){
    inferEmpty(a.args[0],b.args[0]);
    if(!open(a.args[0]))payload(a.args[0]);
  }
  else if(a.name==="Vec"&&b.name==="Vec"&&native(a)&&native(b))inferEmpty(a.args[0],b.args[0]);
  else if(a.container?.kind==="ThinVec"&&sameContainer(a,b))inferEmpty(a.args[0],b.args[0]);
  else if(a.binding&&hashCollection(a.binding)&&a.binding.owner===b.binding?.owner&&
          a.binding.name===b.binding.name&&a.args.length===b.args.length)
    a.args.forEach((slot,i)=>inferEmpty(slot,b.args[i]));
}
export function emptyInitializer(space:BodyValues,vars:Variables,x:Expr,context?:Term){
  if(x.kind==="path"&&x.path.segments.at(-1)==="None"&&!x.path.qualifier&&
     x.path.args.every(parts=>parts.every(blank))&&
     (x.path.segments.length===1&&!x.path.args[0].length?
       space.ctx.scope.prelude("None")&&!space.local.has("None"):variant(space,vars,x.path,undefined))){
    if(context&&native(context)&&context.name==="Option"&&!context.borrow&&!unresolved(context))return context;
    return term("Option",emptySlot());
  }
  if(x.kind==="macro"){
    if(x.input.length||x.path.qualifier||x.path.args.some(a=>a.length))return;
    const thin=space.containers.thin(x.path.segments);
    if(thin){
      const t=containerTerm(thin,[emptySlot()]);
      return context&&!context.borrow&&sameContainer(t,context)&&!unresolved(context)?context:t;
    }
    if(!vectorMacroPath(space,x.path))return;
  }else if(x.kind==="call"&&x.callee.kind==="path"){
    const p=x.callee.path;
    if(p.segments.length>1&&p.segments.at(-1)==="new"&&!p.qualifier&&!vars.has(p.segments[0])&&
      !space.local.has(p.segments[0])&&!p.args.at(-2)?.some(a=>!blank(a))){
      const path=p.segments.slice(0,-1),c=container(space.ctx.scope.find(path));
      if(c?.kind==="ThinVec"){
        const t=containerTerm(space.containers.named(c,path),[emptySlot()]);
        if(context&&!context.borrow&&sameContainer(t,context)&&!unresolved(context))return context;
        return t;
      }
    }
    if(!["new","with_capacity","default"].includes(p.segments.at(-1)!)||
       p.args.at(-2)?.some(a=>!blank(a))||owner(space,vars,p)!=="Vec")return;
  }else return;
  if(context&&native(context)&&context.name==="Vec"&&!context.borrow&&!unresolved(context))return context;
  return term("Vec",emptySlot());
}
export function collectionDeclaration(space:BodyValues,type:Term,id:string,init:string){
  ensure(!unresolved(type),"E0282 missing empty "+type.name+" type argument");
  if(type.name==="Option"){
    payload(type.args[0]);
    // An annotated local initialized to null is flow-narrowed to just null.
    // Preserve the inferred payload for generic adapters even before a write.
    return "let "+id+" = "+init+" as "+space.spelling(type)+";";
  }
  return "let "+id+": "+space.spelling(type)+" = "+init+";";
}
function vectorInit(space:BodyValues,item:Term|undefined,method:string,args:string){
  ensure(item&&(!unresolved(item)||open(item)),"E0282 ambiguous empty vector");
  const vec=space.helper("Vec"),generics=open(item)?"":"<"+space.spelling(item)+">";
  return value(term("Vec",item),vec+"."+method+generics+"("+args+")");
}
function grouped(x:Expr,ts:string){
  return ["binary","unary","cast","closure","match","if"].includes(x.kind)?"("+ts+")":ts;
}
export function construct(space:BodyValues,vars:Variables,p:Path,args:Expr[],out:Row,want:Term|undefined,expr:Evaluate){
  const name=p.segments.at(-1)!;
  if(!["None","Some","Ok","Err","new","with_capacity","default","from","from_iter"].includes(name))return;
  const v=variant(space,vars,p,want);
  if(v){
    ensure(args.length===1&&name!=="None","invalid variant constructor "+name);
    const slot=name==="Err"?1:0;
    const x=expr(args[0],out,v.types[slot]);
    v.types[slot]=x.type;
    if(v.opt)payload(x.type);
    const target=v.opt?term("Option",x.type):term("Result",v.types[0]??never,v.types[1]??never);
    return value(target,space.helper(name)+"("+x.ts+")");
  }
  const base=owner(space,vars,p);
  if(!base)return;
  const params=p.args.at(-2)!;
  ensure(!p.args.at(-1)!.length,"unexpected method arguments for "+name);
  const arity=(n:number)=>ensure(args.length===n,"invalid constructor arity "+base+"::"+name);
  const context=want&&native(want)&&!want.borrow&&want.name===base?want.args[0]:undefined;
  if(base==="Vec"||base==="Box"){
    ensure(params.length<=1,"invalid "+base+" arity");
    const item=params[0]&&!blank(params[0])?space.annotation(params[0],vars):context;
    if(base==="Box"&&name==="new"){
      arity(1);
      const callback=want&&!want.borrow&&boxedSignature(space,want);
      if(want&&callback&&!params.length){
        const x=expr(args[0],out,args[0].kind==="closure"?callback:undefined);
        const actual=callSignature(x.type,vars);
        ensure(actual&&!x.type.borrow,"expected an owned boxed callback");
        checkCallKind(actual,callback);
        compatible(actual,callback);
        ensure(actual.args.every((p,i)=>p.borrow===callback.args[i].borrow),"incompatible boxed callback parameters");
        return value(want,grouped(args[0],x.ts));
      }
      const x=expr(args[0],out,item);
      return value(term("Box",x.type),grouped(args[0],x.ts));
    }
    if(base==="Vec"){
      if(name==="new"||name==="default"){arity(0);return vectorInit(space,item,"new","");}
      if(name==="with_capacity"){arity(1);return vectorInit(space,item,name,expr(args[0],out,usize).ts);}
      if(name==="from"||name==="from_iter"){
        arity(1);
        const source=args[0];
        const x=expr(source,out,source.kind==="array"&&item?{...term("array",item),length:source.items.length}:undefined);
        ensure(native(x.type),"unsupported vector source");
        const iterator=x.type.name==="Iterator"&&name==="from_iter";
        ensure(iterator||x.type.name==="array"||x.type.name==="Vec"||x.type.name==="slice","unverified vector source");
        let elem=x.type.args[0];
        if(!iterator&&x.type.borrow){
          if(name==="from_iter"){
            ensure(x.type.borrow==="shared","unsupported mut iterator source");
            elem=borrowed(elem,"shared");
          }else ensure(clonable(elem),"unsupported Vec::from Clone");
        }
        if(item)compatible(elem,item);
        return value(term("Vec",elem),x.ts+(iterator?".collect()":x.type.name==="array"||x.type.borrow?".slice()":""));
      }
    }
  }
  if(base==="String"){
    ensure(!params.length,"unexpected String parameter");
    if(name==="new"||name==="default"){arity(0);return value(string,'""');}
    if(name==="with_capacity"){
      arity(1);
      const size=expr(args[0],out,usize);
      const stringPlace=space.helper("$String")+".with_capacity("+size.ts+")";
      return {...value(string,stringPlace+".text",true),stringPlace};
    }
    if(name==="from"){
      arity(1);
      const x=expr(args[0],out),t=x.type;
      ensure(native(t)&&(t.name==="str"&&t.borrow==="shared"||t.name==="char"&&!t.borrow||
        t.name==="String"&&t.borrow!=="mut"),"unsupported String::from argument");
      return value(string,grouped(args[0],x.ts));
    }
  }
  if(base==="Option"&&name==="default"){
    arity(0);
    ensure(params.length<=1,"invalid Option arity");
    const item=params[0]&&!blank(params[0])?space.annotation(params[0],vars):context;
    ensure(item,"unknown Option::default target");
    payload(item);
    return value(term("Option",item),space.helper("None"));
  }
  return;
}
const clonable=(t:Term)=>t.borrow==="shared"||native(t)&&!t.borrow&&(primitive(t.name)||t.name==="String");
export function vectorMacro(space:BodyValues,x:Extract<Expr,{kind:"macro"}>,out:Row,want:Term|undefined,
    expr:Evaluate,parse:(r:Row)=>Expr){
  const {path,input}=x;
  const literal=!path.qualifier&&!path.args.some(a=>a.length)?
    space.containers.literal(path.segments,want,!input.length):undefined;
  if(!literal&&!vectorMacroPath(space,path))return;
  ensure(literal||!want||native(want)&&want.name==="Vec"&&!want.borrow,"unexpected vec! target");
  if(literal?.thin&&want){
    const t=space.sequenceAlias?.(want)??want;
    ensure(sameContainer(t,containerTerm(literal.thin,[term("_")])),"unexpected thin_vec! target");
    want=t;
  }
  const item=literal&&!literal.thin?want!.args[0].args[0]:want?.args[0];
  if(!input.length){
    if(!literal)return vectorInit(space,item,"new","");
    ensure(item&&want,"cannot infer empty container literal");
    return value(want,literal.call+(open(item)?"":"<"+space.spelling(item)+">")+"()");
  }
  for(let i=0;i<input.length;i++){
    if(["(","[","{"].includes(input[i])){i=groupEnd(input,i)-1;continue;}
    if(input[i]!==";")continue;
    ensure(!literal,"unsupported container repetition");
    const first=expr(parse(input.slice(0,i)),out,item),next:Row=[];
    const count=expr(parse(input.slice(i+1)),next,usize);
    ensure(!next.length,"vec! repeat setup would change evaluation order");
    const t=first.type;
    const nested=native(t)&&t.name==="Vec"&&!t.borrow&&clonable(t.args[0]);
    ensure(nested||clonable(t),"unresolved vec! Clone");
    const call=space.helper(nested?"repeatRows":"repeatVec")+"("+first.ts+", "+count.ts+")";
    return value(term("Vec",t),call);
  }
  const values:Value[]=[];
  for(const arg of parts(input,true)){
    const pre:Row=[],v=expr(parse(arg),pre,item??values[0]?.type);
    ensure(!pre.length||!values.length,"vec! argument setup would change evaluation order");
    out.push(...pre);
    values.push(v);
  }
  ensure(values.length,"invalid vec! list");
  const list=values.map(v=>v.ts).join(", ");
  const element=item??values[0].type;
  if(!literal)return value(term("Vec",element),"["+list+"]");
  const type=literal.thin?containerTerm(literal.thin,[element]):want!;
  return value(type,literal.call+"("+list+")");
}
