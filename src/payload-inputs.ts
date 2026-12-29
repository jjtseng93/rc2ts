import {pairedSpan,recursiveChoiceHeader} from "./recursive-choices";
import {tupleExports} from "./tuple-exports";
// Project every declared payload, including the fields ignored by a pattern.
// Constructor ordinals always come from the configured enum, never arm order.
import {parametersAt,parts,type Row} from "./item-syntax";
import {typeName,pathAt,structure,variants,type Variant} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {decl,formals,scalar,types} from "./receiver-types";
import {metadataAttribute} from "./item-attributes";
import {ProjectionImports} from "./projection-imports";
import {collections,storageKind} from "./collection-types";
import {id} from "./receiver-inputs";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {TraitProjections} from "./trait-projections";
import {setHeader} from "./payload-set-calls";

export type PayloadCase=Variant&{tag:number};
export function payloadCases(b:RecordBinding){
  const d=decl(b),g=formals(b);
  if(b.kind!=="enum"||!b.owner.local||d.vis!=="pub"||g.params.length||d.row[g.end]!=="{"||
     groupEnd(d.row,g.end)!==d.row.length||d.attrs.some(a=>a[0]!=="derive"&&!metadataAttribute(a)))
    throw SyntaxError("unavailable payload declaration "+b.name);
  const entries=variants(d.row.slice(g.end+1,-1)),cases=new Map<string,PayloadCase>();
  for(const v of entries.values()){
    if(v.name==="constructor"||v.tuple&&(!v.tuple.length||v.tuple.length>2)||
       v.fields&&[...v.fields.values()].some(f=>f.initial||f.vis))
      throw SyntaxError("unsupported payload "+v.name);
    cases.set(v.name,{...v,tag:cases.size});
  }
  return cases;
}

// A previously opaque payload may acquire a complete provider. Reuse its
// exported type only when the public named fields and their types agree.
function completeField(b:RecordBinding,source:string){
  const lines=source.split("\n").filter(line=>!line.trimStart().startsWith("//"));
  if(b.kind==="enum")return lines.includes("export enum "+b.name+" {");
  if(b.kind!=="struct")return false;
  const d=decl(b),fields=structure(d);
  const start=lines.indexOf("export interface "+b.name+" {");
  if(!fields?.size||d.vis!=="pub"||start<0||lines[start+fields.size+1]!=="}")return false;
  return [...fields.values()].every((field,i)=>field.vis==="pub"&&!field.initial&&
    lines[start+i+1].replace(/\s/g,"")===field.name+":"+field.type.join("")+",");
}

