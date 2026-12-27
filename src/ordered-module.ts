import {locationTable} from "./index-locations";
import {collections} from "./collection-types";
import type {Row} from "./item-syntax";
import {OrderedBody} from "./ordered-body";
import {externalType,orderedModel,show,signature,type OrderContext,type RecordInfo} from "./ordered-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function declaration(info:RecordInfo,c:OrderContext){
  const {name,vars}=info,prefix=info.pub?"export ":"",params=signature(vars,c);
  const head=name+params,fieldType=(r:Row)=>show(externalType(r,c,vars));
  const fields=[...info.fields.values()].map(f=>typeName(f.name)+": "+fieldType(f.type));
  if(info.variants.size){
    const types:Row=[],builders:Row=[];
    for(const [k,v] of info.variants){
      const token=JSON.stringify(k),key=typeName(k);
      if(v.tuple){
        const t=fieldType(v.tuple[0]);
        types.push("{ kind: "+token+", value: "+t+" }");
        builders.push(key+params+"(value: "+t+") { return { kind: "+token+", value } as const; },");
      }else{
        types.push("{ kind: "+token+", value: null }");
        builders.push(key+": { kind: "+token+", value: null } as const,");
      }
    }
    return prefix+"type "+head+" = "+types.join(" | ")+";\n"+prefix+"const "+name+" = {\n"+indent(builders.join("\n"))+"\n};";
  }
  if(info.defaults){
    need(info.copy&&!info.impl&&!vars.size&&[...info.fields.values()].every(f=>f.type.join("")==="u32"),"unverified record default");
    return prefix+"class "+head+" {\n"+indent([...fields.map(s=>s+" = 0;"),
      "static default() { return new "+name+"(); }","clone() {","    const copy = new "+name+"();",
      ...[...info.fields.keys()].map(k=>"    copy."+k+" = this."+k+";"),"    return copy;","}"].join("\n"))+"\n}";
  }
  if(info.impl)return prefix+"class "+head+" {\n    constructor(private self: { "+fields.join(", ")+" }) {}";
  return prefix+"type "+head+" = {\n"+indent(fields.join(",\n")+",")+"\n};";
}
function emit(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("orderable")||!tokens.includes("IndexVec")||!tokens.includes("IndexSlice"))return;
  const ctx=resolver.recordIndex(),c=orderedModel(tokens,ctx),{items,notes}=c;
  const header=notes(items[0].at),body:Row=[];
  for(const {kind,d,at} of items){
    const k=d.row[d.start+1],pre=notes(at+1);
    if(kind==="fn"){
      body.push(...pre,new OrderedBody(c,c.fns.get(k)!).render());
    }else if(kind==="impl"){
      const m=[...c.types.values()].find(t=>t.impl?.at===at);
      need(m?.impl,"missing impl");
      body.push(...pre,declaration(m,c),...m.impl.methods.map(fn=>indent(new OrderedBody(c,fn).render())),"}");
    }else if(kind==="struct"||kind==="enum"){
      const info=c.types.get(k)!;
      body.push(...pre);
      if(!info.impl)body.push(declaration(info,c));
    }else{
      const {name,max}=c.idx;
      body.push(...pre,"type "+name+" = Idx<"+JSON.stringify(ctx.scope.id+"::"+name)+">;",
        "const "+name+" = newtype_index<"+name+">("+max+");");
    }
    body.push(...notes(at+d.row.length),"");
  }
  const names=["Index as Idx","Nullable","Objects","Intervals","Buckets","OrderSlice as IndexSlice","Indices as IndexVec","Iterator","Stack",
    "None","Some","Optional as Option","usize","checkedU32 as u32","bool","assert","newtype_index","Range","smallvec","min","identity","BufferVec as Vec","I"];
  return [...header,"import { "+names.join(", ")+" } from "+JSON.stringify(collections)+";",
    "import type { "+c.api.aggregate+" } from "+JSON.stringify(c.api.publish())+";","",...body,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
export function orderedModule(tokens:Row,resolver:ResolveUse){
  try{return emit(tokens,resolver)??locationTable(tokens,resolver);}catch(e){if(!(e instanceof SyntaxError))throw e;}
}
