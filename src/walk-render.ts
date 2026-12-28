import {collections} from "./collection-types";
import {moduleSpec} from "./collection-graph";
import {parts,type Row} from "./item-syntax";
import type {ProjectionImports} from "./projection-imports";
import {decl,formals,region} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import {visitorPredicates} from "./visitor-contexts";
import {visitorRecords} from "./visitor-records";
import type {WalkBody} from "./walk-body";
import {clean,enumChoices,keyed,unary,show,slots,ty,type Type} from "./walk-types";

// Attach checked fields and constructors only to the borrowed mutable view.
export type WalkExtension={
  bases:Map<string,string>;
  fields:Map<string,string[]>;
  suffix:Map<string,string>;
  wrappers:Map<string,string>;
  source:Row;
  code:Row;
  imports:(imports:ProjectionImports)=>void;
};

export function mutableRecords(c:WalkBody,extension:WalkExtension){
  const {w}=c;
  return visitorRecords(c.ctx,w.root,w.a,w.schema,imports=>records(c,imports,extension));
}

function records(c:WalkBody,imports:ProjectionImports,extension?:WalkExtension){
  extension?.imports(imports);
  const {w}=c,{a}=w,source:Row=[],code:Row=[],extra=new Set<string>();
  function field(t:Type){
    if(t.binding&&!c.roles.has(t.name)&&!w.schema.defs.has(t.name)&&!imports.has(t.name))extra.add(t.name);
    for(const x of t.args)field(x);
    return show(t);
  }
  for(const [name,kind] of c.roles){
    const b=c.names.get(name)!.b,{params,end}=formals(b),d=decl(b);
    if(kind==="context")continue;
    const t:Type={name,binding:b,args:params.map(p=>ty(region(p)))};
    const type=(row:Row)=>field(c.sub(t,row));
    const id=show(t),body=d.row.slice(end+1,-1);
    if(kind==="struct"){
      const raw=parts(body).filter(r=>c.used.get(name)?.has(clean(r)[1]));
      const fields=slots(b),rendered=raw.map(r=>{
        const k=clean(r)[1],f=fields.get(k);
        need(f?.vis==="pub","private field read");
        return k+": "+type(f.type)+",";
      });
      need(rendered.length===c.used.get(name)?.size,"incomplete visitor record "+name);
      rendered.push(...extension?.fields.get(name)??[]);
      source.push([...d.row.slice(0,end+1),...raw.flatMap(r=>[...r,","]),"}"].join(" "));
      const base=extension?.bases.get(name);
      const properties="{\n"+indent(rendered.join("\n"))+"\n}";
      code.push(base?"export type "+id+" = "+properties+" & "+base+";":"export interface "+id+" "+properties);
    }else if(kind==="enum"){
      const rows:Row=[];
      for(const [k,v] of enumChoices(b)){
        const types=v.fields?"{ "+[...v.fields.values()].map(f=>f.name+": "+type(f.type)).join(", ")+" }":
          "["+(v.tuple??[]).map(type).join(", ")+"]";
        rows.push(typeName(k)+": "+types+",");
      }
      const choices=enumChoices(b);
      const tag=keyed(choices)?imports.add("NamedCases",collections):unary(choices)?imports.add("Payloads",collections):imports.compat("Cases");
      source.push(d.row.join(" "));
      code.push("export type "+id+" = "+tag+"<{\n"+indent(rows.join("\n"))+"\n}>"+(extension?.suffix.get(name)??"")+";");
    }else if(kind==="type"){
      source.push(d.row.join(" "));
      code.push("export type "+id+" = "+type(body)+";");
    }else{
      const seq=c.sequence(t);
      source.push(d.row.join(" "));
      const get=extension?.wrappers.get(name);
      code.push(get?"export interface "+id+" { "+get+"(): "+field(seq)+"; }":"export type "+id+" = "+field(seq)+";");
    }
  }
  if(extension){source.push(...extension.source);code.push(...extension.code);}
  for(const x of c.extras){source.push(x.source);code.push(x.ts);}
  for(const k of c.calls)if(!c.roles.has(k)&&!w.schema.defs.has(k)&&!imports.has(k))extra.add(k);
  const more=[...c.calls].filter(k=>!c.roles.has(k)&&!w.schema.imports.has(k)&&!w.schema.defs.has(k));
  for(const k of extra){
    const {b}=c.names.get(k)!;
    if(imports.has(k))continue;
    imports.add(k,c.ctx.typeImport(b.owner,[b.name],true),b.name);
  }
  if(more.length)code.unshift("export type { "+more.join(", ")+" };");
  for(const k of c.primitives)if(k!=="Vec")imports.compat(k);
  const fields=[...slots(w.root.find([a.location])!).keys()];
  need(fields.length===2&&fields.includes(a.block)&&fields.includes(a.position),"unexpected location ordering");
  const cmp=fields.map(k=>"Number(a."+k+") - Number(b."+k+")").join(" || ");
  code.push("export function compare(a: "+a.location+", b: "+a.location+") {\n    return "+cmp+";\n}");
  return {source:source.join("\n"),ts:code.join("\n\n")};
}

