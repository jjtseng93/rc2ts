// Keep data declarations separate from their Parse implementations. Only
// records with receivers need an instance prototype. Collect all signatures
// before translating any method, including impls preceding their type.
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {ModelBody} from "./syn-model-body";
import {SyntaxModel,type Handler} from "./syn-model-types";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

export function syntaxModel(source:string,tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("custom_keyword")||!tokens.includes("parse2")||
    !tokens.includes("Punctuated")||!tokens.includes("quote"))return;
  const m=new SyntaxModel(resolver.recordIndex(),source,tokens);
  return renderModel(m,resolver,"@rc2ts/syn-model",entry=>new ModelBody(m,entry).emit());
}
export function renderModel(m:SyntaxModel,resolver:ResolveUse,runtime:string,emit:(h:Handler)=>string,bridgeFirst=false){
  const header:Row=[],items:Row=[],order=new Set<string>();
  const notes=(rows:Row)=>rows.filter(note=>{
    const at=m.view.quotedNotes.indexOf(note);
    if(at<0)return true;
    m.view.quotedNotes.splice(at,1);
    return false;
  });
  const member=(name:string,method:string)=>{
    const h=m.methods.get(name+"::"+method)!;
    const text=emit(h);
    return [...notes(h.fn.notes),text].join("\n");
  };
  for(const d of m.items){
    if(d.kind==="use"){
      for(const u of d.uses)order.add(u.local);
      header.push(...d.notes);continue;
    }
    need(d.kind!=="extern","unsupported extern in a syntax module");
    let body:string;
    if(d.kind==="impl"){
      const name=d.self.row.join("");
      if(m.records.has(name)&&!m.byValue(name))continue;
      const methods=d.items.map(x=>{
        need(x.kind==="fn","expected syntax method");
        return member(name,x.name);
      });
      body="namespace "+name+" {\n"+indent(methods.join("\n"))+"\n}";
    }else{
      const {name}=d;
      if(d.kind==="fn"){
        const entry=m.methods.get(name)!;
        const exported=d.vis||resolver.testChildUses?.(name);
        body=(exported?"export ":"")+emit(entry);
      }else if(d.kind==="mod"){
        const keys=[...m.keywords.get(name)!];
        body="const "+name+" = { "+keys.map(k=>k+": "+JSON.stringify(k)).join(", ")+" } as const;";
      }else if(d.kind==="struct"){
        const fields=[...m.records.get(name)!].map(([id,t])=>id+": "+m.type(t));
        if(m.byValue(name)){
          body="interface "+name+" {\n"+indent(fields.map(f=>f+",").join("\n"))+"\n}";
        }else{
          const members:Row=[];
          if(m.defaults.has(name))members.push(...fields.map(f=>f+" = [];"));
          else members.push("constructor("+fields.map(f=>"readonly "+f).join(", ")+") {}");
          for(const h of m.methods.values())if(h.owner===name)members.push(member(name,h.name));
          body="class "+name+" {\n"+indent(members.join("\n"))+"\n}";
        }
      }else{
        const options=[...m.variants.get(name)!];
        const forms=options.map(([id,types])=>{
          need(types.length<=2,"unsupported syntax payload arity");
          return m.use("Variant")+"<"+[JSON.stringify(id),...types.map(t=>m.type(t))].join(", ")+">";
        });
        body="type "+name+" = "+forms.join(" | ")+";";
      }
    }
    items.push([...notes(d.notes),body].join("\n"));
  }
  for(const id of m.api.imports)need(!m.names.has(id),"shadowed syntax runtime "+id);
  const direct=[...order].filter(key=>m.api.imports.has(key));
  const bridge=[...m.api.imports].filter(key=>!order.has(key));
  const symbols=bridgeFirst?[...bridge,...direct]:[...direct,...bridge];
  const imports='import { '+symbols.join(", ")+' } from '+JSON.stringify(runtime)+';';
  return [...header,imports,"",items.join("\n\n"),""].join("\n");
}
