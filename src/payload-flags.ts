// A tuple struct can retain its representation and expose constants when
// the supplied package proves the values of an impl bitflags invocation.
import {type Row} from "./item-syntax";
import {typeName,memberName} from "./record-fields";
import {id,implementations} from "./receiver-inputs";
import {metadataAttribute} from "./item-attributes";
import type {RecordBinding} from "./record-index";
import {members,method,type Type} from "./receiver-types";
import type {Calls} from "./receiver-calls";
import type {Model} from "./receiver-factory";
import {groupEnd} from "./rust";

export function flagsObject(b:RecordBinding,storage:string,initial:string){
  const name=typeName(b.name),prefix="export type "+name+" = readonly ["+storage+"];\nexport const "+name+" = {";
  const ctor="default(): "+name+" { return ["+initial+"]; }";
  if(!b.flags)return prefix+" "+ctor+" };";
  const values=[...b.flags.values].map(([key,value])=>{
    if(key==="default")throw SyntaxError("conflicting default flag");
    return "    "+memberName(key)+": ["+value+"],";
  });
  return [prefix,"    "+ctor+",",...values,"} as const;"].join("\n");
}

export type Setter={type:Type;decl:string;body:string};
export function flagSetters(model:Model,include:(row:Row,item:Row)=>void,storage:Map<string,string>){
  const setters=new Map<string,Setter>();
  if(![...model.fields.values()].some(t=>t.binding?.flags?.orAssign))return setters;
  for(const {row,open,trait} of implementations(model.b)){
    if(trait.length)continue;
    for(const item of members(row,open)){
      if(item.vis!=="pub"||item.attrs.some(a=>!metadataAttribute(a))||!item.row.includes("|"))continue;
      const fn=method(item),r=fn?.body;
      if(!fn||fn.receiver!=="mut"||fn.generics.length||fn.predicates.length||fn.params.length!==1||
         fn.result.join("")!=="&mutSelf"||!r||r.length!==8)continue;
      const param=fn.params[0],field=r[2],type=model.fields.get(field),binding=type?.binding;
      if(!type||!binding?.flags?.orAssign||param.type.length!==1||param.type[0]!==binding.name||
         r.join("")!=="self."+field+"|="+param.name+";self")continue;
      const width=storage.get(id(binding)),arg=typeName(param.name),name=memberName(fn.name);
      if(!width||setters.has(name)||model.fields.has(name))throw SyntaxError("invalid flag assignment "+name);
      const head=name+"("+arg+": "+binding.name+"): "+model.b.name;
      const next="this."+field+"[0] | "+arg+"[0]";
      const expr=width==="u32"?"("+next+") >>> 0":next;
      setters.set(name,{type,decl:head+";",body:head+" { this."+field+" = ["+expr+"]; return this; }"});
      include(row,item.row);
    }
  }
  return setters;
}

// The standalone statement discards the returned mutable reference.
export function flagUpdate(c:Calls,row:Row){
  if(row[1]!=="."||row[3]!=="."||row[5]!=="("||groupEnd(row,5)!==row.length)return;
  const local=c.locals.get(row[0]),owner=local?.type.binding,models=c.graph.factories.models;
  const child=owner&&models.get(id(owner))?.fields.get(row[2])?.binding;
  const setter=child&&models.get(id(child))?.setters?.get(row[4]);
  if(!setter)return;
  if(!local?.mutable||local.moved)throw SyntaxError("expected mutable flag receiver");
  const value=c.expr(row.slice(6,-1),setter.type);
  c.match(value.type,setter.type);
  return {text:local.text+"."+row[2]+"."+row[4]+"("+value.text+")",type:{name:"()",args:[]}};
}
