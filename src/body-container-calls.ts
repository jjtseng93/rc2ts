import {ensure} from "./body-inputs";
import {container,containerTerm,requireOperation,sameContainer,type Container} from "./body-containers";
import {bool,borrowed,numeric,plain,term,unit,value,type BodyValues,type Term,type Value,type Variables} from "./body-values";
import {sameProjectedType} from "./body-obligations";
import {inferEmpty,open} from "./body-construct";
import type {Expr,Path} from "./body-syntax";
import type {Row} from "./item-syntax";

type Read=(e:Expr,t?:Term,loan?:boolean)=>Value;
export type ContainerContext="statement"|"binding"|"return"|"pointer";
export function plainCopy(t:Term):boolean{
  if(t.borrow)return t.borrow==="shared";
  if(t.parameter||t.def||t.binding||t.container||t.region)return false;
  if(t.name==="Option")return t.args.length===1&&plainCopy(t.args[0])&&t.args[0].name!=="Option";
  return t.name==="()"||t.name==="bool"||t.name==="char"||numeric(t.name);
}
function exactArg(read:Read,e:Expr,want?:Term,loan=false){
  const arg=read(e,want,loan);
  if(want)ensure(sameProjectedType(want,arg.type),"incorrect container argument "+arg.type.name);
  return arg;
}
function shared(c:Container){return c.kind==="Arc"||c.kind==="Rc";}
export function sharedOwner(t:Term){return !t.borrow&&t.container&&shared(t.container);}
function clone(space:BodyValues,input:Value){
  const t=plain(input.type),c=t.container!;
  ensure(!t.borrow&&space.ctx.scope.libraryItem?.("Clone")==="core::clone::Clone","unresolved Clone");
  requireOperation(c,"clone");
  const cls=space.containers.reference(c,true);
  if(c.kind==="Cell"){
    ensure(plainCopy(t.args[0]),"Cell clone requires Copy");
    requireOperation(c,"get");requireOperation(c,"new");
    return value(t,cls+".new("+input.ts+".get())");
  }
  ensure(shared(c),"unsupported clone");
  return {...value(t,cls+".clone("+input.ts+")"),handle:"fresh" as const};
}
export function handleResult(space:BodyValues,v:Value,place:boolean,context?:ContainerContext):Value{
  if(v.handle==="loan")ensure(context==="pointer","shared pointer loan escapes");
  if(!sharedOwner(v.type))return v;
  if(place){
    ensure(v.handle!=="fresh","unscoped temporary shared owner");
    return v;
  }
  if(context==="return"&&v.handle==="scoped")return clone(space,v);
  ensure(v.handle==="fresh"&&(context==="binding"||context==="return"),"unverified shared pointer transfer");
  return v;
}
export function containerCall(space:BodyValues,p:Path,args:Expr[],vars:Variables,want:Term|undefined,read:Read){
  const seg=p.segments,name=seg.at(-1)!;
  if(seg.length<2||!["new","clone","ptr_eq"].includes(name)||vars.has(seg[0])||space.local.has(seg[0]))return;
  const path=seg.slice(0,-1),source=container(space.ctx.scope.find(path));
  if(!source)return;
  const c=space.containers.named(source,path);
  ensure(!p.qualifier&&!p.args.at(-1)?.length&&p.args.slice(0,-2).every(r=>!r.length),"invalid container path");
  const generic=p.args.at(-2)!;
  ensure(generic.length<=1,"unsupported allocator or generic argument");
  const explicit=generic.length&&generic[0].join("")!=="_"?space.annotation(generic[0],vars):undefined;
  const expected=want?.container&&sameContainer(want,containerTerm(c,want.args))?want.args[0]:undefined;
  if(explicit&&expected)ensure(sameProjectedType(explicit,expected),"conflicting container arguments");
  const inner=explicit??expected;
  requireOperation(c,name);
  if(name==="new"){
    const empty=c.kind==="ThinVec";
    ensure(args.length===(empty?0:1),"incorrect constructor arity");
    const arg=!empty?exactArg(read,args[0],inner):undefined;
    const item=inner??arg?.type;
    ensure(item&&(!empty||!item.borrow||item.borrow==="shared"),"cannot infer container element");
    const type=containerTerm(c,[item]),local=space.containers.reference(c,true);
    if(c.kind==="RefCell")return value(type,"new "+local+"("+arg!.ts+")");
    const result=value(type,local+".new"+(empty&&!open(item)?"<"+space.spelling(item)+">":"")+"("+(arg?.ts??"")+")");
    if(shared(c))result.handle="fresh";
    return result;
  }
  ensure(args.length===(name==="clone"?1:2),"incorrect pointer operation arity");
  const first=read(args[0],undefined,true),actual=first.type;
  ensure(actual.borrow==="shared"&&actual.container&&sameContainer(actual,containerTerm(c,actual.args))&&
    (!inner||sameProjectedType(actual.args[0],inner)),"incorrect pointer receiver");
  if(name==="clone")return clone(space,first);
  const second=exactArg(read,args[1],actual,true);
  return value(bool,space.containers.reference(c,true)+".ptr_eq("+first.ts+", "+second.ts+")");
}
function readOnly():never{throw SyntaxError("E0596 cannot write through a shared pointer");}
export function pointerTarget(input:Value):Value|undefined{
  const c=input.type.container;
  if(!c||!shared(c))return;
  requireOperation(c,"deref");
  const item=input.type.args[0];
  const lease=input.lease??(input.handle==="scoped"||input.handle==="loan"?{name:input.ts,root:true}:undefined);
  return {...value(borrowed(item,"shared"),input.ts+".value",false),write:readOnly,lease};
}
export function containerView(input:Value,mutable:boolean){
  const t=input.type,c=t.container;
  if(!c||c.kind!=="ThinVec")return;
  const op=mutable?"as_mut_slice":"as_slice";
  if(mutable)ensure(input.mutable&&t.borrow!=="shared","E0596 immutable ThinVec");
  requireOperation(c,"deref");
  if(mutable)requireOperation(c,"deref_mut");
  requireOperation(c,op);
  const ts=mutable?input.write?.()??input.ts:input.ts;
  return {...value(borrowed(term("slice",t.args[0]),mutable?"mut":"shared"),ts+"."+op+"()",mutable),
    lease:input.lease};
}
export function coerceContainer(input:Value,want:Term|undefined):Value{
  const t=input.type;
  if(!want?.borrow||!t.container||!t.borrow||t.pointee||sameContainer(t,want))return input;
  if(want.name==="slice"&&t.container.kind==="ThinVec")
    return containerView(input,want.borrow==="mut")!;
  if(want.borrow==="shared"&&shared(t.container)){
    const projected=pointerTarget(input)!;
    if(sameProjectedType(projected.type,want))return projected;
  }
  return input;
}
export function containerMethod(space:BodyValues,input:Value,name:string,args:Expr[],read:Read,fresh:()=>string){
  const {type:t,ts}=input,c=t.container,item=t.args[0];
  if(!c)return;
  if(shared(c)&&name!=="clone"&&name!=="as_ref")return;
  if(c.kind==="ThinVec"&&!["push","pop","reserve","clear","as_slice","as_mut_slice","len","is_empty"].includes(name))return;
  requireOperation(c,name);
  const arity=["set","replace","push","reserve"].includes(name)?1:0;
  ensure(args.length===arity,"incorrect arity for "+c.kind+"."+name);
  if(name==="clone")return clone(space,input);
  if(name==="as_ref"){
    ensure(space.ctx.scope.libraryItem?.("AsRef")==="core::convert::AsRef","unresolved AsRef");
    return pointerTarget(input)!;
  }
  if(c.kind==="Cell"){
    if(name==="get")ensure(plainCopy(item),"Cell.get requires Copy");
    const arg=arity?exactArg(read,args[0],item).ts:"";
    return value(name==="set"?unit:item,ts+"."+name+"("+arg+")");
  }
  if(c.kind==="RefCell"){
    ensure(!input.lease,"nested RefCell guard");
    const id=fresh(),mutable=name==="borrow_mut";
    return {...value(borrowed(item,mutable?"mut":"shared"),id+".value",mutable),
      lease:{root:true,name:id,init:ts+"."+name+"()"}};
  }
  if(c.kind==="ThinVec"){
    if(name==="as_slice"||name==="as_mut_slice")return containerView(input,name==="as_mut_slice");
    if(name==="len"||name==="is_empty")return value(name==="len"?term("usize"):bool,ts+"."+name+"()");
    ensure(input.mutable&&t.borrow!=="shared","E0596 immutable ThinVec");
    const target=input.write?.()??ts;
    if(name==="pop"){
      ensure(!item.parameter&&!["Option","()"].includes(item.name),"ambiguous nullable item");
      return value(term("Option",item),"("+target+".pop() ?? null)");
    }
    if(name==="push"&&open(item)){
      const arg=read(args[0]);
      inferEmpty(item,arg.type);
      return value(unit,target+".push("+arg.ts+")");
    }
    const arg=arity?exactArg(read,args[0],name==="reserve"?term("usize"):item).ts:"";
    return value(unit,target+"."+name+"("+arg+")");
  }
}
// A guard is not the borrowed payload. Carry its lifetime along projections
// and only end it at a proved statement boundary or a lexical using scope.
export function underLease(input:Value,next:Value):Value{
  if(!input.lease)return next;
  ensure(!next.lease||next.lease.name===input.lease.name,"nested borrow guard");
  return {...next,lease:{...input.lease,root:false}};
}
export function leaseResult(v:Value,context:ContainerContext|undefined,clean:boolean):Value{
  const lease=v.lease;
  if(!lease)return v;
  if(lease.root&&lease.init&&context==="binding")return v;
  ensure(!lease.root&&!v.type.borrow&&plainCopy(v.type)&&v.type.name!=="Option","RefCell guard or loan escapes");
  if(!lease.init)return {...v,lease:undefined};
  ensure(context&&context!=="pointer"&&clean,"unverified temporary borrow lifetime");
  return value(v.type,"(() => { using "+lease.name+" = "+lease.init+"; return "+v.ts+"; })()");
}
