// Keep the Item projection and the public capabilities of opaque iterators.
// Concrete adapters may expose more methods than the function's return type.
import type {BodyBound,BodyType} from "./body-type";
import type {RecordScope} from "./record-index";
import {ensure} from "./body-inputs";
import {containerIteration} from "./body-containers";
import {stepRange} from "./body-ranges";
import {borrowed,compatible,primitive,term,type Term,type Variables} from "./body-values";

const standard=new Map([
  ["Iterator","iterator"],["IntoIterator","collect"],
  ["DoubleEndedIterator","double_ended"],["ExactSizeIterator","exact_size"],
]);
function trait(scope:RecordScope,path:string[]){
  const id=path.join("::"),binding=scope.find(path);
  const external=binding?.external??(path.length===1?scope.libraryItem?.(id):undefined);
  if(external){
    for(const [name,mod] of standard){
      const route=external.replace(/^(?:core|std)::iter::/,"");
      if(route===name||route==="traits::"+mod+"::"+name)return name;
    }
  }
  if(!binding&&standard.has(id)&&scope.prelude(id))return id;
}
export function iterationType(bounds:BodyBound[],vars:Variables,scope:RecordScope,resolve:(t:BodyType)=>Term):Term|undefined{
  const traits=new Set<string>();
  let item:Term|undefined;
  for(const b of bounds){
    if(b.kind==="lifetime"){
      if(b.name!=="_"&&b.name!=="static"&&!vars.get("$"+b.name)?.region)return;
      continue;
    }
    if(b.kind!=="trait"||b.negative||b.constant||b.optional||b.async||b.binders.length)return;
    const p=b.path;
    if(p.qualifier||p.call||p.args.slice(0,-1).some(a=>a.length))return;
    const kind=trait(scope,p.segments);
    if(!kind||traits.has(kind))return;
    traits.add(kind);
    const args=p.args.at(-1)!;
    if(!args.length)continue;
    const a=args[0];
    ensure(!item&&args.length===1&&a.kind==="binding"&&a.name==="Item"&&!a.args.length,"unsupported iterator associated type");
    item=resolve(a.type);
  }
  if(!item)return;
  const into=traits.has("IntoIterator");
  ensure(!into||traits.size===1,"ambiguous IntoIterator item");
  iteratorPayload(item);
  return {...term(into?"IntoIterator":"Iterator",item),opaqueIterator:true,
    doubleEnded:traits.has("DoubleEndedIterator"),exactSize:traits.has("ExactSizeIterator")};
}
// The borrowed trait object exposes just the methods promised by its
// bounds. IntoIterator takes ownership and cannot be called through it.
export function iteratorObject(t:BodyType,vars:Variables,scope:RecordScope,resolve:(t:BodyType)=>Term){
  if(t.kind!=="reference"||t.target.kind!=="dyn")return;
  const iter=iterationType(t.target.bounds,vars,scope,resolve);
  if(!iter)return;
  ensure(iter.name==="Iterator"&&t.target.bounds.filter(b=>b.kind==="trait").length===1,
    "expected a single object-safe iterator bound");
  return borrowed(iter,t.mutable?"mut":"shared");
}
export function iteratorPayload(t:Term):Term{
  ensure(!["Option","()","!"].includes(t.name)&&!t.parameter&&t.def?.kind!=="type","ambiguous nullable item "+t.name);
  if(t.name==="Box")iteratorPayload(t.args[0]);
  return t;
}
export function iteration(t:Term):Term{
  if(stepRange(t))return {...term("Iterator",t.args[0]),borrow:t.borrow,doubleEnded:true,exactSize:!t.args[0].indexed};
  if(t.container?.kind==="SmallVec")return containerIteration(t);
  if(!t.parameter||!t.iteration)return t;
  return t.borrow?{...t.iteration,borrow:t.borrow}:t.iteration;
}
function references(a:Term,b:Term):boolean{
  return a.borrow===b.borrow&&(!a.pointee&&!b.pointee||!!a.pointee&&!!b.pointee&&references(a.pointee,b.pointee))&&
    a.args.length===b.args.length&&a.args.every((p,i)=>references(p,b.args[i]));
}
export function sourceItem(t:Term,name:string){
  const item=t.args[0];
  if(name==="iter")return borrowed(item,"shared");
  if(name==="iter_mut"||t.borrow==="mut"){
    ensure(!item.borrow&&(item.def||item.binding||item.parameter||item.region||!primitive(item.name)&&item.name!=="String"),
      "mutable scalar iterator");
    return borrowed(item,"mut");
  }
  if(t.borrow)return borrowed(item,"shared");
  ensure(t.name!=="slice","unborrowed slice");
  return item;
}
export function checkIteration(actual:Term,bound:Term){
  const t=iteration(actual),into=bound.name==="IntoIterator";
  ensure(!t.def&&!t.binding&&!t.parameter&&!t.region&&!t.container,"expected a standard iterator");
  ensure(!bound.borrow||!into&&bound.borrow===t.borrow&&t.name==="Iterator","incompatible iterator borrow");
  const array=into&&["Vec","slice","array"].includes(t.name);
  ensure(array||t.name==="Iterator"&&(t.borrow!=="shared"||bound.borrow==="shared")||into&&t.name==="IntoIterator"&&!t.borrow,
    "expected "+bound.name+", found "+t.name);
  ensure(!bound.doubleEnded||t.doubleEnded,"missing double-ended cursor");
  ensure(!bound.exactSize||t.exactSize,"unknown iterator length");
  const item=array?sourceItem(t,"into_iter"):t.args[0];
  compatible(item,bound.args[0]);
  ensure(references(item,bound.args[0]),"incompatible iterator item references");
}