function contexts(c:WalkBody){
  const {w}=c,source:Row=[],code:Row=[];
  for(const [name,role] of c.roles){
    if(role!=="context")continue;
    const b=c.names.get(name)!.b,choices=enumChoices(b),cases:Row=[],factory:Row=[],variants:Row=[];
    const type=(r:Row)=>show(c.read(b.owner,r));
    source.push(decl(b).row.join(" "));
    const mixed=[...choices.values()].some(v=>!v.tuple&&!v.fields);
    for(const [k,v] of choices){
      if(v.tuple||v.fields){
        need(!v.tuple||v.tuple.length===1,"unary context");
        const t=v.fields?"{ "+[...v.fields.values()].map(f=>f.name+": "+type(f.type)).join(", ")+" }":type(v.tuple![0]);
        // Keep the original ordinal in a mixed enum's payload key.
        // Named constructors expose a stable shape to native callers.
        if(mixed){
          const slot="v"+[...choices.keys()].indexOf(k);
          cases.push("{ "+slot+": "+t+" }");
          factory.push(k+": ("+slot+": "+t+") => ({"+slot+"})");
        }else{
          cases.push(k+": ["+t+"]");
          factory.push(name===w.a.context?k+'(data:'+t+'){return {tag:'+JSON.stringify(k)+',data} as const;}':
            k+': variant('+JSON.stringify(k)+')');
        }
      }else variants.push(k);
    }
    const pre=name===w.a.context?"export ":"";
    if(variants.length){
      const unit=cases.length?name+"Kind":name;
      code.push("enum "+unit+" { "+variants.join(", ")+" }");
      if(cases.length){
        code.push("type "+name+" = "+unit+" | "+cases.join(" | ")+";");
        code.push("const "+name+" = { "+factory.join(", ")+" };");
      }
    }else{
      code.push(pre+"type "+name+" = Cases<{ "+cases.join(", ")+" }>;");
      code.push((name===w.a.tyContext?"export ":"")+"const "+name+" = { "+factory.join(", ")+" };");
    }
  }
  const ops=visitorPredicates(c.scope,w.a,w.base.used);
  return {source:[...source,ops.source].join("\n"),ts:[...code,ops.ts].join("\n\n")};
}
export function render(c:WalkBody){
  const {w}=c,all=new Map([...w.base.code,...c.methods]);
  const methods=[...w.items.values()].filter(f=>all.has(f.name));
  const source=w.head.join(" ")+" {\n"+methods.map(f=>
    f.name===w.forward?f.decl.row.slice(0,-1-f.body!.length).join(" ")+w.expanded.join(" ")+" }":f.decl.row.join(" ")).join("\n")+"\n}";
  const ts="export class "+w.trait.name+"<$"+w.life+"> {\n"+methods.map(m=>indent(all.get(m.name)!)).join("\n")+"\n}";
  const ctx=contexts(c);
  const data=visitorRecords(c.ctx,w.root,w.a,w.schema,imports=>records(c,imports));
  const types=new Set([...w.schema.imports.keys(),...c.calls,...c.adapters,w.a.bodyType]);
  types.delete(w.a.context);types.delete(w.a.tyContext);

  const route=c.scope.source().uses.filter(r=>r.includes("*"));
  const path=["crate",...w.root.id.split("::").slice(1)].join("::");
  need(route.length===1&&route[0].join("")==="use"+path+"::*;","invalid walker glob");
  const spec=moduleSpec(w.root)+"/walk";
  const imports=["import { "+[...types].join(", ")+" } from "+JSON.stringify(spec)+";",
    'import { variant } from "'+collections+'";',
    'import { Cases, bool, usize, '+[...c.uses].join(", ")+' } from "@rc2ts/compat";'];
  const visit={source:[route[0].join(" "),source,ctx.source,data.prefix.source].join("\n"),
    ts:[...imports,ts,ctx.ts,data.prefix.ts].join("\n\n")+"\n"};
  return {data,visit,spec};
}
