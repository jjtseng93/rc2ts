// A record factory initializes an optional collection alongside the public
// fields passed by the caller. Resolve its types relative to the original
// parent module, including names reexported by that parent.
import {type RecordBinding,type RecordScope,type RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {bind,decl,formals,region,types,type Method} from "./receiver-types";
import {typeName,variants} from "./record-fields";
import {metadataAttribute} from "./item-attributes";
import {CollectionTypes,type ElementType} from "./collection-types";
import {availableMethods,storageShape} from "./shared-storage";
import {optionalVector} from "./optional-vectors";
import {recordInitializer} from "./record-syntax";
import {variantTypes} from "./variant-map";

type Pair={source:string;ts:string};
export function recordPieces(env:CollectionTypes,parts:Map<string,Pair>,extras:string[]=[]){
  const {code,lines}=env.imports.render();
  lines.push(...extras);
  const rendered=new Set<string>();
  for(const name of env.scope.source().items.keys()){
    const p=parts.get(name);
    if(!p)continue;
    rendered.add(name);
    lines.push(p.source);
    code.push("",p.ts);
  }
  if(rendered.size!==parts.size||[...env.internal.keys()].some(n=>!parts.has(n)))
    throw SyntaxError("incomplete storage dependency");
  return {source:lines.join("\n"),ts:code.join("\n")+"\n"};
}

export function fieldsOf(env:CollectionTypes,b:RecordBinding){
  const shape=storageShape(b),fields=new Map<string,ElementType>();
  for(const f of shape.fields.values()){
    if(f.vis!=="pub")throw SyntaxError("non-public record field "+f.name);
    const t=env.read(f.type,shape.params);
    if(t.borrow)throw SyntaxError("borrowed collection field");
    fields.set(f.name,t);
  }
  return {shape,fields};
}

export function constructorParams(env:CollectionTypes,vars:Set<string>,fn:Method){
  const inputs=new Map<string,ElementType>();
  for(const p of fn.params){
    const key=typeName(p.name),t=env.read(p.type,vars);
    if(t.borrow||inputs.has(key))throw SyntaxError("invalid record constructor input "+key);
    inputs.set(key,t);
  }
  return {inputs,signature:[...inputs].map(([n,v])=>n+": "+v.text).join(", ")};
}

export function fieldValues(fn:Method,name:string,fields:Map<string,ElementType>,inputs:Map<string,ElementType>){
  const r=fn.body!;
  if(![name,"Self"].includes(r[0])||r[1]!=="{"||groupEnd(r,1)!==r.length)
    throw SyntaxError("unsupported collection initializer");
  const init=recordInitializer(r.slice(2,-1),fields.keys());
  if(init.base)throw SyntaxError("collection update syntax");
  const values=new Map<string,string>(),defaults=new Map<string,ElementType>();
  const unused=new Set(inputs.keys());
  for(const {key,value} of init.fields){
    const field=fields.get(key)!;
    if(value.length===1&&inputs.get(value[0])?.text===field.text&&unused.delete(value[0])){
      values.set(key,value[0]);
    }else if(field.binding&&!inputs.has(field.name)&&value.join(" ")===field.name+" :: default ( )"){
      values.set(key,field.name+".default()");
      defaults.set(key,field);
    }else throw SyntaxError("invalid record entry "+key);
  }
  if(unused.size)throw SyntaxError("unused constructor argument");
  return {values,defaults};
}

function payload(env:CollectionTypes,b:RecordBinding){
  const d=decl(b),{row}=d,g=formals(b),vars=new Set(bind(g.params).keys());
  if(b.owner!==env.scope||b.kind!=="enum"||d.vis!=="pub"||row[g.end]!=="{"||
     groupEnd(row,g.end)!==row.length||d.attrs.some(a=>a[0]!=="derive"&&!metadataAttribute(a))||
     g.params.some(r=>r.length!==(r[0]==="'"?2:1)))throw SyntaxError("unsupported vector element type");
  const choices=variants(row.slice(g.end+1,-1)),key=b.name+types(g.params.map(region));
  if(![...choices.values()].some(v=>v.fields||v.tuple))throw SyntaxError("expected a payload enum");
  const lines=variantTypes(key,env.host("Cases"),choices,field=>{
    const t=env.read(field,vars);
    if(t.borrow)throw SyntaxError("borrowed variant payload");
    return t.text;
  });
  return {source:row.join(" "),ts:lines.join("\n")};
}

export function elementProjection(ctx:RecordIndex,b:RecordBinding,parent:RecordScope){
  const scope=b.owner,env=new CollectionTypes(ctx,scope),needed=new Map<string,RecordBinding>();
  const glob=scope.source().uses.find(row=>row.join(" ")==="use super :: * ;");
  if(!parent.directory()||scope.id.split("::").slice(0,-1).join("::")!==parent.id||!glob)
    throw SyntaxError("expected a parent glob");
  env.provide=(binding,name)=>{
    if(binding.owner===scope)return;
    const from=scope.find(["super",name]);
    if(!from||from.owner!==binding.owner||from.name!==binding.name||from.kind!==binding.kind||
       parent.find([name])?.owner!==from.owner)throw SyntaxError("unverified parent import "+name);
    needed.set(name,binding);
    return ".";
  };
  const {shape,fields}=fieldsOf(env,b),name=typeName(b.name),key=name+shape.key;
  const header=["export interface "+key+" {"];
  for(const [key,t] of fields)header.push("    "+key+": "+t.text+";");
  header.push("}","export const "+name+" = {");
  const source=[shape.d.row.join(" ")],parts=new Map<string,Pair>();
  const defaults=new Map<string,ReturnType<typeof optionalVector>>();
  for(const [method,{fn,head}] of availableMethods(b)){
    if(fn.receiver||fn.result.join("")!=="Self"||fn.body![1]!=="{")continue;
    const {inputs,signature}=constructorParams(env,shape.params,fn);
    const init=fieldValues(fn,name,fields,inputs);
    if(!init.defaults.size||["__proto__","constructor"].includes(method))throw SyntaxError("unsupported element constructor");
    for(const [slot,t] of init.defaults){
      if(defaults.has(slot))throw SyntaxError("duplicate optional collection initializer");
      const helper=optionalVector(env,t.binding!);
      const enumType=helper.elem.binding;
      if(!enumType)throw SyntaxError("expected local element enum");
      defaults.set(slot,helper);
      parts.set(t.name,helper);
      parts.set(enumType.name,payload(env,enumType));
    }
    const values=[...init.values].map(([k,v])=>k===v?k:k+": "+v);
    source.push(head+" { "+fn.decl.row.join(" ")+" }");
    header.push("    "+method+shape.key+"("+signature+"): "+key+" {",
      "        return { "+values.join(", ")+" };","    },");
  }
  if(!defaults.size||!needed.size)throw SyntaxError("no optional vector fields");
  header.push("};");
  parts.set(name,{source:source.join("\n"),ts:header.join("\n")});
  return {...recordPieces(env,parts,[glob.join(" ")]),fields,defaults,needed};
}
