import {metadataAttribute} from "./item-attributes";
import {functionHeader,type Row} from "./item-syntax";
import {pathAt} from "./record-fields";
import {attributes} from "./record-index";
import {underlying,type RecordSchema,type Definition,type TypedField} from "./record-schema";
import {groupEnd,identifierToken} from "./rust";

type Projection={field:TypedField;mutable:boolean};
const projections=new WeakMap<Definition,Projection|null>();

// Prove a field projection through both the resolved standard trait and
// the complete accessor. A computed accessor requires an actual method.
function field(row:Row,start:number,mutable:boolean){
  const {attrs,end}=attributes(row,start);
  if(attrs.some(a=>!metadataAttribute(a)))return;
  const fn=functionHeader(row,end);
  const borrow=mutable?"& mut":"&";
  if(!fn||fn.name!==(mutable?"deref_mut":"deref")||fn.generics.length||fn.predicates.length||
      fn.params.length!==1||fn.params[0].join(" ")!==borrow+" self"||
      fn.result.join(" ")!==borrow+" Self :: Target"||row[fn.body]!=="{"||groupEnd(row,fn.body)!==row.length-1)return;
  const body=row.slice(fn.body+1,-2);
  if(body.slice(0,-1).join(" ")!==borrow+" self ."||!identifierToken(body.at(-1)))return;
  return body.at(-1);
}

function inspect(schema:RecordSchema,def:Definition):Projection|null{
  if(!def.fields)return null;
  const scope=def.owner;
  let target:TypedField|undefined,write:string|undefined;
  for(const {row,start,attrs} of scope.source().implementations){
    if(!identifierToken(row[start+1])||attrs.some(a=>!metadataAttribute(a)))continue;
    const trait=pathAt(row,start+1);
    if(row[trait.end]!=="for"||!identifierToken(row[trait.end+1]))continue;
    const self=pathAt(row,trait.end+1);
    if(row[self.end]!=="{")continue;
    const binding=schema.find(scope,self.path);
    if(binding?.owner!==scope||binding.name!==def.name)continue;
    const external=schema.find(scope,trait.path)?.external;
    if(!external||!/^(?:std|core)::ops::(?:deref::)?Deref(?:Mut)?$/.test(external))continue;
    let pos=self.end+1;
    if(external.endsWith("Mut")){
      if(write)return null;
      write=field(row,pos,true);
      continue;
    }
    if(target||row.slice(pos,pos+3).join(" ")!=="type Target ="||!identifierToken(row[pos+3]))return null;
    const ty=pathAt(row,pos+3);
    if(row[ty.end]!==";")return null;
    pos=ty.end+1;
    const name=field(row,pos,false),member=name&&def.fields.get(name);
    const declared=schema.find(scope,ty.path);
    if(!member||!declared)return null;
    const actual=underlying(member.ref).def;
    if(actual?.owner!==declared.owner||actual.name!==declared.name||!actual.fields)return null;
    target=member;
  }
  return target?{field:target,mutable:write===target.name}:null;
}

export function recordDeref(schema:RecordSchema,def:Definition){
  if(!projections.has(def))projections.set(def,inspect(schema,def));
  return projections.get(def);
}
