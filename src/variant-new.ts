// Associated functions constructing a record variant with one parameter
// and one fresh empty vector. Reads of the original tag table stay valid.
import {storageKind} from "./collection-types";
import {sameBinding} from "./input-shapes";
import {members} from "./receiver-types";
import {typeName,type Variant} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {shape} from "./record-repetitions";

export function vectorFactories(t:RecordBinding,lifetime:string,choices:Map<string,Variant>){
  const fns=new Map<string,{source:string;ts:string;parameter:string}>();
  for(const owner of new Set([t.owner,...t.owner.implementations(t.name)])){
    if(!sameBinding(owner.find([t.name]),t))continue;
    for(const d of owner.source().implementations){
      const open=d.row.indexOf("{",d.start),vars={name:t.name};
      if(!shape(d.row.slice(d.start,open),"impl<'@lt>@name<'@lt>",vars))continue;
      for(const method of members(d.row,open)){
        if(method.vis!=="pub")continue;
        const v=shape(method.row.slice(method.start),
          "fn @fn(@arg:@ty)->@name<'@lt>{@name::@variant{@arg,@list:ThinVec::new()}}",{...vars});
        if(!v||choices.has(v.fn)||v.fn==="__proto__")continue;
        const fields=choices.get(v.variant)?.fields,record=fields?.get(v.list);
        const vec=owner.find(["ThinVec"]),arg=t.owner.find([v.ty]);
        if(fields?.size!==2||fields.get(v.arg)?.type.join("")!==v.ty||
           !record||!shape(record.type,"ThinVec<@element>")||!vec||storageKind(vec)!=="ThinVec"||
           !sameBinding(t.owner.find(["ThinVec"]),vec)||!arg||!sameBinding(owner.find([v.ty]),arg))continue;
        if(fns.has(v.fn))throw SyntaxError("ambiguous variant constructor");
        fns.set(v.fn,{
          parameter:v.ty,source:d.row.slice(d.start,open+1).join(" ")+" "+method.row.join(" ")+" }",
          ts:"    "+typeName(v.fn)+"<"+lifetime+">("+typeName(v.arg)+": "+typeName(v.ty)+"): "+t.name+"<"+lifetime+"> {\n"+
             '        return { tag: "'+typeName(v.variant)+'", '+v.arg+", "+typeName(v.list)+": ThinVec.new() };\n    },",
        });
      }
    }
  }
  return fns;
}
