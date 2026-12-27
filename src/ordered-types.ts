// Infer element and key types before selecting storage. A variable such as
// IndexVec::from_elem_n(None, n) often gets its two types only at the first
// indexed store. Never use the name of the binding to choose an adapter.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {metadataAttribute} from "./item-attributes";
import {typedIntegerText} from "./package-constants";
import {genericBindings,parametersAt,type Row} from "./item-syntax";
import {members,method,type Method} from "./receiver-types";
import {recordFields,typeName,variants,type Field,type Variant} from "./record-fields";
import type {RecordIndex,Declaration} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {compositeTraversal} from "./traversal-contract";
import {need} from "./traversal-model";

export type Ty={name:string;args:Ty[];to?:Ty;key?:boolean;graph?:boolean;node?:Ty;literal?:boolean};
export const ty=(name:string,...args:Ty[]):Ty=>({name,args});
export const fresh=()=>ty("?");
export function root(t:Ty):Ty{return t.to?root(t.to):t;}
export const numericType=(t:Ty)=>!!root(t).key||["u32","usize"].includes(root(t).name);
function contains(t:Ty,v:Ty):boolean{return root(t)===v||root(t).args.some(a=>contains(a,v));}
export function unify(a:Ty,b:Ty):Ty{
  a=root(a);b=root(b);
  if(a===b)return a;
  if(a.name==="?"){
    if(a.literal){
      need(b.name==="?"||numericType(b),"integer assigned to a non-numeric type");
      if(b.name==="?")b.literal=true;
    }
    need(!contains(b,a),"recursive index type");a.to=b;return b;
  }
  if(b.name==="?")return unify(b,a);
  need((a.name===b.name||a.name==="IndexSlice"&&b.name==="IndexVec"||a.name==="IndexVec"&&b.name==="IndexSlice")&&
    a.args.length===b.args.length,"incompatible "+a.name+" and "+b.name);
  for(let i=0;i<a.args.length;i++)unify(a.args[i],b.args[i]);
  return a;
}
export const params=(args:Ty[])=>args.length?"<"+args.map(show).join(", ")+">":"";
export function show(type:Ty):string{
  const {name,args}=root(type);
  need(name!=="?","unresolved generic argument");
  if(name==="slice")return "readonly "+show(args[0])+"[]";
  if(name==="tuple")return "["+args.map(show).join(", ")+"]";
  if(name==="SmallVec")return "smallvec.SmallVec<["+show(args[0])+", "+show(args[1])+"]>";
  if(name==="IndexVec"||name==="IndexSlice"){
    const [key,element]=args,t=root(element);
    if(t.name==="Option")return "Nullable"+params([key,t.args[0]]);
    if(t.name==="Vec")return "Buckets"+params([key,t.args[0]]);
    if(t.name==="Range")return "Intervals"+params(args);
    if(!t.key&&!["usize","u32"].includes(t.name))return "Objects"+params(args);
  }
  return name+params(args);
}
export type Generics=Map<string,Ty>;
export type RecordInfo={name:string;at:number;pub:boolean;vars:Generics;fields:Map<string,Field>;variants:Map<string,Variant>;
  impl?:{at:number;methods:Fn[]};copy:boolean;defaults:boolean};
export type Fn={at:number;fn:Method;vars:Generics;owner?:RecordInfo};
export type OrderContext={idx:{name:string;max:string};types:Map<string,RecordInfo>;fns:Map<string,Fn>;
  api:ReturnType<typeof compositeTraversal>;items:Entry[];notes:(end:number)=>Row};
