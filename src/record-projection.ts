import {indent,RecordCode,hasDefaults,type Imports} from "./record-code";
import {RecordSchema,type Definition} from "./record-schema";
import type {RecordScope,RecordIndex} from "./record-index";
import {unitEnum} from "./unit-enum";
import {readDirective,type Directives} from "./use";
import {checkSimilarity} from "./similarity";

export type Projection={scope:RecordScope;key:string;spec:string;ts:string;source:string};

export function renderImports(imports:Imports,spec:(s:RecordScope)=>string,order:string[]=[]){
  const byModule=new Map<string,{values:string[];types:string[]}>();
  const entries=new Set([...order,...imports.keys()]);
  for(const name of entries){
    const binding=imports.get(name);
    if(!binding)continue;
    const from=binding.scope?spec(binding.scope):"@rc2ts/compat";
    let group=byModule.get(from);
    if(!group)byModule.set(from,group={values:[],types:[]});
    (binding.value?group.values:group.types).push(binding.id+(binding.id===name?"":" as "+name));
  }
  const lines:string[]=[];
  for(const [from,{values,types}] of byModule){
    const all=values.length?[...values,...types.map(t=>"type "+t)]:types;
    lines.push("import "+(values.length?"":"type ")+"{ "+all.join(", ")+" } from "+JSON.stringify(from)+";");
  }
  return lines;
}

// Select only real Rust bindings used by the projected declarations.
// Do not count other members of an original use group in the source.
function projectionUses(scope:RecordScope,imports:Imports){
  const lines:string[]=[],order:string[]=[];
  for(const row of scope.source().uses){
    const directives:Directives={uses:[],modules:[]};
    if(readDirective(row,0,directives)!==row.length)continue;
    const selected=directives.uses.filter(u=>!u.glob&&imports.has(u.local));
    if(!selected.length)continue;
    order.push(...selected.map(u=>u.local));
    if(selected.length===directives.uses.length)lines.push(row.join(" "));
    else{
      const pre=selected[0].path.slice(0,-1);
      while(pre.length&&!selected.every(u=>pre.every((p,i)=>u.path[i]===p)))pre.pop();
      const leaves=selected.map(u=>u.path.slice(pre.length).join("::")+
        (u.path.at(-1)===u.local?"":" as "+u.local));
      lines.push("use "+(pre.length?pre.join("::")+"::":"")+"{"+leaves.join(", ")+"};");
    }
  }
  return {lines,order};
}
function enumeration(code:RecordCode,def:Definition){
  const choices=[...def.choices!.values()],name=def.name;
  if(!choices.some(v=>v.fields||v.tuple))return unitEnum(name,choices.map(v=>({name:v.name,docs:[]})));
  const lines=choices.map((v,i)=>{
    if(!v.fields&&!v.tuple)return "    "+v.name+": "+i+",";
    const names=v.fields?[...v.fields.keys()]:v.args.map((_,j)=>"v"+j);
    const params=names.map((p,j)=>p+": "+code.type(v.args[j]));
    return "    "+v.name+": ("+params.join(", ")+") => ({ tag: "+i+" as const, "+names.join(", ")+" }),";
  });
  code.use("Variant");
  return ["export const "+name+" = {",...lines,"} as const;","export type "+name+" = Variant<typeof "+name+">;"].join("\n");
}

export function definition(code:RecordCode,def:Definition){
  const {name,source}=def;
  if(def.flags){
    const values=def.flags.ts.trimEnd().split("\n").slice(1);
    const empty=values.shift()!;
    return {source,ts:["export type "+name+" = number;","export namespace "+name+" {",
      ...values.map(indent),indent(empty),"}"].join("\n")};
  }
  if(def.choices)return {source,ts:enumeration(code,def)};
  if(def.alias){
    const params=def.params!.length?"<"+def.params!.join(", ")+">":"";
    const alias=code.type(def.alias);
    const ctor=["Cow","BTreeMap"].includes(def.alias.name)?"\nexport const "+name+" = "+code.use(def.alias.name,true)+";":"";
    return {source,ts:"export type "+name+params+" = "+alias+";"+ctor};
  }
  if(def.scalar){
    const methods:string[]=[],originals:string[]=[];
    for(const [id,decl] of def.constants!){
      const value=code.expr([decl.row[decl.start+7]],def.scalar);
      methods.push("    export const "+id+": "+name+" = ["+value.code+"];");
      originals.push(decl.row.join(" "));
    }
    const group=originals.length?"\nimpl "+name+" { "+originals.join(" ")+" }":"";
    const ts=["export type "+name+" = readonly ["+code.type(def.scalar)+"];",
      ...(methods.length?["export namespace "+name+" {",...methods,"}"]:[])].join("\n");
    return {source:source+group,ts};
  }
  const defaults=hasDefaults(def);
  const lines=["export "+(defaults?"class ":"interface ")+name+" {"];
  for(const f of def.fields!.values()){
    if(!defaults&&f.initial)throw SyntaxError("partially defaulted fields in "+name);
    const ty=code.type(f.ref);
    const value=f.initial?code.expr(f.initial,f.ref):undefined;
    lines.push(indent(f.name+": "+ty+(value?" = "+value.code:"")+(defaults?";":",")));
  }
  if(defaults){
    if(def.fields!.has("constructor"))throw SyntaxError("constructor field conflict");
    lines.push("","    static with(fields: Partial<"+name+">, base = new "+name+"()): "+name+" {",
      "        return {...base, ...fields};","    }");
  }
  lines.push("}");
  return {ts:lines.join("\n"),source};
}

export function projections(schema:RecordSchema,root:Definition,env:ReadonlyMap<string,string>){
  const groups=new Map<RecordScope,Projection>();
  for(const [scope,defs] of schema.modules){
    const names=[...defs.keys()].sort();
    const connected=names.filter(n=>defs.get(n)!.fields);
    const nested=new Set(connected.flatMap(n=>[...defs.get(n)!.fields!.values()].map(f=>f.ref.def?.name)));
    const key="records."+(scope===root.owner?connected.find(name=>!nested.has(name))??root.name:names.join("."));
    const spec=scope.id.replaceAll("::","/")+"/@"+key;
    groups.set(scope,{scope,key,spec,ts:"",source:""});
  }
  for(const [scope,defs] of schema.modules){
    const code=new RecordCode(schema,scope,env);
    const group=groups.get(scope)!;
    const items=[...defs.keys()].sort().map(name=>definition(code,defs.get(name)!));
    const uses=projectionUses(scope,code.imports);
    const imports=renderImports(code.imports,s=>groups.get(s)!.spec,uses.order);
    group.ts=[...imports,"",...items.map(i=>i.ts+"\n")].join("\n").trimStart();
    group.source=[...uses.lines,...items.map(i=>i.source)].join("\n");
  }
  return groups;
}

export function publishProjections(ctx:RecordIndex,groups:Map<RecordScope,Projection>){
  for(const g of groups.values())checkSimilarity(g.spec,g.source,g.ts);
  for(const {scope,key,ts} of groups.values())ctx.provide(scope,key,ts);
}
