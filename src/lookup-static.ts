// Project only an immutable enum slice. Use the actual local macro_rules arm
// selected at the call site. Neither its other impls nor the defining module
// are complete translations.
import {basename,dirname} from "node:path";
import {sameBinding} from "./input-shapes";
import {parts} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import type {RecordBinding} from "./record-index";
import {shape} from "./record-repetitions";
import {itemEnd} from "./rust";
import {similarity} from "./similarity";
import {need} from "./traversal-model";

export function enumSlice(binding:RecordBinding,kind:RecordBinding,variants:Set<string>){
  const {owner,name}=binding,source=owner.source(),type=kind.name;
  need(binding.kind==="static"&&kind.kind==="enum"&&owner.local&&kind.owner.local&&
    dirname(owner.file)===dirname(kind.owner.file)&&sameBinding(owner.find([type]),kind),"enum slice import");
  const uses=source.uses.filter(row=>shape(row,"use crate::"+type+";"));
  need(uses.length===1,"expected enum reexport");
  const slices:string[][]=[];
  for(const {row,definition} of source.calls){
    const expansion=expandImports(importRules(definition.slice(4,-1),true),row.slice(3,-1));
    if(!expansion)continue;
    for(let i=0;i<expansion.length;){
      const end=itemEnd(expansion,i);
      need(end>i,"invalid macro output");
      if(expansion[i]==="pub"&&expansion[i+1]==="static"&&expansion[i+2]===name)slices.push(expansion.slice(i,end));
      i=end;
    }
  }
  const [d]=slices;
  need(slices.length===1&&shape(d.slice(0,11),"pub static "+name+": &["+type+"] = &[")&&
    shape(d.slice(-2),"];"),"expected expanded enum slice");
  const entries=parts(d.slice(11,-2)).map(row=>{
    const p=shape(row,type+"::@variant");
    need(p&&variants.has(p.variant),"unknown enum element");
    return type+"."+p.variant;
  });
  const path="./"+basename(kind.owner.file,".rs");
  const ts='// Projected static from a macro_rules expansion.\nimport { '+type+' } from "'+path+'";\n'+
    'export const '+name+': readonly '+type+'[] = ['+entries.join(", ")+',];\n';
  const rust=[...uses[0],...d].join(" ");
  need(entries.length&&similarity(rust,ts)>=.6,"projected static similarity");
  return {rust,ts};
}
