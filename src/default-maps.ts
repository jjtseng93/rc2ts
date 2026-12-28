// Default for public records of ordered Symbol -> ID tables and their
// unordered reverse maps. Verify the selected alias expansions first.
import {implementationItems} from "./associated-impl-syntax";
import {indexMapAlias} from "./host-inputs";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {recordFields,typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

export function idMap(owner:RecordScope,key:string,map:string){
  const path=["rustc_data_structures","define_id_collections"],macro=owner.macro(path);
  need(macro?.owner.id==="rustc_data_structures::fx","ID map macro");
  const row=owner.source().tokens;
  for(let i=0;i<row.length;i++){
    if(row[i]!==path[0]||row[i+1]!=="::"||row[i+2]!==path[1]||row[i+3]!=="!"||row[i+4]!=="(")continue;
    const args=row.slice(i+5,groupEnd(row,i+4)-1);
    if(!shape(args,map+",@set,@entry,"+key))continue;
    const expanded=owner.expand(path,args),root="$crate:rustc_data_structures";
    need(expanded&&expanded[7]===root&&shape(expanded.slice(0,expanded.indexOf(";")+1).map(t=>t===root?"crate":t),
      "pub type "+map+"<@v> = crate::unord::UnordMap<"+key+",@v>;"),"unordered map alias");
    return;
  }
  throw SyntaxError("missing ID map alias");
}

export function defaultTables(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!tokens.includes("Default")||!tokens.includes("FxIndexMap")||!tokens.includes("DefIdMap"))return;
  const plan=implementationItems(tokens,["struct"],false);
  if(!plan||!plan.items.length)return;
  const ctx=resolve.recordIndex(),scope=ctx.scope,{items,groups,notes}=plan;
  const aliases=new Map<string,RecordScope>(),available=new Set<string>(),derives=new Set<string>();
  let symbol="",def="",ordered="",reverse="";
  for(const u of groups.flat()){
    const n=typeName(u.local),b=scope.find(u.path);
    need(!u.glob&&!u.selfImport&&u.path.at(-1)===n&&!available.has(n),"map import");
    available.add(n);
    if(n==="StableHash"&&resolve.isDerive?.(n,[])){derives.add(n);continue;}
    need(b&&b.name===n&&sameBinding(scope.find([n]),b),"resolved map alias");
    if(b.symbolType)symbol=n;
    else if(b.name==="FxIndexMap"&&indexMapAlias(b)){ordered=n;aliases.set(n,b.owner);}
    else if(b.owner.id==="rustc_span::def_id"&&n==="DefId"&&b.kind==="struct"){def=n;aliases.set(n,b.owner);}
    else if(b.owner.id==="rustc_span::def_id"&&b.kind==="type"){reverse=n;aliases.set(n,b.owner);}
    else throw SyntaxError("unrecognized map input");
  }
  const owner=aliases.get(def);
  need(owner&&ordered&&symbol&&reverse&&owner===aliases.get(reverse)&&scope.prelude("Default"),"map inputs");
  signature(owner,"pub struct DefId {pub index: DefIndex,pub krate: CrateNum,}");
  need(owner.find(["DefIndex"])?.indexType&&owner.find(["CrateNum"])?.indexType,"ID components");
  idMap(owner,def,reverse);
  const body:Row=[],used=new Set<string>();
  const comment=(a:Row)=>attributeComment(["#","[",...a,"]"]);
  for(const {d,at} of items){
    const key=typeName(d.row[d.start+1]);
    need(d.vis==="pub"&&d.row[d.start+2]==="{"&&d.attrs.every(a=>a[0]==="derive"&&a[1]==="("),"default record");
    const methods=d.attrs.flatMap(a=>parts(a.slice(2,-1)).map(p=>p.join(" ")));
    need(methods.includes("Default")&&methods.every(n=>
      (["Debug","Default"].includes(n)&&scope.prelude(n))||derives.has(n)),"record derives");
    for(const n of methods)used.add(n);
    body.push(...notes(at+1),...d.attrs.map(comment),"export class "+key+" {");
    const contents=d.row.slice(d.start+3,-1),fields=recordFields(contents,a=>!!shape(a,"stable_hash(ignore)"));
    for(const [i,part] of parts(contents).entries()){
      const field=[...fields.values()][i],attrs=attributes(part).attrs;
      need(field.vis==="pub"&&!field.initial&&field.name!=="constructor"&&
        attrs.every(a=>methods.includes("StableHash")&&shape(a,"stable_hash(ignore)")),"public map field");
      let expr;
      if(shape(field.type,ordered+"<"+symbol+","+def+">"))expr=ordered+"<"+symbol+", "+def+">";
      else if(shape(field.type,reverse+"<"+symbol+">"))expr=reverse+"<"+symbol+">";
      else throw SyntaxError("unverified default for field");
      used.add(field.type[0]);
      body.push(...attrs.map(a=>"    "+comment(a)),"    public "+typeName(field.name)+" = new "+expr+"();");
    }
    body.push("}","");
  }
  need(used.has(ordered)&&used.has(reverse)&&[...derives].every(d=>used.has(d)),"unused dependencies");
  const imports=resolve({uses:groups.flat().filter(u=>!aliases.has(u.local)),modules:[],derives,
    runtimeGroup:groups.some(g=>g.length>1&&g.every(u=>aliases.has(u.local))),typeUses:new Map([[symbol,new Set([0])]])},[]);
  const lines=groups.map(group=>{
    const names=group.map(u=>u.local),dep=aliases.get(names[0]);
    if(!dep){
      const line=imports.find(line=>line.startsWith("import type { "+names.join(", ")+" } from "));
      need(line,"type-only dependency");
      return names.every(n=>derives.has(n))?line.replace("import type ","import "):line;
    }
    need(names.every(n=>aliases.get(n)===dep),"map group");
    const members=names.join(", "),spec=dep.id+"::{"+members+"}";
    const api=names.map(n=>n===def?"type "+n:n===ordered?"SymbolIdMap as "+n:"DefIdMap"+(n==="DefIdMap"?"":" as "+n));
    const path=ctx.provide(dep,names.join("_")+"_tables",'export { '+api.join(", ")+' } from "@rc2ts/collections";\n',spec);
    return 'import { '+members+' } from "'+path+'";';
  });
  return [...lines,"",...body,...notes(Infinity)].join("\n");
}
