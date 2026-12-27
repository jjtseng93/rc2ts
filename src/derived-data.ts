import {derivedMaps} from "./derived-maps";
import {derivedZips} from "./derived-zips";
// Generic data with a marker Eq impl. A class is the constructor table
// bound to one generic context. Its values use the same per-variant keys
// and ordinal constants as tupleConstructors in generic-tuple.ts.
import {implementationItems} from "./associated-impl-syntax";
import {derivedBindings} from "./derived-bindings";
import {attributeComment} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {decl,members,method,types} from "./receiver-types";
import {recordFields,typeName,variants,type Field} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import type {ResolveUse} from "./use";

function render(plan:NonNullable<ReturnType<typeof implementationItems>>,ctx:RecordIndex,resolve:ResolveUse,source:string){
  const {scope}=ctx,{items,groups,notes}=plan;
  const locals=new Map<string,RecordBinding>(),partialEq=new Set<string>();
  for(const {d,kind} of items){
    if(kind==="impl")continue;
    const name=typeName(d.row[d.start+1]),b=scope.find([name]);
    if(d.vis!=="pub"||!b||b.kind!==kind||b.owner!==scope||locals.has(name)||
       decl(b).row.join(" ")!==d.row.join(" "))throw SyntaxError("unverified data declaration "+name);
    locals.set(name,b);
  }
  const env=derivedBindings(ctx,resolve,groups,locals);
  const head=notes(items[0].at),lines:Row=[];
  let equality=false,single=locals.size===1&&[...locals.values()][0].kind==="enum";
  const constructors:Row=[],short=new Map<number,string>();
  const records=new Map<string,Map<string,Field>>(),inherentOwners=new Set<string>();
  for(const {at,d:{row,start,attrs,vis},kind} of items){
    const g=parametersAt(row,start+(kind==="impl"?1:2)),i=g.end;
    const inherent=kind==="impl"&&row[i]!=="Eq";
    const {header,type,requires,vars,bounds}=env.generic(g.params,kind==="type",kind==="impl",inherent);
    const comments=(j:number)=>notes(at+j).map(t=>"    "+t);
    lines.push(...notes(at+i));
    if(inherent){
      const target=parametersAt(row,i+1),fields=records.get(row[i]);
      if(!fields||attrs.length||vis||target.params.length!==vars.size||
         !target.params.every((p,j)=>p.length===1&&p[0]===[...vars][j]))
        throw SyntaxError("unverified data accessor");
      const self=type(row.slice(i,target.end));
      if(inherentOwners.has(row[i]))throw SyntaxError("multiple inherent blocks");
      inherentOwners.add(row[i]);
      const methods=new Set<string>();
      lines.push("export const "+row[i]+" = {");
      for(const f of members(row,target.end)){
        const m=method(f),field=m?.body?.[2],ty=field&&fields.get(field)?.type;
        if(!m||f.vis!=="pub"||f.attrs.length||f.row[f.start]!=="fn"||m.receiver!=="value"||
           m.generics.length||m.predicates.length||!field||!ty||ty.length!==1||bounds.get(ty[0])!=="Copy"||
           m.result.join(" ")!==ty[0]||m.body?.join(" ")!=="self . "+field||methods.has(m.name))
          throw SyntaxError("unsupported data accessor");
        const name=typeName(m.name),args=["self: "+self];
        methods.add(name);
        for(const p of m.params){
          if(p.type.length!==1||!vars.has(p.type[0])||p.name==="self")throw SyntaxError("invalid accessor parameter");
          args.push(typeName(p.name)+": "+type(p.type));
        }
        lines.push("    "+name+header()+"("+args.join(", ")+"): "+type(ty)+" {",
          ...comments(row.length).map(t=>"    "+t),"        return self."+field+";","    },");
      }
      if(!methods.size)throw SyntaxError("empty data implementation");
      lines.push("};");
    }else if(kind==="impl"){
      if(attrs.length||vis||equality||requires.length>1||row[i]!=="Eq"||row[i+1]!=="for"||row.slice(-2).join(" ")!=="{ }"||
        !partialEq.has(row[i+2]))throw SyntaxError("unsupported data implementation");
      const target=row.slice(i+2,-2);
      const args=parametersAt(target,1);
      if(args.params.length!==vars.size||!args.params.every((p,j)=>p.length===1&&p[0]===[...vars][j]))
        throw SyntaxError("specialized data implementation");
      const value=type(target);
      if(bounds.size+requires.length!==vars.size)throw SyntaxError("incomplete equality requirements");
      if(single&&requires.length===0&&value.startsWith("Variant<")&&value.endsWith(">"))
        short.set(lines.length,"type impl"+header()+" = Eq"+value.slice("Variant".length)+";");
      else single=false;
      lines.push("type impl"+header()+" = Eq"+types([value,...requires])+";");
      equality=true;
    }else{
      const name=typeName(row[start+1]);
      if(kind==="type"){
        if(attrs.length||row[i]!=="="||row.at(-1)!==";")throw SyntaxError("invalid data alias");
        const value=type(row.slice(i+1,-1));
        lines.push("export type "+name+header()+" = "+value+";");
      }else{
        if(row[i]!=="{"||groupEnd(row,i)!==row.length)throw SyntaxError("unsupported data body");
        const active=env.attributes(attrs,g.params);
        if(!active.has("Eq"))partialEq.add(name);
        lines.push(...attrs.map(a=>attributeComment(["#","[",...a,"]"])));
        const field=(f:Field,record=false)=>{
          if(f.initial||f.vis!==(record?"pub":""))throw SyntaxError("unsupported data field "+f.name);
          return f.name+": "+type(f.type);
        };
        const body=row.slice(i+1,-1),entries=parts(body);
        let cursor=i+1;
        function prefix(j:number){
          cursor+=entries[j].length+1;
          return comments(cursor);
        }
        if(kind==="struct"){
          lines.push("export interface "+name+header()+" {");
          const fields=new Map<string,Field>();
          for(const [j,entry] of entries.entries()){
            const {attrs,end}=attributes(entry);
            env.fieldHelpers(attrs,active);
            const [f]=recordFields(entry.slice(end)).values();
            if(!f||fields.has(f.name))throw SyntaxError("duplicate data field");
            fields.set(f.name,f);
            const unit=f.vis==="crate"&&!f.initial&&f.type.join(" ")==="( )";
            if(attrs.length&&!unit)throw SyntaxError("unsupported attributed data field");
            lines.push(...prefix(j),...attrs.map(a=>"    "+attributeComment(["#","[",...a,"]"])),
              "    "+(unit?env.crateUnit(typeName(f.name)):field(f,true))+",");
          }
          records.set(name,fields);
        }else{
          lines.push("export class "+name+header()+" {");
          for(const [j,v] of [...variants(body).values()].entries()){
            if(entries[j].includes("#")||v.name==="constructor"||v.tuple?.length===0||v.fields?.size===0)
              throw SyntaxError("unsupported data variant "+v.name);
            lines.push(...prefix(j));
            const key="v"+j,tuple=v.tuple?.map(type);
            if(single&&tuple?.length===1){
              short.set(lines.length,"    "+v.name+" = "+key+"<"+tuple[0]+">;");
              constructors.push(key);
            }else single=false;
            if(!tuple&&!v.fields)lines.push("    readonly "+v.name+" = "+j+";");
            else{
              const record=v.fields&&"{ "+[...v.fields.values()].map(f=>field(f)).join(", ")+" }";
              const args=tuple&&tuple.length>1?"..."+key+": ["+tuple.join(", ")+"]":key+": "+(record??tuple![0]);
              lines.push("    "+v.name+"("+args+") { return { "+key+" }; }");
            }
          }
        }
        lines.push(...comments(row.length),"}");
      }
    }
    lines.push(...notes(at+row.length),"");
  }
  if(equality){
    lines.push(...notes(Infinity));
    const text=(rows:Row)=>rows.join("\n").trim()+"\n";
    const compact=single&&constructors.length?{
      body:text(lines.map((row,i)=>short.get(i)??row)),keys:constructors
    }:undefined;
    return env.emit(source,head,text(lines),compact);
  }
}

export function derivedData(tokens:Row,resolve:ResolveUse,source:string){
  if(!resolve.deriveType||!resolve.recordIndex||!tokens.includes("Eq")||!tokens.includes("impl")||
     !tokens.includes("#")||!tokens.includes("PartialEq"))return;
  try{
    const plan=implementationItems(tokens,["struct","enum","impl","type"]);
    if(plan&&tokens.includes("insert")&&tokens.includes("copied"))return derivedMaps(plan,resolve.recordIndex(),resolve);
    if(plan&&tokens.includes("zip")&&plan.groups.some(g=>g.some(u=>u.glob)))return derivedZips(plan,resolve.recordIndex(),resolve);
    if(plan)return render(plan,resolve.recordIndex(),resolve,source);
  }catch(error){
    if(!(error instanceof SyntaxError))throw error;
  }
}
