// A struct update through the same mutable reference can replace function
// slots without creating or copying the large record of untouched entries.
import {BodyInference} from "./body-inference";
import {sameBinding} from "./input-shapes";
import {selfType} from "./associated-functions";
import type {RecordBinding} from "./record-index";
import {usedRegions} from "./body-elision";
import {ensure} from "./body-inputs";
import {exact} from "./body-iter";
import {ident,plain,substitute,term,unit,value,type BodyValues,type Signature,type Term,type Value,type Variables} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import {identifierName} from "./rust-tokens";
import type {Expr,Path} from "./body-syntax";

// Drop can be from the implicit prelude even without a sysroot index.
function implicitDrop(b:RecordBinding){
  const scopes=new Set([b.owner,...b.owner.implScopes?.(b)??b.owner.implementations(b.name)]);
  for(const owner of scopes)if(owner.local){
    for(const d of [...owner.source().implementations,...owner.expandedImpls()]){
      const header=d.row.slice(d.start,d.row.indexOf("{",d.start));
      if(!header.includes("Drop")||!header.includes("for"))continue;
      const path=selfType(header);
      if(path&&sameBinding(owner.find(path),b))return true;
    }
  }
  return false;
}
function dereference(x?:Expr){
  if(x?.kind!=="unary"||x.op!=="*"||x.value.kind!=="path")return;
  const p=x.value.path;
  if(p.qualifier||p.segments.length!==1||p.args.some(a=>a.length))return;
  return identifierName(p.segments[0]);
}
export function functionItem(sig:Signature,expected:Term){
  const fn=sig.fn,params=fn.params,regions=expected.callbackRegions!;
  ensure(!fn.predicates.length&&!fn.receiver&&!fn.variadic&&fn.modifiers.every(m=>m==="const")&&
    params.every(p=>p.kind==="lifetime"&&!p.attrs.length&&!p.bounds.length)&&
    !sig.defaults?.size&&!sig.conversions?.size,"unverified function item "+fn.name);
  const used=usedRegions(params,sig.args);
  const names=[...used,...sig.inputRegions??[]];
  ensure(used.length===params.length&&names.length===regions.length&&new Set(names).size===names.length,
    "function item lifetime count "+fn.name);
  const vars:Variables=new Map();
  names.forEach((n,i)=>vars.set(n,{...term(regions[i]),region:true,parameter:true}));
  const actual=term("fn",...[...sig.args,sig.result].map(t=>substitute(t,vars)));
  actual.callbackRegions=regions;
  exact(actual,expected);
  return actual;
}

export function tableUpdate(space:BodyValues,lhs:Expr,rhs:Expr,locals:Map<string,Value>,
    resolve:(p:Path)=>Term,read:(p:Path,t:Term)=>Value){
  const key=dereference(lhs);
  if(!key||rhs.kind!=="struct"||dereference(rhs.base)!==key)return;
  const v=locals.get(key);
  ensure(v?.type.borrow==="mut"&&!v.type.pointee&&!v.write&&!v.lease&&v.mutable&&
    !rhs.defaults&&rhs.fields.length,"invalid function table update");
  const t=resolve(rhs.path),def=t.def;
  exact(plain(v.type),t);
  ensure(def?.kind==="struct"&&def.form==="struct"&&!def.params.length&&!def.predicates.length&&
    !def.modifiers.length&&def.attrs.every(a=>metadataAttribute(a))&&def.fields.every(f=>
      f.vis==="pub"&&!f.default&&f.type.kind==="fn"&&!f.type.unsafe&&!f.type.abi&&!f.type.variadic&&
      f.attrs.every(a=>metadataAttribute(a,"member"))),"expected public function pointer fields");
  const b=t.binding??space.ctx.scope.find([def.name]);
  ensure(b&&b.owner.local&&!implicitDrop(b)&&!new BodyInference(space.ctx.scope).externalImplementation({...t,binding:b},tr=>
    /^(?:core|std)::ops::(?:drop::)?Drop$/.test(tr.external??"")),"function table with custom drop");
  // Only stable function paths are permitted. There are no computed
  // initializers that could observe an earlier slot being assigned.
  const seen=new Set<string>();
  const updates=rhs.fields.map(({name,value,attrs})=>{
    ensure(!seen.has(name)&&!attrs.length&&(!value||value.kind==="path"),"invalid function slot "+name);
    seen.add(name);
    const slot=space.field(t,name,def.fields);
    ensure(ident(name)===name&&!slot.path&&!slot.write&&slot.type.name==="fn","invalid function place "+name);
    const arg=read(value?.kind==="path"?value.path:{segments:[name],args:[[]]},slot.type);
    exact(arg.type,slot.type);
    return v.ts+"."+name+" = "+arg.ts;
  });
  return value(unit,"void ("+updates.join(", ")+")");
}
