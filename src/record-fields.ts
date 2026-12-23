import {metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {attributes,type Declaration} from "./record-index";
import {groupEnd,identifierName,identifierToken,tsName} from "./rust";
import {visibility,type Visibility} from "./use";

export type Field={name:string;type:Row;vis:Visibility;initial?:Row};
export type Variant={name:string;tuple?:Row[];fields?:Map<string,Field>};

export function memberName(word:string){
  const name=identifierName(word);
  if(!identifierToken(name)||name==="__proto__"||name==="_")throw SyntaxError("invalid record member "+word);
  return name;
}
export function typeName(word:string){
  const name=memberName(word);
  if(tsName(name)!==name)throw SyntaxError("reserved record type "+word);
  return name;
}
export function pathAt(row:Row,start=0){
  let i=start;
  const path:Row=[];
  if(row[i]==="::"){path.push("");i++;}
  // Only an expanded macro path can start with the hygienic crate token.
  while(identifierToken(row[i])||i===start&&row[i]?.startsWith("$crate:")){
    path.push(identifierName(row[i++]));
    if(row[i]!=="::"||!identifierToken(row[i+1]))break;
    i++;
  }
  if(!path.at(-1))throw SyntaxError("expected path "+row.slice(start,start+4).join(" "));
  return {path,end:i};
}

export function recordFields(body:Row,extra?:(attr:Row)=>boolean){
  const fields=new Map<string,Field>();
  for(const part of parts(body)){
    const {attrs,end}=attributes(part);
    for(const attr of attrs)if(!extra?.(attr)&&!metadataAttribute(attr,"member")&&!["serde","rustc_lint_opt_deny_field_access"].includes(attr[0]))
      throw SyntaxError("unsupported record field attribute "+attr[0]);
    const {scope:vis,end:i}=visibility(part,end);
    const name=memberName(part[i]);
    if(part[i+1]!==":"||fields.has(name))throw SyntaxError("invalid record field "+name);
    const eq=part.indexOf("=",i+2);
    const type=part.slice(i+2,eq<0?undefined:eq);
    const initial=eq<0?undefined:part.slice(eq+1);
    if(!type.length||initial?.length===0)throw SyntaxError("missing field type or default "+name);
    fields.set(name,{name,vis,type,initial});
  }
  return fields;
}

export function structure(decl:Declaration){
  const {row,start}=decl;
  if(row[start]!=="struct"||row[start+2]!=="{"||groupEnd(row,start+2)!==row.length)return;
  return recordFields(row.slice(start+3,-1));
}
export function variants(body:Row,extra?:(attr:Row)=>boolean){
  const result=new Map<string,Variant>();
  for(const entry of parts(body)){
    const {attrs,end}=attributes(entry);
    for(const attr of attrs)if(!extra?.(attr)&&!metadataAttribute(attr,"member")&&!["default","serde"].includes(attr[0]))
      throw SyntaxError("unsupported variant attribute "+attr[0]);
    const name=memberName(entry[end]);
    if(result.has(name))throw SyntaxError("duplicate variant "+name);
    const variant:Variant={name};
    if(entry.length!==end+1){
      const open=entry[end+1];
      if((open!=="("&&open!=="{")||groupEnd(entry,end+1)!==entry.length)
        throw SyntaxError("unsupported discriminant "+name);
      const fields=entry.slice(end+2,-1);
      if(open==="(")variant.tuple=parts(fields);
      else variant.fields=recordFields(fields,extra);
    }
    result.set(name,variant);
  }
  if(!result.size)throw SyntaxError("uninhabited enum");
  return result;
}
