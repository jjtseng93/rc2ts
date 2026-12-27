import {parametersAt,type Row} from "./item-syntax";
import {ty,type Ty} from "./ordered-types";
import type {Inputs,Layout} from "./reduction-inputs";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

export function indexedType(r:Row,c:Inputs,key:Ty,owner?:Layout):Ty{
  if(!r.length)return ty("void");
  if(r[0]==="&"){
    const offset=r[1]==="'"?3:1;
    need(offset===1||r[2]===owner?.region,"unverified input lifetime");
    return indexedType(r.slice(offset),c,key,owner);
  }
  if(r[0]==="["&&r.at(-1)==="]")return ty("slice",indexedType(r.slice(1,-1),c,key,owner));
  const name=r[0];
  if(r.length===1){
    if(name===key.name)return key;
    if(name==="Self"&&owner)return ty(owner.name,key);
    need(["usize","bool",c.p.op].includes(name),"unverified scalar "+name);
    return ty(name);
  }
  const {params,end}=parametersAt(r,1),item=c.records.get(name);
  need(end===r.length&&(["Vec","DenseBitSet","Option"].includes(name)&&params.length===1||
    ["IndexSlice","IndexVec"].includes(name)&&params.length===2||item&&!item.region&&params.length===1),"unknown indexed type "+r.join(" "));
  const args=params.map(t=>indexedType(t,c,key,owner));
  if(["IndexSlice","IndexVec","DenseBitSet"].includes(name)||item)need(args[0]===key,"incompatible index parameters");
  return ty(name,...args);
}
export function show(t:Ty):string{
  const {name,args}=t;
  if(name==="slice")return "readonly "+show(args[0])+"[]";
  if(name==="IndexVec"||name==="IndexSlice"){
    const [k,v]=args;
    if(name==="IndexVec"&&v.name==="Option")return "Slots<"+show(k)+", "+show(v.args[0])+">";
    if(name==="IndexVec"&&v.name==="Vec")return "Rows<"+show(k)+", "+show(v.args[0])+">";
    need(v.key&&v.name===k.name,"unsupported indexed storage");
  }
  return name+(args.length?"<"+args.map(show).join(", ")+">":"");
}
export const keyType=(name:string):Ty=>({...ty(typeName(name)),key:true});
export function address(r:Row,c:Inputs,key:Ty){
  const h=shape(r,"@key:Idx");
  need(h&&h.key===key.name&&!c.names.has(h.key),"invalid indexed parameter");
  return h.key+" extends Idx";
}
export function fieldType(c:Inputs,rec:Ty,name:string){
  const owner=c.records.get(rec.name),f=owner?.fields.get(name);
  need(owner&&f,"missing record field "+name);
  const t=indexedType(f.type,c,keyType(owner.key),owner);
  function subst(t:Ty):Ty{return t.key?rec.args[0]:ty(t.name,...t.args.map(subst));}
  return subst(t);
}
