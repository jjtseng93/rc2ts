import type {InputContracts} from "./input-contracts";
import {basename} from "node:path";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import type {TraitProjections} from "./trait-projections";
import {readDirective,type Directives,type Use} from "./use";

export type ValueImport={id:string;spec:string;value:boolean;owner:RecordScope;staticType?:RecordBinding};

// Resolve a glob against the original public use groups. Keep the declared
// order and verify that the unqualified name sees the same definition.
// Only a projection of the defining module may use its module path.
export function globValueImports(ctx:RecordIndex,graph:TraitProjections,uses:Use[],imports:Map<string,ValueImport>,inputs?:InputContracts){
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
  if(inputs){
    if(!groups.has(local)||imports.has("Option")||!ctx.scope.prelude("Option"))return;
    groups.get(local)!.push("Option");
    extra.push("export type Option<T> = T | null;");
  }else if(types.size<2)return;
  const lines=[...groups].map(([spec,ids])=>"import "+(spec===local?"type ":"")+"{ "+ids.join(", ")+" } from "+JSON.stringify(spec)+";");
  return {lines,publish(){
    const declarations=[...types].map(([spec,ids])=>"export type { "+ids.join(", ")+" } from "+JSON.stringify(spec)+";");
    ctx.inputs(ctx.scope,[...declarations,...extra].join("\n")+"\n");
    for(const p of projections){
      const alias=aliases.get(p.spec);
      if(alias)ctx.provide(p.scope,p.key,p.ts,alias);
    }
  }};
}
