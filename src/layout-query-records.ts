import type {Entry} from "./associated-impl-syntax";
import {inside,read} from "./choice-head";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {memberName,pathAt,recordFields,typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {need} from "./traversal-model";

type Params=Map<string,number>;
const name=(e:Entry)=>typeName(e.d.row[e.d.start+1]);
const generic=(e:Entry)=>e.d.row[e.d.start+2]==="<";
export function layoutTypes(items:Entry[],index?:string){
  const env:Params=new Map([
    ...["bool","FieldIdx","VariantIdx","PackCoroutineLayout","Span","Symbol","ErrorGuaranteed","DefId",
      "SourceInfo","ConstValue","ty.RegionVid"].map(k=>[k,0] as const),
    ["IndexVec",2],["BitMatrix",2],["Option",1],["Ty",1],
  ]);
  if(index)env.set(index,0);
  for(const e of items){
    if(e.kind!=="struct"&&e.kind!=="enum")continue;
    const id=name(e);
    need(e.d.vis==="pub"&&!env.has(id),"unique layout declaration");
    env.set(id,generic(e)?1:0);
  }
  return env;
}

function type(t:Row,env:Params):string{
  if(t[0]==="&"){
    need(t.slice(0,3).join("")==="&'tcx","borrowed layout data");
    return "readonly "+type(inside(t.slice(3),"["),env)+"[]";
  }
  if(t[0]==="(")return "["+parts(inside(t,"(")).map(p=>type(p,env)).join(", ")+"]";
  const {path,end}=pathAt(t),key=path.join("."),arity=env.get(key);
  need(arity!==undefined,"layout type "+key);
  if(!arity){need(end===t.length,"unexpected generic arguments");return key;}
  need(t[end]==="<"&&t.at(-1)===">","generic "+key);
  const args=parts(t.slice(end+1,-1));
  need(args.length===arity,"arity "+key);
  if(arity===1&&key!=="Option"&&key!=="Vec"&&key!=="Box"){
    need(args[0].join("")==="'tcx","layout lifetime");
    return key+"<$tcx>";
  }
  return key+"<"+args.map(p=>type(p,env)).join(", ")+">";
}
function fields(row:Row){
  const {attrs,end}=attributes(row);
  need(!attrs.length||attrs.length===1&&attrs[0].join("")==="visitable(ignore)"||attrs.length===2&&attrs[0].join("")==="type_foldable(identity)"&&
    attrs[1].join("")==="type_visitable(ignore)","field annotations");
  return row.slice(end);
}
function header(e:Entry){
  const id=name(e),params=generic(e)?"<$tcx>":"",d=e.d;
  const body=inside(read(d.row.slice(d.start),"@kind @name"+(params?"<'tcx>":"")+"@@body").body);
  const notes=d.attrs.map(a=>{
    const derives=parts(inside(read(a,"derive@@traits").traits,"("));
    need(derives.every(t=>t.length===1&&["Clone","Copy","Debug","Eq","PartialEq","Hash","Default","StableHash",
      "Encodable","Decodable","Walkable","TyEncodable","TyDecodable","TypeFoldable","TypeVisitable"].includes(t[0])),"layout derive");
    return attributeComment(["#","[",...a,"]"]);
  });
  return {id,params,body,notes};
}

export function layoutRecord(e:Entry,env:Params,comments:(n:number)=>Row){
  const {id,params,body,notes}=header(e);
  const defaults=e.d.attrs.some(a=>a.includes("Default")),members=new Map<string,string>();
  const lines=[...comments(e.at+1),...notes,`export ${defaults?"class":"interface"} ${id}${params} {`];
  let at=e.at+e.d.row.indexOf("{")+1;
  for(const part of parts(body)){
    const h=read(fields(part),"pub @field:@@@ty"),key=memberName(h.field[0]),ty=type(h.ty,env);
    need(!members.has(key),"unique layout field");
    members.set(key,ty);
    let initial=",";
    if(defaults){
      need(ty==="bool"||ty.startsWith("Option<"),"verified default");
      initial=ty==="bool"?" = false;":" = null;";
    }
    lines.push(...comments(at+1).map(c=>"    "+c),`    ${key}: ${ty}${initial}`);
    at+=part.length+1;
  }
  return {id,members,code:[...lines,"}"].join("\n")};
}

// A now-complete provider of a lifetime-indexed record must supply the
// actual interface, including the borrowed slices and every tuple field.
// Regenerate the declaration with the same type renderer as the provider.
export function layoutInterface(owner:RecordScope,id:string){
  const d=owner.source().items.get(id);
  if(!d||d.vis!=="pub"||d.row[d.start]!=="struct"||d.row.slice(d.start+2,d.start+7).join("")!=="<'tcx>{")return;
  try{
    const entry={d,at:0,kind:"struct"};
    const env=layoutTypes([entry]);
    const {code}=layoutRecord(entry,env,()=>[]);
    return code.split("\n").filter(line=>!line.startsWith("//")).join("\n");
  }catch{return;}
}

export function layoutEnum(e:Entry,env:Params,comments:(n:number)=>Row){
  const {id,params,body,notes}=header(e),cases=parts(body);
  const plain=cases.every(p=>p.length===1);
  const lines=[...comments(e.at+1),...notes,plain?`export enum ${id} {`:`export type ${id}${params} = Variant<{`];
  const methods:Row=[],names=new Set<string>();
  let at=e.at+e.d.row.indexOf("{")+1;
  for(const row of cases){
    const key=typeName(row[0]);
    need(!names.has(key),"unique layout tag");
    names.add(key);
    lines.push(...comments(at+1).map(c=>"    "+c));
    if(plain)lines.push("    "+key+",");
    else if(row[1]==="{"){
      const fields=recordFields(inside(row.slice(1)));
      const text=Array.from(fields,([k,f])=>{
        need(!f.vis&&!f.initial,"record payload");
        return typeName(k)+": "+type(f.type,env);
      }).join("; ");
      lines.push(`    ${key}: {${text}},`);
      methods.push(`    ${key}${params}(data: {${text}}): source.${id}${params} { return {tag:"${key}", data} },`);
    }else{
      const types=row.length===1?[]:parts(inside(row.slice(1),"(")).map(t=>type(fields(t),env));
      const args=types.map((_,j)=>"a"+j);
      lines.push(`    ${key}: [${types.join(", ")}],`);
      methods.push(`    ${key}${params}(${types.map((t,i)=>args[i]+": "+t).join(", ")}): source.${id}${params} { return {tag:"${key}", data:[${args.join(", ")}]} },`);
    }
    at+=row.length+1;
  }
  if(plain)lines.push("}");
  else lines.push("}>",`export const ${id} = make.${id}`);
  return {id,code:lines.join("\n"),api:plain?"":`export const ${id} = {\n${methods.join("\n")}\n}`};
}