export const id=(s:string)=>s==="eval"||s==="arguments"?"$"+s:typeName(s);
export function signature(vars:Generics,c:OrderContext){
  return vars.size?"<"+[...vars].map(([k,t])=>k+(t.key?" extends Idx":t.graph?" extends "+c.api.aggregate:"")).join(", ")+">":"";
}
export function substitute(vars:Generics,args:Ty[]):Generics{
  need(vars.size===args.length,"wrong type arity");
  return new Map([...vars.keys()].map((k,i)=>[k,args[i]]));
}
export function externalType(r:Row,c:OrderContext,vars:Generics):Ty{
  if(!r.length)return ty("void");
  if(r[0]==="&")return externalType(r.slice(r[1]==="mut"?2:1),c,vars);
  if(r.length===1){
    const k=r[0],binding=vars.get(k);
    if(binding)return binding;
    if(k===c.idx.name)return {...ty(k),key:true};
    need(["usize","bool","u32"].includes(k)||c.types.get(k)?.vars.size===0,"unverified type "+k);
    return ty(k);
  }
  const slot=shape(r,"@g::@slot",{slot:c.api.slot});
  if(slot){
    const g=vars.get(slot.g);
    need(g?.graph,"unverified graph type");
    return g.node??{...ty(g.name+'["'+slot.slot+'"]'),key:true};
  }
  if(r.slice(0,5).join("")==="smallvec::SmallVec<["&&r.length===10&&r[6]===";"&&r.slice(8).join("")==="]>"){
    const n=typedIntegerText(r[7],"usize");
    need(n!==undefined,"invalid inline capacity");
    return ty("SmallVec",r[5]==="_"?fresh():externalType([r[5]],c,vars),ty(n));
  }
  const k=r.slice(0,4).join("")==="std::ops::"?4:0;
  const name=r[k],{params:args,end}=parametersAt(r,k+1);
  const count=k?1:["IndexVec","IndexSlice"].includes(name)?2:["Vec","Option"].includes(name)?1:c.types.get(name)?.vars.size;
  need((!k||name==="Range")&&end===r.length&&args.length===count,"unverified generic type "+r.join(" "));
  return ty(name,...args.map(a=>externalType(a,c,vars)));
}
function generics(rows:Row[],bound:string){
  genericBindings(rows);
  const vars:Generics=new Map();
  for(const a of rows){
    const name=typeName(a[0]),t=ty(name);
    if(a.length!==1){
      need(a.length===3&&a[1]===":"&&["Idx",bound].includes(a[2]),"unsupported graph parameter");
      if(a[2]==="Idx")t.key=true;else t.graph=true;
    }
    vars.set(name,t);
  }
  return vars;
}
function routine(d:Declaration,at:number,aggregate:string,owner?:RecordInfo):Fn{
  const fn=method(d,false,true);
  need(fn?.body&&d.row[d.start]==="fn"&&!fn.predicates.length&&(!d.vis||d.vis==="pub")&&
    !d.attrs.some(a=>!metadataAttribute(a))&&(owner?fn.receiver==="shared"&&!fn.generics.length:!fn.receiver),"unsupported function");
  return {fn,at,vars:owner?.vars??generics(fn.generics,aggregate),owner};
}
export function orderedModel(tokens:Row,ctx:RecordIndex){
  const plan=implementationItems(tokens,["struct","enum","fn","impl","!"]);
  need(plan,"unexpected graph module");
  const {scope}=ctx,api=compositeTraversal(ctx,plan.groups.flat());
  const types=new Map<string,RecordInfo>(),fns=new Map<string,Fn>();
  let idx:{name:string;max:string}|undefined;
  for(const key of ["u32","usize","bool"])need(scope.primitive(key),"shadowed scalar");
  for(const key of ["Option","None","Some","assert","Vec","vec","Iterator","Clone","Copy","Default"])need(scope.prelude(key),"shadowed prelude");
  for(const k of ["SmallVec","smallvec"]){
    const b=scope.find(["smallvec",k]);
    need(b&&(b.external==="smallvec::"+k||b.owner.registry?.startsWith("smallvec-")&&b.name===k&&
      b.kind===(k==="SmallVec"?"struct":"macro")),"unknown smallvec provider");
  }
  for(const [path,actual]of [["convert::identity","convert::identity"],["cmp::min","cmp::min"],["ops::Range","ops::range::Range"]]){
    need(scope.find(["std",...path.split("::")])?.external==="core::"+actual,"unverified standard operation "+path);
  }
  for(const {kind,d,at}of plan.items){
    const {row,start}=d;
    if(kind==="fn"){
      const f=routine(d,at,api.aggregate);
      need(!fns.has(f.fn.name),"duplicate routine");
      fns.set(f.fn.name,f);
    }else if(kind==="impl"){
      const open=row.indexOf("{"),h=shape(row.slice(start,open),"impl<@p:Idx>@type<@p>");
      const info=h&&types.get(h.type);
      need(info&&info.vars.size===1&&info.vars.get(h!.p)?.key&&!info.impl&&!d.attrs.length&&!d.vis,"invalid record implementation");
      const methods:Fn[]=[];
      let cursor=at+open+1;
      for(const m of members(row,open)){
        const f=routine(m,cursor,api.aggregate,info);
        need(!methods.some(a=>a.fn.name===f.fn.name),"duplicate method");
        methods.push(f);cursor+=m.row.length;
      }
      info.impl={at,methods};
    }else if(kind==="struct"||kind==="enum"){
      const name=typeName(row[start+1]),{params,end}=parametersAt(row,start+2);
      need(!types.has(name)&&(!d.vis||d.vis==="pub")&&row[end]==="{"&&groupEnd(row,end)===row.length,"unsupported record");
      const derived=new Set<string>();
      for(const a of d.attrs){
        if(metadataAttribute(a))continue;
        need(a[0]==="derive"&&a[1]==="("&&groupEnd(a,1)===a.length,"unknown attribute");
        for(let i=2;i<a.length-1;i+=2){
          need(["Default","Clone","Copy","Debug"].includes(a[i])&&(!a[i+1]||[",",")"].includes(a[i+1])),"unknown derive");
          derived.add(a[i]);
        }
      }
      const body=row.slice(end+1,-1),fields=kind==="struct"?recordFields(body):new Map<string,Field>();
      const cases=kind==="enum"?variants(body):new Map<string,Variant>();
      need([...fields.values()].every(f=>!f.vis&&!f.initial)&&[...cases.values()].every(v=>!v.fields&&(!v.tuple||v.tuple.length===1)),
        "unsupported fields");
      types.set(name,{name,at,pub:!!d.vis,fields,variants:cases,vars:generics(params,api.aggregate),copy:derived.has("Copy"),defaults:derived.has("Default")});
    }else{
      const bang=row.indexOf("!"),args=row.slice(bang+2,-1);
      need(!idx&&!d.attrs.length&&!d.vis&&bang>0&&row[bang+1]==="{"&&groupEnd(row,bang+1)===row.length&&
        shape(args,"#[orderable] struct @name {}"),"expected a private ordered index");
      idx=scope.privateIndex?.(row.slice(0,bang).filter(k=>k!=="::"),args);
      need(idx,"unverified private index expansion");
    }
  }
  need(idx,"missing ordered index");
  return {idx,types,fns,api,items:plan.items,notes:plan.notes};
}