export function payloadProjection(ctx:RecordIndex,root:RecordBinding,cases:Map<string,PayloadCase>,
                                  observed:Set<string>,receivers:Map<number,number>,local?:string){
  const scope=root.owner,imports=new ProjectionImports(ctx,scope),name=typeName(root.name);
  const cls=name+"Variants";
  // Some tuple variants carry a locally declared option-like enum and
  // its source span. Reuse the same verified constructors as the parser
  // rather than making parsed values opaque at the method boundary.
  const linked=new Map<string,string>();
  for(const c of cases.values()){
    if(!local||c.tuple?.length!==2||c.tuple.some(r=>r.length!==1)||c.tuple[1][0]!=="Span")continue;
    const b=scope.find(c.tuple[0]),input=scope.find(c.tuple[1]),owner=ctx.scope.find([local]);
    if(!b||b.owner!==scope||b.kind!=="enum"||!owner||!input||input.kind!=="struct")continue;
    const d=decl(b);
    if(!d.row.includes("Option")||!d.row.includes(input.name)||!d.row.includes("Symbol"))continue;
    const graph=new TraitProjections(ctx);
    graph.importedEnum(owner,root,input);
    const dep=graph.lookup(b);
    if(dep.model?.layout!=="tagged")throw SyntaxError("non-tagged parser input "+b.name);
    graph.publish();
    linked.set(b.name,dep.spec);
  }
  function render(row:Row):string{
    const first=row[0];
    if(first==="("&&groupEnd(row,0)===row.length){
      const pair=parts(row.slice(1,-1)),fields=pair.map(render);
      if(pair.length===2&&pair[0].length===1&&pair[1].length===1&&pair[1][0]==="Span"){
        const span=pairedSpan(ctx,scope.find(pair[0]),scope.find(pair[1]));
        if(span)fields[1]=span;
      }
      if(fields.length===1&&row.at(-2)!==",")return fields[0];
      return "["+fields.join(", ")+"]";
    }
    if(row.length===1&&scalar(first)&&scope.primitive(first))return imports.compat(first);
    const {path,end}=pathAt(row),g=parametersAt(row,end);
    if(g.end!==row.length||path.length!==1||first===cls||first===name)
      throw SyntaxError("unsupported payload type "+row.join(" "));
    const args=g.params.map(render);
    if(["Option","Box","Vec"].includes(first)&&scope.prelude(first)&&args.length===1)
      return imports.compat(first)+types(args);
    const b=scope.find(path);
    if(!b||!["struct","enum","type"].includes(b.kind))throw SyntaxError("unknown payload type "+first);
    if(!b.owner.local){
      const storage=storageKind(b);
      if(storage!=="ThinVec"||args.length!==1)throw SyntaxError("unsupported external payload "+first);
      return imports.field(path,b,{spec:collections,name:storage})+types(args);
    }
    if(args.length||!b.indexType&&formals(b).params.length)throw SyntaxError("unbound payload "+first);
    const projected=observed.has(id(b))?"type:"+id(b)+"::@input":undefined;
    const source=projected?undefined:ctx.load(b.owner);
    // Resolve a named interface through the original field import when a
    // payload enum needs a distinct Value alias. typeImport validates the
    // whole provider (record, nested enum and payload layout).
    if(source?.includes("export interface "+b.name+" {")&&source.includes("export const impl = (self: ")&&!completeField(b,source))
      return imports.field(path,b);
    if(source!==undefined&&!completeField(b,source)){
      const header=setHeader(b)??recursiveChoiceHeader(b),tuple=b.kind==="struct"&&tupleExports(b.owner,b.name);
      const headers=header?[header]:tuple&&!tuple.lifetimes?tuple.headers:undefined;
      if(!headers?.every(h=>ctx.recordExport?.(b.owner,b.name,h)))throw SyntaxError("unverified field export "+first);
    }
    const spec=projected??linked.get(first)??(source?ctx.link(b.owner):undefined);
    return imports.field(path,b,spec?{spec,name:b.name}:undefined);
  }
  // A class instance gives native Bun a stable layout even for large sets
  // of constructors. The public table stays read-only and calls keep E.V().
  const lines=["class "+cls+" {"];
  for(const v of cases.values()){
    if(!v.tuple&&!v.fields){
      lines.push("    readonly "+v.name+" = "+v.tag+";");
      continue;
    }
    const args=v.fields?["{ "+[...v.fields].map(([k,f])=>k+": "+render(f.type)).join(", ")+" }"]:
      v.tuple!.map(render);
    const receiver=receivers.get(v.tag);
    if(receiver!==undefined){
      const params=args.map((type,i)=>"v"+i+": "+type);
      const fields=args.length===1?"v0, v1: undefined":"v0, v1";
      lines.push("    "+v.name+" = ("+params.join(", ")+") => ({ tag: "+v.tag+", "+fields+", input: v"+receiver+" } as const);");
    }else{
      const factory=args.length===2?imports.add("pair","@rc2ts/compat","taggedPair"):
        imports.add("tag","@rc2ts/compat","variant");
      lines.push("    "+v.name+" = "+factory+"("+v.tag+")"+types(args)+";");
    }
  }
  lines.push("}","export const "+name+": Readonly<"+cls+"> = new "+cls+"();",
    "export type "+name+" = "+imports.compat("Variant")+"<"+cls+">;");
  const {lines:uses,code}=imports.render();
  const source=[...uses,decl(root).row.join(" ")].join("\n");
  const ts=[...code,"",...lines,""].join("\n");
  checkSimilarity(id(root),source,ts);
  return {source,ts};
}
