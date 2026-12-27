// Resolve a graph, a disjoint-set provider and the scalar-index data it
// exports. Only public record fields and payload-free variants are imported
// from a partially translated provider. Executable code requires a real link.
import {implementationItems} from "./associated-impl-syntax";
import {bitSetContract} from "./bit-set-contract";
import {moduleSpec} from "./collection-graph";
import {collections} from "./collection-types";
import {indexedModel,indexedStorage} from "./indexed-schema";
import {sameBinding} from "./input-shapes";
import {parametersAt,type Row} from "./item-syntax";
import {decl,members,method,type Method} from "./receiver-types";
import {recordFields,typeName,memberName,variants,type Field} from "./record-fields";
import {testProviderTokens,type Declaration,type RecordBinding,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {successorContract} from "./traversal-contract";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

type Layout={name:string;key:string;region?:string;bound:boolean;fields:Map<string,Field>;methods?:Map<string,Method>};
export function record(d:Declaration):Layout{
  const {row,start}=d,name=typeName(row[start+1]),{params,end}=parametersAt(row,start+2);
  const region=params.length===2?shape(params[0],"'@a")?.a:undefined;
  need(row[start]==="struct"&&row[end]==="{"&&groupEnd(row,end)===row.length&&params.length===1+Number(!!region),"expected an indexed record");
  const last=params.at(-1)!,key=typeName(last[0]),bound=!!shape(last,"@key:Idx");
  need(last.length===1||bound,"unsupported index bound");
  const fields=recordFields(row.slice(end+1,-1));
  for(const f of fields.values())need(!f.initial,"defaulted record fields");
  return {name,key,region,bound,fields};
}

function projection(data:RecordBinding,op:RecordBinding,idx:RecordBinding,vec:RecordBinding){
  const owner=data.owner,d=decl(data),v=decl(op);
  need(owner===op.owner&&owner.local&&d.vis==="pub"&&v.vis==="pub"&&v.row[v.start+2]==="{"&&
    sameBinding(owner.find(["Idx"]),idx)&&sameBinding(owner.find(["IndexVec"]),vec),"incompatible data provider");
  const a=record(d);
  need(a.bound&&!a.region&&a.fields.size,"unsupported projection");
  const keys=[...variants(v.row.slice(v.start+3,-1)).values()].map(m=>{
    need(!m.fields&&!m.tuple,"non-unit enum variant");
    return typeName(m.name);
  });
  const fields=[...a.fields.values()].map(f=>{
    need(f.vis==="pub"&&shape(f.type,"IndexVec<@k,@k>",{k:a.key}),"unsupported external field");
    return "    "+typeName(f.name)+": IndexVec<"+a.key+", "+a.key+">,";
  });
  const imports=owner.source().uses.filter(r=>shape(r,"use @module::{Idx,IndexVec};"));
  need(imports.length===1&&keys.length,"missing index declarations");
  const src=[imports[0],v.row,d.row].map(r=>r.join(" ")).join("\n");
  const ts=['import { Idx, IndexVec } from "'+collections+'";',"export enum "+op.name+" { "+keys.join(", ")+" }",
    "export interface "+a.name+"<"+a.key+" extends Idx> {",...fields,"}",""].join("\n");
  checkSimilarity(owner.id+"::indexed",src,ts);
  const spec=moduleSpec(owner)+"/indexed";
  return {a,keys,op:op.name,spec,publish(ctx:RecordIndex){ctx.provide(owner,"indexed",ts,spec);}};
}

function forest(b:RecordBinding,idx:RecordBinding,ctx:RecordIndex){
  const m=indexedModel(testProviderTokens(b.owner),b.owner),ts=ctx.load(b.owner);
  need(m&&m.name===b.name&&sameBinding(b.owner.find([m.index]),idx)&&ts?.includes("export class "+m.name+"<"),"missing indexed implementation");
  return m;
}

export function inputs(tokens:Row,ctx:RecordIndex){
  const {scope}=ctx,plan=implementationItems(tokens,["fn","struct","use","impl"]);
  need(plan,"not an indexed reduction module");
  const {groups,items}=plan;
  while(items[0]?.kind==="use"){
    const {d}=items.shift()!,dirs:Directives={uses:[],modules:[]};
    need(!d.attrs.length&&readDirective(d.row,0,dirs)===d.row.length,"unsupported re-export");
    groups.push(dirs.uses);
  }
  const imports=new Map<string,RecordBinding>();
  for(const u of groups.flat()){
    const b=scope.find(u.path);
    need(!u.glob&&!u.selfImport&&!u.extern&&b&&b.owner.local&&sameBinding(scope.find([u.local]),b)&&b.name===u.local&&
      !imports.has(u.local)&&(!u.vis||u.vis==="crate"&&b.kind==="struct"),"unresolved indexed import");
    imports.set(typeName(u.local),b);
  }
  const index=imports.get("Idx"),vec=imports.get("IndexVec"),slice=imports.get("IndexSlice"),set=imports.get("DenseBitSet");
  need(index&&vec&&slice&&set&&sameBinding(bitSetContract(set,true),index)&&indexedStorage(vec,index).has("u32")&&
    sameBinding(vec.owner.find(["IndexSlice"]),slice),"unverified index operations");
  const graph=[...imports.values()].find(b=>b.kind==="mod");
  need(graph&&imports.size===8,"missing indexed module");
  const api=successorContract(ctx,graph.name,index);
  const candidates=[...imports.values()].filter(b=>b.kind==="struct"&&![vec,set,slice].includes(b));
  const op=[...imports.values()].find(b=>b.kind==="enum"),data=candidates.find(b=>b.owner===op?.owner),uf=candidates.find(b=>b!==data);
  need(data&&op&&uf&&groups.flat().filter(u=>u.vis).every(u=>u.local===data.name),"invalid imported records");
  const p=projection(data,op,index,vec),model=forest(uf,index,ctx);
  const records=new Map([[p.a.name,p.a]]),fns=new Map<string,Method>();
  const methods=new Map<number,Layout>();
  const names=new Set(imports.keys());
  for(const {kind,d,at} of items){
    const {row,start}=d;
    need(!d.vis||d.vis==="crate"||d.vis==="pub","unsupported visibility");
    if(kind==="impl"){
      const open=row.indexOf("{",start),header=row.slice(start,open);
      const h=shape(header,"impl<'@a,@k:Idx> @name<'@a,@k>")??shape(header,"impl<@k:Idx> @name<@k>");
      const rec=h&&records.get(h.name);
      need(h&&rec&&rec!==p.a&&rec.bound&&rec.key===h.k&&rec.region===h.a&&!rec.methods&&!d.attrs.length&&!d.vis,"unsupported inherent impl");
      rec.methods=new Map();
      for(const member of members(row,open)){
        const fn=method(member);
        need(fn?.body&&!fn.predicates.length&&!fn.generics.length&&!member.vis&&!member.attrs.length&&
          member.row[member.start]==="fn"&&!rec.methods.has(fn.name),"unsupported index method");
        rec.methods.set(memberName(fn.name),fn);
      }
      methods.set(at,rec);
      continue;
    }
    const name=typeName(row[start+1]);
    need(!names.has(name),"duplicate binding");names.add(name);
    if(kind==="struct"){
      need(d.attrs.every(a=>a.join("")==="derive(Debug)"),"unsupported record derive");
      records.set(name,record(d));
    }else{
      const fn=method(d);
      need(fn?.body&&!fn.receiver&&!d.attrs.length,"unsupported indexed function");
      fns.set(name,fn);
    }
  }
  for(const id of ["assert","debug_assert","debug_assert_eq","vec","Option","Some","None","Vec"])
    need(scope.prelude(id)&&!names.has(id),"shadowed prelude binding "+id);
  return {...plan,records,fns,methods,names,graph:graph.name,api,model,uf,p};
}
export type Inputs=ReturnType<typeof inputs>;
export type {Layout};
