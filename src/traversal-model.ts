import type {Entry} from "./associated-impl-syntax";
import {metadataAttribute} from "./item-attributes";
import {parametersAt,genericBindings,type Row} from "./item-syntax";
import {members,method,region,type Method} from "./receiver-types";
import {recordFields,typeName,variants,type Field} from "./record-fields";
import {shape} from "./record-repetitions";
import type {Contract} from "./traversal-contract";

export type Model={kind:"struct"|"trait"|"enum";name:string;params:Row;bounds:Row;fields:Map<string,Field>;variants:Set<string>;
  impl:Impl[];methods:Set<string>;slot?:string;unit?:boolean;data?:boolean;parent?:string};
export type Impl={at:number;trait:string;bounds:Row;params:Row;methods:Method[];slot?:string};
export type Context={contract:Contract;types:Map<string,Model>;functions:Map<string,Method>};
export const need:(v:unknown,s:string)=>asserts v=(v,s)=>{if(!v)throw SyntaxError(s);};

function params(rows:Row[]){
  genericBindings(rows);
  return rows.map(region);
}
export function bounds(row:Row,vars:Row,ctx:Context){
  if(!row.length)return [];
  need(row[1]===":"&&row[0]===vars.at(-1),"invalid traversal bound");
  const result:Row=[];
  for(let i=2;i<row.length;){
    if(row[i]==="?"&&row[i+1]==="Sized")i+=2;
    else{
      const name=row[i++];
      need(ctx.contract.traits.has(name)&&!result.includes(name),"unverified traversal bound "+name);
      result.push(name);
    }
    if(i<row.length)need(row[i++]==="+","expected trait bound");
  }
  need(result.length,"missing traversal bound");
  return result;
}
export const generic=(args:Row,b:Row=[])=>args.length?"<"+args.map((v,i)=>v+(i===args.length-1&&b.length?" extends "+b.join(" & "):"")).join(", ")+">":"";
export function fieldName(m:Model,k:string){return m.methods.has(k)?"_"+k:k;}
export function itemType(row:Row,ctx:Context,vars:Row,self?:Model):string{
  const [name]=row;
  if(!row.length)return "void";
  if(name==="&"){
    const a=row[1]==="'"?3:1;
    if(a===3)need(vars.includes("$"+row[2]),"unbound borrow");
    return itemType(row.slice(a+Number(row[a]==="mut")),ctx,vars,self);
  }
  if(name==="Self"&&row.length===1&&self)return "this";
  if(name==="std"&&row[1]==="::"&&row[2]==="fmt"&&row[3]==="::"&&
    (row.slice(4).join("")==="Formatter<'_>"||row.slice(4).join("")==="Result")){
    need(ctx.contract.scope.find(row.slice(0,5).filter(k=>k!=="::"))?.external==="core::fmt::"+row[4],"unknown formatter");
    return "fmt."+row[4];
  }
  if(row.length===3&&row[1]==="::"){
    const slot=row[2];
    if(name==="Self"&&self?.slot===slot)return 'this["'+slot+'"]';
    need(vars.includes(name)&&(slot===ctx.contract.slot||[...ctx.types.values()].some(t=>t.slot===slot)),"invalid associated type");
    return name+'["'+slot+'"]';
  }
  need(vars.includes(name)||ctx.types.has(name)||["bool","Option","Vec","DenseBitSet","IndexSlice","IndexVec","ControlFlow","usize"].includes(name),"unsupported traversal type "+name);
  const {params,end}=parametersAt(row,1);
  need(end===row.length,"unexpected type argument");
  const args=params.map(a=>itemType(a,ctx,vars,self));
  if(name==="IndexVec"||name==="IndexSlice")need(args[1]==="bool","expected boolean membership storage");
  const stack=name==="Vec"&&params[0]&&ctx.types.get(params[0][0])?.kind==="struct";
  return (stack?"Lifo":name)+generic(args);
}
function readImpl(ctx:Context,m:Model,impl:Impl,row:Row,open:number,def=false){
  for(const d of members(row,open)){
    const alias=shape(d.row.slice(d.start),"type @k;");
    if(alias&&def){
      need(!m.slot&&!d.attrs.length&&!d.vis,"duplicate associated type");
      m.slot=typeName(alias.k);
      continue;
    }
    if(d.row[d.start]==="type"){
      need(!impl.slot&&!d.attrs.length&&!d.vis,"duplicate implementation type");
      if(impl.trait==="Iterator"){
        need(shape(d.row.slice(d.start),"type Item=@graph::@slot;",{graph:m.params.at(-1)!,slot:ctx.contract.slot}),"invalid iterator item");
        impl.slot="Item";
      }else{
        const slot=ctx.types.get(impl.trait)?.slot;
        need(slot&&shape(d.row.slice(d.start),"type @slot=();",{slot}),"unsupported visitor break value");
        m.slot=impl.slot=slot;
      }
      continue;
    }
    const first=d.row.indexOf("(",d.start)+1;
    const f=method(d.row[first]==="mut"&&d.row[first+1]==="self"?{...d,row:[...d.row.slice(0,first),...d.row.slice(first+1)]}:d);
    need(f?.body&&d.row[d.start]==="fn"&&!d.attrs.some(a=>!metadataAttribute(a))&&!m.methods.has(f.name)&&
       (!d.vis||d.vis==="pub"&&!impl.trait)&&f.name!=="constructor","invalid associated function");
    m.methods.add(f.name);impl.methods.push(f);
  }
  if(impl.trait==="Iterator")need(impl.slot&&impl.methods.length===1&&impl.methods[0].name==="next"&&impl.methods[0].receiver==="mut","invalid Iterator implementation");
  if(impl.trait==="Debug")need(impl.methods.length===1&&impl.methods[0].name==="fmt","invalid Debug implementation");
  m.impl.push(impl);
}
function read(ctx:Context,e:Entry){
  const {kind,d:{row,start,vis,attrs},at}=e;
  need((!vis||vis==="pub")&&!attrs.some(a=>!metadataAttribute(a)&&!(kind==="enum"&&shape(a,"derive(Clone,Copy,Debug,PartialEq,Eq)")&&["Clone","Copy","Debug","PartialEq","Eq"].every(t=>ctx.contract.scope.prelude(t)))),"unsupported traversal declaration");
  if(kind==="fn"){
    const f=method(e.d);
    need(f?.body&&!f.receiver&&!ctx.functions.has(f.name),"invalid free function");
    ctx.functions.set(typeName(f.name),f);return;
  }
  const open=row.indexOf("{",start);
  if(kind==="impl"){
    const p=parametersAt(row,start+1),args=params(p.params),forAt=row.indexOf("for",p.end);
    const hasTrait=forAt>=0&&forAt<open;
    const target=hasTrait?forAt+1:p.end;
    const m=ctx.types.get(row[target]);
    need(m?.kind==="struct"&&!vis,"unsupported implementation owner");
    const applied=parametersAt(row,target+1),where=row.slice(applied.end,open);
    need(where[0]==="where"&&where.at(-1)===",","missing traversal bound");
    const b=bounds(where.slice(1,-1),args,ctx);
    need(m.unit||m.bounds.every(v=>b.includes(v))&&applied.params.map(region).every((v,i)=>v===m.params[i]||v==="$_"&&m.params[i]?.startsWith("$"))&&applied.params.length===m.params.length,"incompatible implementation");
    let trait="";
    if(hasTrait){
      const head=row.slice(p.end,forAt);
      if(head.join("")==="std::fmt::Debug"&&ctx.contract.scope.find(["std","fmt","Debug"])?.external==="core::fmt::Debug")trait="Debug";
      else if(head.join("")==="Iterator")trait="Iterator";
      else{
        const rules=ctx.types.get(head[0]);
        need(m.unit&&rules?.kind==="trait"&&args.length===1&&shape(head,"@name<@k>",{name:rules.name,k:args[0]})&&b.join()===rules.bounds.join(),"unsupported visitor implementation");
        m.parent=trait=rules.name;m.params=args;m.bounds=b;
      }
    }
    readImpl(ctx,m,{at,trait,bounds:b,params:args,methods:[]},row,open);
    return;
  }
  need(kind==="struct"||kind==="enum"||kind==="trait","unsupported traversal item");
  const name=typeName(row[start+1]),p=parametersAt(row,start+2);
  need(!ctx.types.has(name)&&!ctx.contract.traits.has(name)&&!ctx.functions.has(name),"duplicate type");
  const m:Model={kind,name,params:params(p.params),bounds:[],fields:new Map(),impl:[],methods:new Set(),variants:new Set()};
  ctx.types.set(name,m);
  if(open===-1){
    need(kind==="struct"&&row[p.end]===";"&&!m.params.length,"unsupported unit struct");
    m.unit=true;return;
  }
  if(p.end!==open){
    need(row[p.end]==="where"&&row[open-1]===",","unexpected type predicates");
    m.bounds=bounds(row.slice(p.end+1,open-1),m.params,ctx);
  }
  const body=row.slice(open+1,-1);
  if(kind==="enum"){
    need(!m.params.length&&!body.includes("#"),"unexpected enum declaration");
    for(const [k,v]of variants(body)){
      need(!v.tuple&&!v.fields,"expected unit variants");m.variants.add(k);
    }
  }else if(kind==="struct"){
    m.fields=recordFields(body);
    for(const f of m.fields.values())need(!f.initial&&!f.vis&&f.name!=="constructor","unsupported traversal field");
  }else readImpl(ctx,m,{at,trait:name,bounds:m.bounds,params:m.params,methods:[]},row,open,true);
}
export function model(contract:Contract,items:Entry[]){
  const ctx:Context={contract,types:new Map(),functions:new Map()};
  for(const e of items)read(ctx,e);
  for(const t of ctx.types.values()){
    if(t.unit)need(t.impl.length===1&&t.parent,"missing unit implementation");
    if(t.kind!=="struct"||!t.impl.length||t.unit)continue;
    const kinds=t.impl.map(k=>k.trait).filter(Boolean);
    if(kinds.length)need(kinds.at(-1)==="Iterator"&&kinds.length<=2&&(!kinds[1]||kinds[0]==="Debug"),"unsupported iterator class");
    t.data=!kinds.length;
  }
  return ctx;
}
