// Keep the encoder's enum and its payload types in the source module.
// Build the JS constructors and the tag-to-field layout from those variants.
import {inside,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {variants,typeName} from "./record-fields";
import {need} from "./traversal-model";

export function encodingEnum(a:Captures){
  const name=typeName(a.DiscType[0]),rows=variants(inside(a.payload));
  const tag=typeName(name+"Tag");
  const cases=["Int","Float","Bool","Char","Pointer","Array","Vector","EnumLikeInt","AdtName","Opaque","Void"];
  const keys=cases.map(x=>a["d"+x][0]);
  distinct(keys);
  need(keys.length===rows.size,"unmatched type encoding variants");
  const fields:string[]=[],values:string[]=[],project:string[]=[];
  for(const [k,v] of rows){
    const role=cases[keys.indexOf(k)];
    need(role&&typeName(k)===k,"unknown encoded variant");
    let form:string;
    if(role==="Float"||role==="AdtName"){
      const numeric=role==="Float",slot=numeric?"f":"name";
      need(v.tuple?.length===1&&v.tuple[0].join("")===(numeric?"ty::FloatTy":"String"),"typed encoding payload");
      form=numeric?"ty.FloatTy":"string";
      values.push(`    ${k}(data:${form}){return {tag:${tag}.${k},${slot}:data} as const}`);
      project.push(`K extends "${k}"?{${slot}:T[K]}:`);
    }else if(role==="Array"||role==="Vector"){
      const array=role==="Array",slot=array?"elem":"bytes";
      need(v.fields?.size===1&&v.fields.get(slot)?.type.join("")===(array?"Ty<'"+a.lt[0]+">":"u64"),"named encoding payload");
      form=`{${slot}:${array?"Ty":"u64"}}`;
      values.push(`    ${k}(data:${form}){return {tag:${tag}.${k},${slot}:data.${slot}} as const}`);
    }else{
      need(!v.fields&&!v.tuple,"unexpected data on simple encoding variant");
      form="void";
      values.push(`    ${k}:{tag:${tag}.${k}}`);
    }
    fields.push(`    ${k}:${form}`);
  }
  const api=`export enum ${tag} {${[...rows.keys()].join(",")}}
export type Enum<T extends Record<keyof typeof ${tag},unknown>>={ [K in keyof typeof ${tag}]:
    T[K] extends void ? {tag:(typeof ${tag})[K]}:{tag:(typeof ${tag})[K]}&(${project.join("")}T[K])
}[keyof typeof ${tag}]
export const ${name}={
${values.join(",\n")}
} as const`;
  return {api,tag,declaration:(notes:(level:number,...ts:string[])=>string)=>`type ${name}=Enum<{
${fields.map((line,i)=>notes(4,[...rows.keys()][i])+line).join("\n")}
}>`};
}
