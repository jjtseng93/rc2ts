import {bind,inside} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {pathAt,recordFields,typeName,variants,type Field} from "./record-fields";
import type {Declaration} from "./record-index";
import {need} from "./traversal-model";

// Public resolver records carry data through phases that aren't yet
// translated. Preserve fields, lifetime-erased types and variant payloads.
function fieldType(row:Row,known:ReadonlySet<string>):string{
  if(row.join("")==="!")return "never";
  if(row[0]==="(")return "["+parts(inside(row,"(")).map(t=>fieldType(t,known)).join(",")+"]";
  const slice=bind(row,"&'tcx@@slice");
  if(slice)return "readonly "+fieldType(inside(slice.slice,"["),known)+"[]";
  const {path,end}=pathAt(row);
  if(path.length===2&&path[0]==="ast"&&["Crate","Item","AssocItem","ForeignItem"].includes(path[1])&&end===row.length)
    return path.join(".");
  need(path.length===1&&known.has(path[0]),"unresolved data field "+row.join(" "));
  const name=typeName(path[0]);
  if(end===row.length)return name;
  need(row[end]==="<"&&row.at(-1)===">","record field type");
  const body=row.slice(end+1,-1);
  if(body.join("")==="'tcx")return name;
  if(name==="SmallVec"){
    const args=bind(body,"[@@@element;@@length]");
    need(args&&/^\d+$/.test(args.length[0]),"inline array capacity");
    return name+"<"+fieldType(args.element,known)+">";
  }
  return name+"<"+parts(body).map(p=>fieldType(p,known)).join(",")+">";
}

function field(f:Field,known:ReadonlySet<string>,vis:string,defaults=false){
  need(f.vis===vis,"resolver field visibility");
  let text=f.name+":"+fieldType(f.type,known);
  if(f.initial){
    need(defaults,"unexpected field default");
    if(f.initial.join("")==="false"&&f.type.join("")==="bool")text+="=false";
    else{
      need(f.type[0]==="NodeMap"&&f.initial.join("")==="Default::default()","unsupported resolver field default");
      text+="=new Map()";
    }
  }
  return text;
}

export function defaultFields(row:Row,known:ReadonlySet<string>){
  const members=recordFields(inside(row)),defaults:string[]=[];
  for(const f of members.values()){
    if(f.initial)defaults.push("    "+field(f,known,"pub",true));
    else need((f.name==="id"&&f.type.join("")==="NodeId"||f.name==="def_id"&&f.type.join("")==="LocalDefId")&&
      f.vis==="pub","missing resolver default");
  }
  need(members.get("id")&&!members.get("id")!.initial&&members.get("def_id")&&!members.get("def_id")!.initial,"owner keys");
  for(const [k,v] of [["label_res_map","NodeId"],["lifetimes_res_map","LifetimeRes"],
    ["extra_lifetime_params_map","Vec<(Ident,NodeId,MissingLifetimeKind)>"]])
    need(members.get(k)?.type.join("")==="NodeMap<"+v+">","lookup map "+k);
  return defaults.join("\n");
}

export function resolutionData(d:Declaration,known:ReadonlySet<string>){
  const t=d.row.slice(d.start),name=typeName(t[1]);
  need(d.vis==="pub","private data type");
  if(t[0]==="type"){
    need(t[2]==="="&&t.at(-1)===";","resolver alias");
    return "export type "+name+"="+fieldType(t.slice(3,-1),known);
  }
  const body=inside(t.slice(t[2]==="<"&&t.slice(2,6).join("")==="<'tcx>"?6:2));
  if(t[0]==="struct"){
    const members=[...recordFields(body).values()].map(f=>"    "+field(f,known,"pub")+",");
    return "export interface "+name+" {\n"+members.join("\n")+"\n}";
  }
  need(t[0]==="enum","resolver data declaration");
  const rows=[...variants(body).values()].map(v=>{
    const fields=['tag:"'+v.name+'"'];
    if(v.tuple){
      need(v.tuple.length===1,"single variant payload");
      fields.push("value:"+fieldType(v.tuple[0],known));
    }
    if(v.fields)for(const f of v.fields.values()){
      need(f.name!=="tag","reserved discriminant");
      fields.push(field(f,known,""));
    }
    return "    |{"+fields.join(",")+"}";
  });
  const byValue=d.attrs.some(attr=>attr[0]==="derive"&&attr.includes("Copy"));
  return "export type "+name+"="+(byValue?"Readonly<":"")+"\n"+rows.join("\n")+(byValue?"\n>":"");
}
