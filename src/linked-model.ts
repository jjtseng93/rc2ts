// Structural types for records with linked storage. Gather all impls
// before emitting a class so a field and a method can share a Rust name.
import {implementationItems} from "./associated-impl-syntax";
import {metadataAttribute} from "./item-attributes";
import {genericBindings,parametersAt,parts,type Row} from "./item-syntax";
import {sameBinding} from "./input-shapes";
import {linkedStorage} from "./linked-schema";
import {fresh,root,ty,type Ty} from "./ordered-types";
import {members,method,region,type Method} from "./receiver-types";
import {recordFields,typeName,type Field} from "./record-fields";
import type {RecordScope} from "./record-index";
import {metadata,shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export type RecordType={
  name:string;pub:boolean;args:Row;formals:Row;bounds:Set<string>;derives:Set<string>;
  fields:Map<string,Field>;methods:Map<string,{fn:Method;at:number;trait:string}>;
  tuple:boolean;wide:boolean;index:boolean;item?:Row;exact:boolean;
};
export type Context={types:Map<string,RecordType>;constants:Map<string,Ty>;scope:RecordScope};
export const direct=(t:RecordType)=>!!t.methods.size&&!t.item&&!t.tuple&&![...t.methods.values()].some(m=>!m.fn.receiver);
export const fieldName=(t:RecordType,k:string)=>direct(t)&&t.methods.has(k)?"_"+k:k;
export function show(v:Ty):string{
  const {name,args}=root(v);
  need(name!=="?","unresolved type");
  if(name==="tuple")return "["+args.map(show).join(", ")+"]";
  if(name==="array")return show(args[0])+"[]";
  if(name==="FnMut")return "("+args.slice(0,-1).map((a,i)=>"arg"+i+": "+show(a)).join(", ")+") => "+show(args.at(-1)!);
  return name+(args.length?"<"+args.map(show).join(", ")+">":"");
}
export function instance(t:RecordType,bind=false){
  return ty(t.name,...t.args.map(k=>bind?fresh():ty(k)));
}
export function read(r:Row,c:Context,vars:Map<string,Ty>,field=false):Ty{
  if(!r.length)return ty("void");
  if(r[0]==="&"){
    const p=r[1]==="'"?3:1,mut=r[p]==="mut",k=p+Number(mut);
    const t=read(r.slice(k),c,vars);
    return mut&&vars.has(r[k])?ty("Ref",t):t;
  }
  if(r[0]==="("&&groupEnd(r,0)===r.length)return ty("tuple",...parts(r.slice(1,-1)).map(x=>read(x,c,vars)));
  if(r[0]==="["&&groupEnd(r,0)===r.length){
    const fixed=r.at(-3)===";";
    need(!fixed||r.at(-2)==="2","unsupported fixed storage");
    const t=read(r.slice(1,fixed?-3:-1),c,vars);
    return fixed?ty("tuple",t,t):ty("Slice",t);
  }
  if(r[0]==="impl"&&r[1]==="FnMut"&&r[2]==="("){
    const end=groupEnd(r,2);
    need(r[end]==="->","missing callable output");
    return ty("FnMut",...parts(r.slice(3,end-1)).map(a=>read(a,c,vars)),read(r.slice(end+1),c,vars));
  }
  if(r.slice(0,5).join("")==="implIterator<Item="&&r.at(-1)===">")return ty("Iterator",read(r.slice(5,-1),c,vars));
  const k=r[0],{params,end}=parametersAt(r,1);
  need(end===r.length,"unsupported record type "+r.join(""));
  if(!params.length){
    const v=vars.get(k);
    if(v)return v;
    if(k==="bool"||k==="usize")return ty(k);
  }
  const info=c.types.get(k);
  const n=info?.formals.length??(["Option","Vec","DenseBitSet"].includes(k)?1:["IndexSlice","IndexVec"].includes(k)?2:undefined);
  need(params.length===n,"unknown record type "+k);
  const args:Ty[]=[];
  for(const [i,a] of params.entries()){
    if(info?.formals[i]?.startsWith("$"))need(a[0]==="'"&&a.length===2,"expected region");
    else args.push(read(a,c,vars));
  }
  if(field&&k==="Option")return ty("Slot",...args);
  if(k==="Vec"&&c.types.get(args[0].name)?.fields.size)return ty("ArrayVec",...args);
  return ty(k,...args);
}
export function bindings(info:RecordType,t:Ty){
  need(info.name===t.name&&info.args.length===t.args.length,"invalid generic arguments");
  const vars=new Map(info.args.map((k,i)=>[k,t.args[i]] as const));vars.set("Self",t);return vars;
}
export function parseModel(row:Row,scope:RecordScope){
  const p=implementationItems(row,["struct","impl","const"]);
  need(p,"unexpected storage item");
  const uses=p.groups.flat().map(u=>u.glob?"*":u.local).sort();
  need(uses.join()==="Debug,DenseBitSet,Idx,IndexSlice,IndexVec,debug"&&scope.find(["Debug"])?.external==="core::fmt::Debug","invalid storage imports");
  for(const u of p.groups.flat()){
    const b=scope.find([u.local]);
    need(b&&sameBinding(scope.find(u.path),b),"unverified storage import");
  }
  linkedStorage(scope);
  const c:Context={scope,types:new Map(),constants:new Map()};
  for(const {kind,d,at} of p.items){
    const {start,row:r}=d;
    need(!d.vis||d.vis==="pub","restricted record visibility");
    if(kind==="struct"){
      const name=typeName(r[start+1]),{params,end}=parametersAt(r,start+2);
      genericBindings(params);
      const derives=new Set<string>();
      for(const a of d.attrs){
        if(metadataAttribute(a))continue;
        need(a[0]==="derive"&&a[1]==="("&&groupEnd(a,1)===a.length,"unexpected record attribute");
        for(const part of parts(a.slice(2,-1))){
          need(part.length===1&&["Clone","Copy","PartialEq","Eq","Hash","Debug"].includes(part[0]),"unsupported derive");
          derives.add(part[0]);
        }
      }
      const tuple=r[end]==="(",fields=new Map<string,Field>();
      if(tuple)need(!params.length&&shape(r.slice(end),"(pub usize);"),"unsupported newtype");
      else{
        need(r[end]==="{"&&groupEnd(r,end)===r.length,"invalid record");
        for(const [k,f] of recordFields(r.slice(end+1,-1))){
          need(!f.initial&&(!f.vis||f.vis==="pub"),"unsupported field");fields.set(k,f);
        }
      }
      const formals=params.map(region),args=formals.filter(k=>!k.startsWith("$"));
      need(!c.types.has(name)&&params.every(a=>a.length===1||a[0]==="'"),"unsupported bounds");
      c.types.set(name,{name,pub:!!d.vis,args,formals,bounds:new Set(),fields,derives,methods:new Map(),tuple,wide:false,index:false,exact:false});
    }else if(kind==="const"){
      const name=typeName(r[start+1]),info=c.types.get(r[start+3]);
      need(info&&!info.args.length&&r[start+2]===":"&&r[start+4]==="="&&metadata(d.attrs)&&!c.constants.has(name),"invalid constant");
      if(info.tuple&&shape(r.slice(start+5),"@k(usize::MAX);",{k:info.name}))info.wide=true;
      c.constants.set(name,instance(info));
    }else{
      const {params,end}=parametersAt(r,start+1),trait=r[end+1]==="for"?r[end]:"",i=end+(trait?2:0);
      genericBindings(params);
      const info=c.types.get(r[i]),g=parametersAt(r,i+1);
      need(!d.vis&&metadata(d.attrs)&&info&&["","Idx","Iterator","ExactSizeIterator"].includes(trait)&&
        g.params.map(region).join()===info.formals.join()&&params.map(region).join()===info.formals.join(),"invalid implementation");
      for(const a of params)if(a[0]!=="'"&&a.length>1){
        need(shape(a,"@t:Debug"),"unexpected bound");info.bounds.add(a[0]);
      }
      if(trait==="Idx")info.index=true;
      if(trait==="ExactSizeIterator")info.exact=true;
      let pos=at+g.end+1;
      for(const m of members(r,g.end)){
        need(metadata(m.attrs)&&(!m.vis||m.vis==="pub"&&!trait),"invalid member");
        if(m.row[m.start]==="type"){
          need(trait==="Iterator"&&!info.item&&m.row.slice(m.start,m.start+3).join("")==="typeItem=","unknown associated type");
          info.item=m.row.slice(m.start+3,-1);
        }else{
          const fn=method(m,false,true);
          need(fn?.body&&m.row[m.start]==="fn"&&!fn.predicates.length&&fn.generics.every(a=>a[0]==="'"&&a.length===2)&&
            !info.methods.has(fn.name),"invalid method");
          need(!trait||trait==="Idx"&&["new","index"].includes(fn.name)||trait==="Iterator"&&["next","size_hint"].includes(fn.name),"unknown trait method");
          info.methods.set(fn.name,{fn,trait,at:pos});
        }
        pos+=m.row.length;
      }
    }
  }
  for(const t of c.types.values()){
    need(!t.index||t.tuple&&!t.wide&&t.methods.get("new")?.trait==="Idx"&&t.methods.get("index")?.trait==="Idx","invalid index");
    need(!t.exact||t.item,"expected iterator");
    need(!t.item||t.methods.get("next")?.trait==="Iterator"&&t.methods.get("size_hint")?.trait==="Iterator","incomplete iterator");
  }
  return {...p,...c};
}
