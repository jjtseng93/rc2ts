// Public data exchanged by parsers. Derives aren't used for construction or
// pattern matching. Recursive enum cases explicitly declare their payload.
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName,structure,typeName,variants,type Field} from "./record-fields";
import type {Declaration,RecordBinding,RecordIndex} from "./record-index";
import {projectionUses,type Projection} from "./record-projection";
import {thinVector} from "./trait-constants";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export function choiceData(items:Map<string,Declaration>,entries:Row,imports:string){
  const source:Row=[],chunks=[imports],names=new Set(entries);
  const type=(r:Row):string=>{
    if(r[0]==="("&&groupEnd(r,0)===r.length)return "["+parts(r.slice(1,-1)).map(type).join(", ")+"]";
    if(r.length===1){
      need(names.has(r[0])||["Span","Symbol","bool"].includes(r[0]),"unknown data field "+r[0]);
      return r[0];
    }
    need(r[1]==="<"&&r.at(-1)===">"&&["Option","ThinVec","Box"].includes(r[0]),"unsupported data type "+r.join(""));
    return r[0]+"<"+type(r.slice(2,-1))+">";
  };
  const fields=(f:Map<string,Field>,pub=false)=>[...f.values()].map(p=>{
    need(!p.initial&&!!p.vis===pub,"unexpected data field");
    return memberName(p.name)+": "+type(p.type);
  });
  for(const name of names){
    const d=items.get(typeName(name));need(d&&d.vis&&d.attrs.every(a=>a[0]==="derive"&&
      parts(a.slice(2,-1)).every(t=>t.length===1&&["Clone","Copy","Default","Debug","StableHash","Encodable","Decodable","PrintAttribute"].includes(t[0]))),"unverified record "+name);
    source.push(d.row.join(" "));
    const props=structure(d);
    if(props){
      chunks.push("export interface "+name+" {\n"+indent(fields(props,true).join(",\n"))+"\n}");
      continue;
    }
    const row=d.row.slice(d.start);
    need(row[0]==="enum"&&row[2]==="{"&&groupEnd(row,2)===row.length,"enum body");
    const cases=variants(row.slice(3,-1));
    if([...cases.values()].every(v=>!v.tuple&&!v.fields)){
      chunks.push("export enum "+name+" { "+[...cases.keys()].join(", ")+" }");
      continue;
    }
    const values:Row=[];
    for(const v of cases.values()){
      need(!v.tuple||v.tuple.length===1,"unsupported data payload");
      const t=v.tuple?type(v.tuple[0]):v.fields?"{ "+fields(v.fields).join(", ")+" }":"";
      values.push(t?"{ "+v.name+": "+t+" }":JSON.stringify(v.name));
    }
    chunks.push("export type "+name+" =\n    | "+values.join("\n    | ")+";");
  }
  return {source:source.join("\n"),ts:chunks.join("\n\n")+"\n"};
}

// Follow type references from a boxed input to its closed family of data
// declarations. The only operations exposed are public fields and cases.
export function choiceFamily(ctx:RecordIndex,root:RecordBinding):Projection{
  const scope=root.owner,{items}=scope.source(),required=new Set([root.name]);
  const visit=(t:Row)=>{
    if(t[0]==="("&&groupEnd(t,0)===t.length){for(const p of parts(t.slice(1,-1)))visit(p);return;}
    const [name]=t;
    if(t[1]==="<"&&t.at(-1)===">"){
      need(name==="ThinVec"?thinVector(scope.find([name])):["Option","Box"].includes(name)&&scope.prelude(name),"unverified container");
      visit(t.slice(2,-1));return;
    }
    need(t.length===1,"invalid record type");
    if(name==="bool"&&scope.primitive(name)||name==="Symbol"||name==="Span")return;
    const b=scope.find(t);
    need(b?.owner===scope&&b.name===name&&["enum","struct"].includes(b.kind),"unsupported choice dependency "+name);
    required.add(name);
  };
  for(const id of required){
    const d=items.get(id);need(d?.vis==="pub","non-public record "+id);
    const fields=structure(d);
    if(fields)for(const f of fields.values())visit(f.type);
    else for(const v of variants(d.row.slice(d.start+3,-1)).values()){
      for(const t of v.tuple??[])visit(t);
      for(const f of v.fields?.values()??[])visit(f.type);
    }
  }
  const span=scope.find(["Span"]),sym=scope.find(["Symbol"]);
  need(span?.kind==="struct"&&span.owner.id.split("::")[0]==="rustc_span"&&sym?.symbolType,"expected interned symbols and spans");
  const spec=scope.id.replaceAll("::","/"),imports=new Map(["Span","Symbol","ThinVec"].map(id=>[id,{id,value:false}]));
  const {order,lines}=projectionUses(scope,imports);
  need(order.length===3,"data import mismatch");
  const route=ctx.typeImport(scope,["rustc_span","Span"],true);
  need(ctx.typeImport(scope,["rustc_span","Symbol"],true)===route,"span and symbol imports");
  const data=choiceData(items,[...items.keys()].filter(n=>required.has(n)),
    'import type { Span, Symbol } from '+JSON.stringify(route)+';\nimport type { ThinVec } from "@rc2ts/collections";\nimport type { bool, Box, Option } from "@rc2ts/compat";');
  return {scope,key:root.name+".records",spec,ts:data.ts,source:[...lines,data.source].join("\n"),reexports:new Set()};
}
