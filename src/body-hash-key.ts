// Native key equality can use a single immutable scalar only after checking
// both the outer equality implementation and the underlying scalar source.
import {parts} from "./item-syntax";
import {ensure} from "./body-inputs";
import {integer,plain,value,type BodyValues,type Term} from "./body-values";
import {nonZero} from "./body-nonzero";
import {hashMap,standardHash,orderedMap} from "./body-hash-type";
import {rustTokens} from "./rust";
import type {RecordBinding} from "./record-index";

const paths=new Map([
  ["PartialEq","cmp::PartialEq"],["Eq","cmp::Eq"],["Hash","hash::Hash"],
  ["Clone","clone::Clone"],["Copy","marker::Copy"],
]);
function derived(t:Term){
  const b=t.binding,d=t.def;
  if(!b?.owner.local||!d||d.kind!=="struct"||d.name!==b.name||d.params.length||d.fields.length!==1)return;
  const scope=b.owner,found=new Set<string>();
  for(const a of d.attrs){
    if(a[0]!=="derive"||a[1]!=="("||a.at(-1)!==")")continue;
    for(const p of parts(a.slice(2,-1))){
      const name=p[0],path=paths.get(name);
      if(!path||p.length!==1)continue;
      const lib=scope.find(p),macro=scope.macro(p);
      if(lib?lib.external?.replace(/^std::/,"core::")!=="core::"+path:!scope.prelude(name))return;
      if(macro&&!(macro.name===name&&macro.owner.id==="core::"+path.slice(0,path.indexOf("::"))+"::macros"))return;
      if(found.has(name))return;
      found.add(name);
    }
  }
  if(found.size===paths.size)return d.fields[0];
}
function ordinal(t:Term){
  const b=t.binding;
  if(!b?.indexType)return t.parameter&&t.indexed==="Idx";
  const expansion=b.owner.expansion?.(b.name);
  if(!expansion)return false;
  const required=rustTokens(`impl ::std::hash::Hash for ${b.name} {
    fn hash<H: ::std::hash::Hasher>(&self, state:&mut H){self.as_u32().hash(state)}
  }`);
  return (" "+expansion.join(" ")+" ").includes(" "+required.join(" ")+" ");
}
const scalar=(t:Term)=>!t.binding&&!t.parameter&&!t.def&&(integer(t.name)||t.name==="bool"||t.name==="char"||
  t.name==="String"||t.name==="str"&&t.borrow==="shared");
const usable=(t:Term)=>t.borrow!=="mut"&&!t.pointee;
const hashed=(b?:RecordBinding)=>b?.hashMap||b?.hashSet||standardHash(b);
const direct=(t:Term)=>scalar(t)||t.indexed==="Idx"&&ordinal(t)||t.binding?.symbolType&&!!derived(t);
export function directHashKey(t:Term,owner?:RecordBinding){
  ensure(usable(t)&&(hashed(owner)?direct(t):scalar(t)),"unsupported collection key "+t.name);
}
function project(space:BodyValues,t:Term,x:string){
  if(direct(t))return x;
  if(nonZero(t))return x+".get_"+t.args[0].name+"()";
  if(t.binding?.indexType&&ordinal(t)){
    const expr=space.indexOrdinal(value(plain(t),x));
    ensure(expr!==x,"missing ordinal projection");
    return expr;
  }
}
export function hashCall(space:BodyValues,receiver:Term,object:string,name:string,args:string[]){
  const owner=receiver.binding,t=receiver.args[0],key=args[0];
  const invoke=(base:string,params:string[],op=name)=>base+"."+op+"("+params.join(", ")+")";
  if(!args.length)return invoke(object,args);
  ensure(usable(t),"invalid hash key borrow");
  // Eq and Hash never suffice for an ordered collection.
  if(orderedMap(owner)&&space.orderedInput?.(t))return invoke(object,args);
  if(!hashed(owner))directHashKey(t);
  if(direct(t))return invoke(object,args);
  const local=/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(key),x=local?key:"$key";
  let projection=project(space,t,x);
  if(!projection){
    const field=derived(t);
    ensure(field,"unsupported hash key "+t.name);
    const item=space.field(plain(t),field.name);
    ensure(item.name&&!item.path&&!item.type.borrow,"unsupported key field "+field.name);
    projection=project(space,item.type,x+"."+item.name);
  }
  ensure(projection,"unsupported key representation "+t.name);
  const op=name==="insert"&&hashMap(owner)?"insert_key":name;
  const params=[x,projection,...args.slice(1)];
  if(local)return invoke(object,params,op);
  // Both expressions must run once in source order. In particular an
  // indexing operation or another call may compute an insertion key.
  const signature="($table: "+space.spelling(plain(receiver))+", $key: "+space.spelling(t)+")";
  return "("+signature+" => "+invoke("$table",params,op)+")("+object+", "+key+")";
}
