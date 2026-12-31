// Resolve the original parameter's bound in the type's declaration.
// The selected implementation can live in another module and its right
// hand side must use that module's imports, not those of the consumer.
import type {BodyInference} from "./body-inference";
import type {CatalogReceiver} from "./body-catalog";
import type {BodyType} from "./body-type";
import {bodyDeclaration,type TypeItem} from "./body-declarations";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Term} from "./body-values";
import {BodyObligations,requiredMembers} from "./body-obligations";
import {ensure} from "./body-inputs";
import {metadataAttribute} from "./item-attributes";
import {identifierName} from "./rust-tokens";

export function associatedFields(reader:BodyInference,t:Term,r:CatalogReceiver,ty:BodyType){
  const owner=r.binding.owner,params=r.definition.params;
  const values=new Map<string,Term>();
  const row=ty.row;
  for(let i=0;i+2<row.length;i++){
    if(row[i+1]!=="::"||row[i-1]==="::"||row[i+3]==="<")continue;
    const p=identifierName(row[i]),pos=params.findIndex(x=>x.kind==="type"&&x.name===p);
    if(pos<0)continue;
    const name=identifierName(row[i+2]),key=p+"::"+name;
    if(values.has(key))continue;
    const actual=t.args[pos],param=params[pos];
    ensure(actual?.binding&&!actual.borrow&&!actual.parameter&&param.kind==="type"&&param.bounds.length===1,
      "unresolved associated input "+key);
    const bound=param.bounds[0];
    ensure(bound.kind==="trait"&&!bound.binders.length&&!bound.async&&!bound.negative&&!bound.optional&&!bound.constant&&
      !bound.path.qualifier&&!bound.path.call&&bound.path.args.every(a=>!a.length),"unsupported associated bound "+key);
    const trait=owner.find(bound.path.segments);
    ensure(trait?.kind==="trait"&&trait.owner.local,"unverified associated trait "+key);
    values.set(key,associatedInput(reader,actual,trait,owner,name,key));
  }
  return values;
}

const resolving=new WeakMap<BodyInference,Set<string>>();
export function associatedInput(reader:BodyInference,actual:Term,trait:RecordBinding,owner:RecordScope,name:string,key:string){
  ensure(actual.binding&&!actual.borrow&&!actual.parameter,"unsupported associated input "+key);
  const slot=trait.owner.id+"::"+trait.name+"::"+name+" for "+actual.binding.owner.id+"::"+actual.binding.name;
  let active=resolving.get(reader);
  if(!active)resolving.set(reader,active=new Set());
  ensure(!active.has(slot),"recursive associated type "+slot);
  active.add(slot);
  try{
    const definition=reader.catalog.declaration(trait,owner);
    ensure(definition.kind==="trait"&&!definition.alias&&!definition.params.length,"generic associated bound "+key);
    const filter=(v:{kind:string;name?:string}):v is TypeItem=>v.kind==="type"&&v.name===name;
    const entries=definition.items.filter(filter);
    ensure(entries.length===1&&!entries[0].params.length&&entries[0].attrs.every(a=>metadataAttribute(a)),"undeclared or generic associated type "+key);
    const hit=reader.implementation(actual,trait,[],owner);
    ensure(hit&&!hit.impl.negative,"missing associated impl "+key);
    new BodyObligations(reader).checkImplementation(actual,hit);
    requiredMembers(trait,definition,hit.impl);
    const block=bodyDeclaration(hit.impl,{signaturesOnly:true,member:m=>m.row[m.start]==="type"&&identifierName(m.row[m.start+1])===name});
    ensure(block.kind==="impl","invalid associated impl "+key);
    const items=block.items.filter(filter),item=items[0];
    ensure(items.length===1&&item.target&&!item.params.length&&!item.predicates.length&&!item.vis&&
      item.attrs.every(a=>metadataAttribute(a)),
      "missing or ambiguous associated type "+key);
    return reader.resolve(item.target,hit.vars,hit.owner);
  }finally{active.delete(slot);}
}
