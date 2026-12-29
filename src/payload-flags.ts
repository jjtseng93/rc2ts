// A tuple struct can retain its representation and expose constants when
// the supplied package proves the values of an impl bitflags invocation.
import {type Row} from "./item-syntax";
import {bind} from "./choice-head";
import {copied} from "./receiver-enum";
import {stringToken} from "./record-code";
import {structure,variants,typeName,memberName} from "./record-fields";
import {id,implementations} from "./receiver-inputs";
import {metadataAttribute} from "./item-attributes";
import type {RecordBinding} from "./record-index";
import {members,method,decl,formals,type Type} from "./receiver-types";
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
  return [prefix,"    "+ctor+",","    empty(): "+name+" { return ["+initial+"]; },",...values,"} as const;"].join("\n");
}

export type Setter={type:Type;decl:string;body:string};
// Follow a checked installation of an optional Copy record. Only ordinary
// bool and unit-enum fields have the same equality and copy rules here.
function optionalSetter(model:Model,fn:NonNullable<ReturnType<typeof method>>){
  const s=model.b.owner;
  if(!fn.body||!fn.body.includes("assert")||!s.prelude("Some")||!s.prelude("assert"))return;
  const [param]=fn.params,arg=param.name;
  const r=bind(fn.body,`assert!(self.@slot.is_none()||self.@slot==Some(@x),
      @@@message,@x,self.@slot);self.@slot=Some(@x);self`,{x:[arg]});
  if(!r||r.message.length!==1)return;
  const fmt=stringToken(r.message[0]),field=memberName(r.slot[0]);
  const opt=model.fields.get(field),type=opt?.args[0],b=type?.binding;
  if(!fmt||fmt.split("{:?}").length!==3||opt?.name!=="Option"||opt.binding||!b||type.borrow||
     type.args.length||!copied(b)||param.type.join("")!==b.name||s.find([b.name])?.owner!==b.owner||
     !decl(b).attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq")))return;
  const fields=structure(decl(b));
  if(!fields?.size)return;
  for(const [key,f] of fields){
    if(memberName(key)!==key||f.type.length!==1)return;
    if(f.type[0]==="bool"&&b.owner.primitive("bool"))continue;
    const e=b.owner.find(f.type);
    if(e?.kind!=="enum"||!copied(e)||!decl(e).attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq")))return;
    for(const v of variants(decl(e).row.slice(formals(e).end+1,-1)).values())if(v.fields||v.tuple)return;
  }
  const name=memberName(fn.name),call=name+"("+arg+": "+b.name+")";
  const old="self."+field,keys=[...fields.keys()],copy=keys.join(", ");
  if(["self","Some","None","assert"].includes(arg)||keys.includes(arg)||keys.some(k=>["self","Some","None","assert"].includes(k)||typeName(k)!==k))return;
  const equal=keys.map(k=>old+"."+k+" === "+k).join(" && ");
  return {type,decl:call+": "+model.b.name+";",body:call+" { const self = this; const { "+copy+" } = "+arg+"; assert("+old+" === None || "+equal+", "+
    JSON.stringify(fmt)+", "+arg+", "+old+"); "+old+" = Some({ "+copy+" }); return self; }"};
}

export function flagSetters(model:Model,include:(row:Row,item:Row)=>void,storage:Map<string,string>,compat:Set<string>){
  const setters=new Map<string,Setter>();
  if(![...model.fields.values()].some(t=>t.binding?.flags?.orAssign))return setters;
  for(const {row,open,trait} of implementations(model.b)){
    if(trait.length)continue;
    for(const item of members(row,open)){
      if(item.vis!=="pub"||item.attrs.some(a=>!metadataAttribute(a))||(!item.row.includes("|")&&!item.row.includes("assert")))continue;
      const fn=method(item),r=fn?.body;
      if(!fn||fn.receiver!=="mut"||fn.generics.length||fn.predicates.length||fn.params.length!==1||
         fn.result.join("")!=="&mutSelf"||!r)continue;
      const setter=optionalSetter(model,fn);
      if(setter){
        compat.add("None");compat.add("Some");compat.add("assert");
        const name=memberName(fn.name);
        if(setters.has(name)||model.fields.has(name))throw SyntaxError("invalid optional setter "+name);
        setters.set(name,setter);
        include(row,item.row);
        continue;
      }
      if(r.length!==8)continue;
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
