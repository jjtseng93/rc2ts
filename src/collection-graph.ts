// Link projections along the original receiver types. The mutable method
// determines the element type of the outer loop. The predicate determines
// the nested element and the enum whose discriminant must be checked.
import {basename,dirname} from "node:path";
import {type RecordIndex,type RecordScope,type RecordBinding,attributes} from "./record-index";
import {visibility} from "./use";
import {metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {typeName,recordFields} from "./record-fields";
import {groupEnd} from "./rust";
import {bind,decl,formals,region,types} from "./receiver-types";
import {CollectionTypes,type ElementType} from "./collection-types";
import {storageProjection} from "./shared-storage";
import {elementProjection,recordPieces} from "./collection-element";
import {retainedRecord,retainingInput} from "./retained-collections";
import {variantMap} from "./variant-map";
import {checkSimilarity} from "./similarity";

export type ItemLoop={field:string;borrow:string;retain:string;discriminant:string};
type Portion={scope:RecordScope;ts:string;source:string;directory?:boolean};
export const moduleSpec=(s:RecordScope)=>"@/"+s.id.replaceAll("::","/");

export function publishPortions(ctx:RecordIndex,portions:Portion[]){
  for(const p of portions)checkSimilarity(p.scope.id+"::api",p.source,p.ts);
  for(const p of portions)ctx.provide(p.scope,"api",p.ts,moduleSpec(p.scope),p.directory);
}

function recordView(b:RecordBinding,keys:Set<string>){
  const d=decl(b),{row}=d,g=formals(b);
  if(b.kind!=="struct"||d.vis!=="pub"||row[g.end]!=="{"||groupEnd(row,g.end)!==row.length||
     d.attrs.some(a=>!metadataAttribute(a)&&a[0]!=="derive")||g.params.some(r=>r.length!==(r[0]==="'"?2:1)))
    throw SyntaxError("unsupported container "+b.name);
  const vars=new Set(bind(g.params).keys()),slots=new Map<string,Row>();
  const source=[row.slice(0,g.end+1).join(" ")];
  for(const field of parts(row.slice(g.end+1,-1))){
    const v=visibility(field,attributes(field).end);
    if(!keys.has(field[v.end]))continue;
    const [f]=recordFields(field).values();
    if(f.vis!=="pub"||f.initial||slots.has(f.name))throw SyntaxError("invalid container field "+f.name);
    slots.set(f.name,f.type);
    source.push(field.join(" ")+",");
  }
  if(slots.size!==keys.size)throw SyntaxError("missing container fields");
  source.push("}");
  return {source:source.join("\n"),slots,vars,key:typeName(b.name)+types([...vars])};
}

function childSpec(parent:RecordScope,child:RecordScope){
  if(!child.local||child.directory()||dirname(child.file)!==dirname(parent.file)||
     !child.id.startsWith(parent.id+"::"))throw SyntaxError("unsupported storage module layout");
  return "./"+basename(child.file,".rs")+".api";
}
function parentType(ctx:RecordIndex,scope:RecordScope,b:RecordBinding,name:string){
  const path=["crate",...scope.id.split("::").slice(1),name],resolved=scope.find(path);
  if(!resolved||resolved.owner!==b.owner||resolved.name!==b.name||b.name!==name)
    throw SyntaxError("unverified public type "+name);
  return ctx.typeImport(scope,path,true);
}

export function collectionGraph(ctx:RecordIndex,b:RecordBinding,loop:ItemLoop,reads:Set<string>){
  const scope=b.owner,env=new CollectionTypes(ctx,scope);
  if(!scope.directory())throw SyntaxError("expected a module containing storage providers");
  const root=recordView(b,new Set([loop.field,...reads]));
  const field=root.slots.get(loop.field)!;
  const storage=scope.find([field[0]]);
  if(!storage||storage.owner===scope)throw SyntaxError("expected external storage declaration");
  const holder=storageProjection(ctx,storage,scope);
  const borrow=holder.ops.get(loop.borrow);
  if(!borrow||borrow.storage!=="IndexVec")throw SyntaxError("unverified collection borrower");
  const [index,entry]=borrow.args;
  if(!index.binding||!index.binding.indexType||index.binding.owner!==scope||!entry.binding||
      entry.binding.owner!==scope||entry.binding.kind!=="struct")throw SyntaxError("unsupported indexed element");
  const item=entry.binding;
  const names=new Set<string>();
  const expose=(binding:RecordBinding,name:string)=>{
    env.imports.add(name,parentType(ctx,scope,binding,name));
    names.add(name);
  };
  const container=new Map<string,ElementType>();
  env.provide=(target,name)=>{
    if(target.owner===storage.owner&&target.name===storage.name)return childSpec(scope,storage.owner);
    return parentType(ctx,scope,target,name);
  };
  for(const [name,row] of root.slots){
    const t=env.read(row,root.vars);
    if(t.borrow)throw SyntaxError("expected a stored value");
    container.set(name,t);
  }
  const outer=container.get(loop.field)!;
  if(outer.name!==storage.name||outer.args.some(t=>t.binding||!root.vars.has(t.name))||
     outer.args.map(a=>a.name).join()!==formals(storage).params.map(region).join()||
     outer.args.map(a=>a.name).join()!==entry.args.map(t=>t.name).join())
    throw SyntaxError("unverified generic flow through mutable storage");
  expose(index.binding,index.name);
  let provider:RecordScope|undefined;
  env.provide=(target,name)=>{
    if(target.owner===scope){
      if(target.name===item.name&&name===item.name)return;
      return parentType(ctx,scope,target,name);
    }
    env.imports.glob(name,target);
    return target.owner===provider?childSpec(scope,provider):parentType(ctx,scope,target,name);
  };
  const info=retainingInput(env,item,loop.retain,el=>{provider=el.owner;});
  if(!provider||info.b.owner!==provider)throw SyntaxError("invalid predicate element provider");
  const element=elementProjection(ctx,info.b,scope),record=retainedRecord(env,item,info,element);
  const choice=element.fields.get(loop.discriminant);
  if(!choice?.binding||choice.binding.kind!=="enum")throw SyntaxError("expected an enum in the predicate");
  const tags=variantMap(ctx,choice.binding);
  for(const [name,t] of element.needed){
    if(t.owner===scope){expose(t,name);continue;}
    if(t.owner!==tags.root.owner||!tags.declared.has(t.name)||t.name!==name)
      throw SyntaxError("unverified projected type "+name);
    env.imports.add(name,childSpec(scope,t.owner));
    env.imports.glob(name,t,t.name===tags.root.name);
  }
  const shell=["export type { "+[...names].join(", ")+" };","","export interface "+root.key+" {"];
  for(const [key,type] of container)shell.push("    "+key+": "+type.text+";");
  shell.push("}");
  const api=recordPieces(env,new Map<string,{source:string;ts:string}>([[b.name,{source:root.source,ts:shell.join("\n")}],[item.name,record]]));
  const portions:Portion[]=[{...api,scope,directory:true},{...holder,scope:storage.owner},
    {...element,scope:provider},{...tags,scope:choice.binding.owner}];
  return {portions,api,tags,element,holder,record,container,info};
}
