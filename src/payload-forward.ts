// Additional From<A> impls can forward to a verified From<B>. Resolve
// the overload at translation time so callers never dispatch on JS shape.
import {arrayVector} from "./payload-vectors";
import {id,implementations} from "./receiver-inputs";
import {parts,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {typeName,memberName} from "./record-fields";
import {groupEnd} from "./rust";
import {equal,members,method,type Method,type Type} from "./receiver-types";
import type {Factories,Model} from "./receiver-factory";

type Family=Model&{methods:Map<string,string>};
export function forwarding(family:Factories,p:Family,include:(row:Row,item:Row,key:string)=>void){
  const root=p.constructors.get("from"),scope=p.b.owner;
  if(root?.params.length!==1||!scope.prelude("From"))return;
  const via=root.params[0].binding;
  const convert=via&&family.models.get(id(via))?.constructors.get("from");
  if(!via||!convert||convert.params.length!==1||!equal(root.params[0],convert.result))return;
  const origin=convert.params[0],b=origin.binding;
  if(!b||origin.borrow||origin.args.length||scope.find([b.name])?.owner!==b.owner)return;
  for(const {row,open,trait} of implementations(p.b)){
    if(trait.join("")!=="From<"+b.name+">")continue;
    const [d,...other]=members(row,open),fn=d&&method(d);
    if(other.length||!fn?.body||d.vis||d.attrs.some(a=>!metadataAttribute(a))||fn.name!=="from"||
       fn.receiver||fn.generics.length||fn.predicates.length||fn.params.length!==1||
       fn.params[0].type.join("")!==b.name||![p.b.name,"Self"].includes(fn.result.join("")))continue;
    const arg=typeName(fn.params[0].name),owner=fn.body[0];
    if(![p.b.name,"Self"].includes(owner)||fn.body.join("")!==owner+"::from("+via.name+"::from("+arg+"))")continue;
    const alias=memberName(fn.name+b.name);
    if(p.methods.has(alias)||p.conversion)throw SyntaxError("ambiguous factory overload");
    const head=alias+"("+arg+": "+family.graph.text(family.graph.base,origin)+"): "+p.b.name;
    const body=p.b.name+".from("+via.name+".from("+arg+"))";
    p.methods.set(alias,head+" {\n    return "+body+";\n},");
    p.conversion={alias,type:origin};
    include(row,d.row,alias);
  }
}

// Infer an ArrayVec from its consuming parameter and preserve each push
// in order. Constructors using a different initializer are left alone.
export function vectorFactories(p:Family,request:(name:string)=>void){
  for(const {row,open,trait} of implementations(p.b)){
    if(trait.length)continue;
    for(const d of members(row,open)){
      if(d.vis!=="pub"||d.row[d.start]!=="fn"||!d.row.includes("push")||!d.row.includes("::"))continue;
      const fn=method(d);
      if(fn?.body?.slice(0,2).join("")==="letmut"&&fn.body.includes("Self")&&
         fn.body.some((t,i)=>t==="Self"&&(fn.body![i+1]==="{"||fn.body![i+1]==="::"&&p.constructors.has(fn.body![i+2]))))request(fn.name);
    }
  }
}
export function vectorPrefix(p:Family,fn:Method,locals:Map<string,Type>,text:(t:Type)=>string){
  const row=fn.body!;
  if(row[0]!=="let")return {lines:[],tail:row};
  const name=typeName(row[2]),source=p.b.owner.find([row[4]]);
  if(row[1]!=="mut"||row[3]!=="="||locals.has(name)||!source||!arrayVector(source)||row.slice(5,10).join("")!=="::new();")
    throw SyntaxError("unsupported factory local");
  const values:Row=[];
  let i=10;
  while(row[i]===name&&row[i+1]==="."&&row[i+2]==="push"&&row[i+3]==="("){
    const end=groupEnd(row,i+3);
    if(row[end]!==";"||end!==i+6||!locals.has(row[i+4]))throw SyntaxError("invalid factory push");
    values.push(row[i+4]);
    i=end+1;
  }
  const tail=row.slice(i),ctor=p.constructors.get(tail[2]);
  if(!values.length||tail[0]!=="Self"||tail.filter(k=>k===name).length!==1)throw SyntaxError("invalid vector factory");
  let dest:Type|undefined;
  if(tail[1]==="{"&&groupEnd(tail,1)===tail.length){
    const arg=parts(tail.slice(2,-1),true).find(f=>f.length===1&&f[0]===name||f.length===3&&f[1]===":"&&f[2]===name);
    if(arg)dest=p.fields.get(arg[0]);
  }else{
    if(tail[1]!=="::"||!ctor||tail[3]!=="("||groupEnd(tail,3)!==tail.length)throw SyntaxError("invalid vector factory");
    const args=parts(tail.slice(4,-1),true);
    dest=ctor.params[args.findIndex(a=>a.length===1&&a[0]===name)];
  }
  if(!dest||dest.name!=="ArrayVec"||dest.binding||dest.args.length!==2||values.some(v=>!equal(locals.get(v)!,dest.args[0])))
    throw SyntaxError("unexpected factory vector type");
  locals.set(name,dest);
  return {lines:["let "+name+" = new "+text(dest)+"("+dest.args[1].name+");",...values.map(v=>name+".push("+v+");")],tail};
}
