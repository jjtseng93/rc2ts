import type {InputContracts} from "./input-contracts";
import {basename} from "node:path";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import type {TraitProjections} from "./trait-projections";
import {readDirective,type Directives,type Use} from "./use";

export type ValueImport={id:string;spec:string;value:boolean;owner:RecordScope;staticType?:RecordBinding};

// Resolve a glob against the original public use groups. Keep the declared
// order and verify that the unqualified name sees the same definition.
// Only a projection of the defining module may use its module path.
export function globValueImports(ctx:RecordIndex,graph:TraitProjections,uses:Use[],imports:Map<string,ValueImport>,inputs?:InputContracts,optional=true){
  const order=new Set<string>(),direct=new Set(uses.filter(u=>!u.glob).map(u=>u.local));
  const aliases=new Map<string,string>(),projections=graph.result();
  for(const use of uses){
    if(!use.glob){
      const entry=imports.get(use.local);
      if(entry){
        const found=ctx.scope.find(use.path);
        if(!found||found.owner!==entry.owner||found.name!==entry.id)return;
        order.add(use.local);
      }
      continue;
    }
    const binding=ctx.scope.find(use.path);
    const owner=binding?.kind==="mod"?binding.owner.child(binding.name):undefined;
    if(!owner?.local)return;
    for(const row of owner.source().uses){
      const d:Directives={uses:[],modules:[]};
      if(readDirective(row,0,d)!==row.length)continue;
      for(const item of d.uses){
        if(item.vis&&item.glob){
          for(const [local,entry] of imports){
            if(direct.has(local)||order.has(local))continue;
            const source=owner.find([...item.path,local]);
            if(!source||source.owner!==entry.owner||source.name!==entry.id)continue;
            const found=ctx.scope.find([...use.path,local]),actual=ctx.scope.find([local]);
            if(found?.owner===entry.owner&&found.name===entry.id&&actual?.owner===entry.owner&&actual.name===entry.id)
              order.add(local);
          }
          continue;
        }
        const {local,path}=item,entry=imports.get(local);
        if(!item.vis||item.glob||!entry||direct.has(local))continue;
        const found=ctx.scope.find([...use.path,local]),actual=ctx.scope.find([local]);
        if(!found||!actual||found.owner!==entry.owner||actual.owner!==entry.owner||
           found.name!==entry.id||actual.name!==entry.id)return;
        order.add(local);
        if(!entry.value||path.join("::")!==entry.spec||path.slice(0,-1).join("::")!==found.owner.id)continue;
        const ref=ctx.scope.find(path);
        if(!ref||ref.owner!==actual.owner||ref.name!==actual.name)continue;
        const p=projections.find(p=>p.spec===entry.spec&&p.scope===actual.owner&&p.key===actual.name);
        if(p)aliases.set(entry.spec,p.scope.id.replaceAll("::","/"));
      }
    }
  }
  if(order.size!==imports.size)return;
  const extra:string[]=[];
  const types=new Map<string,string[]>(),groups=new Map<string,string[]>();
  const local="./@"+basename(ctx.scope.file,".rs");
  const shared=new Map<string,RecordBinding>();
  function imported(dep:RecordBinding){
    for(const item of imports.values()){
      if(item.staticType?.owner===dep.owner&&item.staticType?.name===dep.name)
        return "typeof import("+JSON.stringify(item.spec)+")."+item.id;
    }
    const spec=ctx.typeImport(dep.owner,[dep.name]);
    return "import("+JSON.stringify(spec)+")."+dep.name;
  }
  // Reuse local type names for nested operations. Register the name
  // before reading its children so a method may return an earlier input.
  function nested(dep:RecordBinding):string|undefined{
    const name=dep.name,ref=imports.get(name);
    if(ref||name==="Option"){
      if(ref&&!ref.value&&ref.owner===dep.owner&&ref.id===name&&dep.kind==="enum")return name;
      return;
    }
    if(!inputs?.hasRefinement(dep))return;
    const prior=shared.get(name);
    if(prior)return prior.owner===dep.owner?name:undefined;
    shared.set(name,dep);
    const view=inputs.refinement(dep,imported,new Set(),[],nested);
    extra.push("type "+name+" = "+imported(dep)+view+";");
    return name;
  }
  for(const id of order){
    const entry=imports.get(id)!;
    const spec=entry.value?aliases.get(entry.spec)??entry.spec:local;
    const group=groups.get(spec)??[];
    if(entry.value)group.push(entry.id+(id===entry.id?"":" as "+id));
    else{
      group.push(id);
      if(inputs){
        const b=ctx.scope.find([id]);
        if(!b||b.name!==entry.id||b.owner!==entry.owner)return;
        const refine=inputs.refinement(b,imported,new Set(),[],nested);
        if(refine){
          extra.push("export type "+id+" = import("+JSON.stringify(entry.spec)+")."+entry.id+refine+";");
          groups.set(spec,group);
          continue;
        }
      }
      const ids=types.get(entry.spec)??[];
      ids.push(entry.id+(id===entry.id?"":" as "+id));
      types.set(entry.spec,ids);
    }
    groups.set(spec,group);
  }
  if(inputs&&optional){
    if(!groups.has(local)||imports.has("Option")||!ctx.scope.prelude("Option"))return;
    groups.get(local)!.push("Option");
    extra.push("export type Option<T> = T | null;");
  }else if(!inputs&&types.size<2)return;
  const lines=[...groups].map(([spec,ids])=>"import "+(spec===local?"type ":"")+"{ "+ids.join(", ")+" } from "+JSON.stringify(spec)+";");
  // Route a single star import through one typed TS re-export module.
  // Validate each symbol and constructor against the original bindings
  // exposed by the glob. Keep direct imports and the entire impl in place.
  function prelude(functions:Map<string,string>,constructors:Map<string,Map<string,string>>,symbols?:Map<string,Map<string,string>>){
    const globs=uses.filter(u=>u.glob);
    if(globs.length!==1||!functions.size||!constructors.size||optional&&!symbols?.size)return;
    const keep:string[]=[],reexports:string[]=[],values:string[]=[],names:string[]=[];
    const explicit=new Map<string,string[]>();
    const leading=new Set(uses.slice(0,uses.indexOf(globs[0])).map(u=>u.local));
    let split=0;
    for(const id of direct){
      const entry=imports.get(id);
      if(!entry)continue;
      if(entry.id!==id)return;
      const spec=aliases.get(entry.spec)??entry.spec;
      const ids=explicit.get(spec)??[];
      if(!entry.value&&!types.get(entry.spec)?.includes(id))return;
      ids.push((entry.value?"":"type ")+id);
      if(!explicit.has(spec)&&leading.has(id))split++;
      explicit.set(spec,ids);
    }
    for(const [spec,list] of explicit)keep.push("import { "+list.join(", ")+" } from "+JSON.stringify(spec)+";");
    for(const [spec,all] of groups){
      const ids=all.filter(id=>!direct.has(id));
      if(!ids.length)continue;
      if(ids.some(id=>!imports.has(id)&&!(optional&&id==="Option"&&spec===local)))return;
      names.push(...ids);
      if(spec===local){
        for(const id of ids){
          const entry=imports.get(id),binding=entry&&ctx.scope.find([id]);
          const generic=binding&&graph.links.get(graph.id(binding))?.conversion;
          const args=generic||optional&&id==="Option"?"<T>":"";
          reexports.push("export type "+id+args+" = import("+JSON.stringify(local)+")."+id+args+";");
        }
      }else{
        values.push("import { "+ids.join(", ")+" } from "+JSON.stringify(spec)+";");
        values.push("export { "+ids.join(", ")+" };");
      }
    }
    for(const [id,members] of symbols??[]){
      if(names.includes(id)||direct.has(id)||imports.has(id))return;
      const entries:string[]=[];
      for(const [key,text] of members){
        const b=ctx.scope.find([...globs[0].path,id,key]),actual=ctx.scope.find([id,key]);
        if(!b||b.owner!==actual?.owner||b.name!==actual.name||b.symbolValue!==text)return;
        entries.push(key+": "+JSON.stringify(text));
      }
      names.push(id);
      values.push("export const "+id+" = { "+entries.join(", ")+" } as const;");
    }
    for(const [id,fn] of functions){
      if(names.includes(id)||direct.has(id)||!ctx.scope.variant([...globs[0].path,id]))return;
      names.push(id);
      values.push("export const "+id+" = "+fn+";");
    }
    for(const [id,methods] of constructors){
      if(!names.includes(id)||imports.get(id)?.value)return;
      values.push("export const "+id+" = { "+[...methods].map(([key,fn])=>key+": "+fn).join(", ")+" };");
    }
    const key="imports";
    const from=" from "+JSON.stringify(ctx.relative(ctx.scope,key))+";";
    const withGlob=(line:string)=>[...keep.slice(0,split),line+from,...keep.slice(split)];
    const lines=withGlob("import { "+names.join(", ")+" }");
    return {lines,names,namespace:(id:string)=>withGlob("import * as "+id),publish(factories=new Map<string,string>()){
      ctx.provide(ctx.scope,key,[...reexports,...values,...factories.values(),""].join("\n"));
    }};
  }
  return {lines,groups,local,prelude,publish(){
    const declarations=[...types].map(([spec,ids])=>"export type { "+ids.join(", ")+" } from "+JSON.stringify(spec)+";");
    ctx.inputs(ctx.scope,[...declarations,...extra].join("\n")+"\n");
    for(const p of projections){
      const alias=aliases.get(p.spec);
      if(alias)ctx.provide(p.scope,p.key,p.ts,alias);
    }
  }};
}
