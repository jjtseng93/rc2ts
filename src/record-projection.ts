import {indent,RecordCode,hasDefaults,type Imports} from "./record-code";
import {RecordSchema,type Definition} from "./record-schema";
import {pathAt} from "./record-fields";
import {identifierToken} from "./rust";
import type {RecordScope,RecordIndex} from "./record-index";
import {unitEnum} from "./unit-enum";
import {readDirective,type Directives,type Use} from "./use";
import {checkSimilarity,similarity} from "./similarity";
import {functionHeader} from "./item-syntax";
import {recordItems,RecordFunctions,signature,type FunctionItem} from "./record-functions";
import {recordDescription} from "./record-enum-display";
import {tableMethods} from "./record-methods";
import {checkedMethods} from "./record-checked";
import {directoryExports,recordDirectory,type RecordDirectory} from "./record-directory";

export type Projection={scope:RecordScope;key:string;spec:string;ts:string;source:string;reexports:Set<string>;directory?:RecordDirectory};

export function renderImports(imports:Imports,spec:(s:RecordScope)=>string,order:string[]=[]){
  const byModule=new Map<string,{id:string;value:boolean}[]>();
  const entries=new Set([...order,...imports.keys()]);
  for(const name of entries){
    const binding=imports.get(name);
    if(!binding)continue;
    const from=binding.scope?spec(binding.scope):"@rc2ts/compat";
    let group=byModule.get(from);
    if(!group)byModule.set(from,group=[]);
    group.push({id:binding.id+(binding.id===name?"":" as "+name),value:binding.value});
  }
  const lines:string[]=[];
  for(const [from,bindings] of byModule){
    const values=bindings.some(b=>b.value);
    const all=bindings.map(b=>(values&&!b.value?"type ":"")+b.id);
    lines.push("import "+(values?"":"type ")+"{ "+all.join(", ")+" } from "+JSON.stringify(from)+";");
  }
  return lines;
}

// Select only real Rust bindings used by the projected declarations.
// Do not count other members of an original use group in the source.
export function projectionUses(scope:RecordScope,imports:Imports,include?:(use:Use)=>boolean,
                               glob?:(use:Use)=>string[]|undefined){
  const lines:string[]=[],order:string[]=[];
  const reexports=new Set<string>();
  for(const row of scope.source().uses){
    const directives:Directives={uses:[],modules:[]};
    if(readDirective(row,0,directives)!==row.length)continue;
    if(glob&&directives.uses.length===1&&directives.uses[0].glob){
      const names=glob(directives.uses[0]);
      if(names?.length){
        lines.push(row.join(" "));
        order.push(...names);
      }
      continue;
    }
    const selected=directives.uses.filter(u=>!u.glob&&imports.has(u.local)&&(!include||include(u)));
    if(!selected.length)continue;
    for(const u of selected)if(u.vis==="pub"&&imports.get(u.local)?.scope)reexports.add(u.local);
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
  return {lines,order,reexports};
}
function enumeration(code:RecordCode,def:Definition,factories:string[]=[]){
  const choices=[...def.choices!.values()],name=def.name;
  if(!choices.some(v=>v.fields||v.tuple))return unitEnum(name,choices.map(v=>({name:v.name,docs:[]})));
  const slots=code.schema.orderedSlots(def);
  const lines=choices.map((v,i)=>{
    const unit=!v.fields&&!v.tuple;
    if(unit&&!slots)return "    "+v.name+": "+i+",";
    const names=v.fields?[...v.fields.keys()]:v.args.map((_,j)=>"v"+j);
    const params=names.map((p,j)=>p+": "+code.type(v.args[j]));
    // Padding never changes the constructor arity or Rust pattern bindings.
    const fields=[...names];
    while(fields.length<slots)fields.push("v"+fields.length+": undefined");
    if(unit)return "    "+v.name+": { tag: "+i+", "+fields.join(", ")+" },";
    return "    "+v.name+": ("+params.join(", ")+") => ({ tag: "+i+" as const, "+fields.join(", ")+" }),";
  });
  lines.push(...factories);
  code.use("Variant");
  return ["export const "+name+" = {",...lines,"} as const;","export type "+name+" = Variant<typeof "+name+">;"].join("\n");
}

export function definition(code:RecordCode,def:Definition,methods?:{lines:string[];source:string}){
  const {name,source}=def;
  if(def.flags){
    const values=def.flags.ts.trimEnd().split("\n").slice(1);
    const empty=values.shift()!;
    return {source,ts:["export type "+name+" = number;","export namespace "+name+" {",
      ...values.map(indent),indent(empty),"}"].join("\n")};
  }
  if(def.choices)return {source:source+(methods?.source??""),ts:enumeration(code,def,methods?.lines)};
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
    if(methods)lines.push("",...methods.lines);
  }
  lines.push("}");
  return {ts:lines.join("\n"),source:source+(methods?.source??"")};
}

type Methods=Map<Definition,Map<string,FunctionItem>>;

// A namespace becomes a dependency of every consumer of the directory.
// Test the complete leaf in isolation before adding such an edge. A
// further module dependency, unsupported expression or low score must not
// invalidate clients that would otherwise only need the record definitions.
function closedFactory(schema:RecordSchema,env:ReadonlyMap<string,string>,scope:RecordScope,record:Definition){
  const {tokens}=scope.source(),plan=recordItems(tokens);
  if(plan?.items.length!==1)return false;
  const {row,start,vis}=plan.items[0];
  const view=schema.fork();
  view.sealed=true;
  const code=new class extends RecordFunctions{
    builder(def:Definition,local:string){
      if(def!==record)throw SyntaxError("indirect record constructor");
      return this.name(def,true,local);
    }
  }(view,scope,env);
  const fn=signature(view,scope,row,start,vis);
  code.functions.set(fn.name,fn);
  const body=code.emit(fn);
  if(plan.uses.some(u=>!code.imports.has(u.local)))return false;
  if([...code.imports.values()].some(b=>b.scope&&b.scope!==record.owner))return false;
  const imports=renderImports(code.imports,()=>"..",plan.uses.map(u=>u.local));
  return similarity(tokens.join(" "),[...imports,body].join("\n"))>=0.6;
}

function constructors(code:RecordFunctions,def:Definition,methods:Methods){
  const out:string[]=[],sources=new Map<string,string[]>();
  const compact:string[]=[];
  const variants=def.choices&&[...def.choices.values()].some(v=>v.tuple||v.fields);
  if(!(def.fields&&!hasDefaults(def)||variants))return;
  for(const {row,start,vis,scope,receiver} of code.schema.members(def)){
    const h=functionHeader(row,start);
    if(!h||h.generics.length||h.predicates.length||h.params.some(p=>p.includes("self"))||
        !identifierToken(h.result[0]))continue;
    const impl=new RecordFunctions(code.schema,scope,code.env,def);
    const ty=pathAt(h.result);
    if(ty.end!==h.result.length)continue;
    const result=impl.receiver(ty.path);
    if(result?.owner!==def.owner||result.name!==def.name)continue;
    if(variants){
      if(!identifierToken(row[h.body+1]))continue;
      const {path,end}=pathAt(row,h.body+1);
      const choice=def.choices!.get(path.at(-1)!);
      if(path.length<2||!choice?.tuple||row[end]!=="(")continue;
      const owner=impl.receiver(path.slice(0,-1));
      if(owner?.owner!==def.owner||owner.name!==def.name)continue;
    }else if(!row.slice(h.body+1).some((t,i)=>
      [def.name,"Self",receiver.at(-1)!].includes(t)&&row[h.body+i+2]==="{"))continue;
    const fn=signature(code.schema,scope,row,start,vis,def);
    const set=methods.get(def)??new Map<string,FunctionItem>();
    if(set.has(fn.name)||def.choices?.has(fn.name))throw SyntaxError("duplicate factory "+def.name+"::"+fn.name);
    set.set(fn.name,fn);
    methods.set(def,set);
    impl.imports=code.imports;
    impl.methods=methods;
    out.push(indent(impl.emit(fn,true,!!variants))+",");
    if(variants)compact.push(indent(impl.emit(fn,true,true,true))+",");
    const key=receiver.join("::"),previous=sources.get(key)??[];
    previous.push(row.join(" "));
    sources.set(key,previous);
  }
  if(out.length)return {lines:out,compact,ts:["export const "+def.name+" = {",...out,"};"].join("\n"),
    source:[...sources].map(([ty,rows])=>"impl "+ty+" { "+rows.join(" ")+" }").join("\n")};
}

export function projections(schema:RecordSchema,root:Definition,env:ReadonlyMap<string,string>,
    full=new Map<RecordScope,string>(),methods:Methods=new Map()){
  const groups=new Map<RecordScope,Projection>();
  const roots=[...schema.modules.get(root.owner)!.values()].filter(d=>d.fields);
  const nested=new Set(roots.flatMap(d=>[...d.fields!.values()].map(f=>f.ref.def?.name)));
  const primary=roots.map(d=>d.name).sort().find(n=>!nested.has(n))??root.name;
  for(const [scope,defs] of schema.modules){
    if(full.has(scope))continue;
    const names=[...defs.keys()].sort();
    const key=scope===root.owner&&root.fields?primary:"records."+(names.length>1?primary:names[0]);
    const spec=scope.id.replaceAll("::","/")+"/@"+key;
    groups.set(scope,{scope,key,spec,ts:"",source:"",reexports:new Set()});
  }
  for(const [scope,defs] of schema.modules){
    if(full.has(scope))continue;
    const code=new RecordFunctions(schema,scope,env);
    code.methods=methods;
    const group=groups.get(scope)!;
    const items:{ts:string;source:string;compact?:string;record?:Definition}[]=[];
    const helpers=new Map<string,{ts:string;source:string}>();
    let checked=false;
    for(const name of [...defs.keys()].sort()){
      const def=defs.get(name)!;
      if(scope!==root.owner&&def.fields){
        try{
          const item=checkedMethods(code,def);
          if(item){items.push(item);checked=true;continue;}
        }catch(error){
          if(!(error instanceof SyntaxError))throw error;
          // An unavailable constructor cannot be called, but its record
          // layout may still be needed without constructing a value.
          for(const {row,start} of schema.members(def)){
            const fn=functionHeader(row,start+(row[start]==="const"?1:0));
            if(fn?.result[0]==="Result")(def.unavailable??=new Map()).set(fn.name,error);
          }
        }
      }
      const impl=scope===root.owner?constructors(code,def,methods):undefined;
      const members=scope===root.owner?tableMethods(code,def,helpers):undefined;
      const item=definition(code,def,impl??members);
      const compact=impl&&def.choices?enumeration(code,def,impl.compact):undefined;
      items.push({...item,compact,record:def});
      if(def.choices&&!schema.orderedSlots(def)){
        try{
          const description=recordDescription(def);
          if(description)items.push(description);
        }catch(error){
          // The enum fields can be used independently of an optional
          // display method. Its caller still requires a verified provider.
          if(!(error instanceof SyntaxError))throw error;
        }
      }
      if(impl&&!def.choices)items.push({ts:impl.ts,source:impl.source});
    }
    if(helpers.size)for(const name of scope.source().items.keys())if(helpers.has(name))items.push(helpers.get(name)!);
    for(const [name,row] of schema.sliceMacros.get(scope)??[]){
      code.use("Cow",true);
      items.push({source:row.join(" "),ts:"export function "+name+"<T>(...values: T[]): Cow<readonly Cow<T>[]> {\n"+
        "    return Cow.Borrowed(values);\n}"});
    }
    const uses=projectionUses(scope,code.imports);
    const imports=renderImports(code.imports,s=>full.get(s)??groups.get(s)!.spec,uses.order);
    group.reexports=uses.reexports;
    if(group.reexports.size)imports.push("export { "+[...group.reexports].join(", ")+" };");
    group.ts=[...imports,"",...items.map(i=>i.ts+"\n")].join("\n").trimStart();
    group.source=[...uses.lines,...items.map(i=>i.source)].join("\n");
    if(scope===root.owner&&root.fields){
      try{
        // Collect dependencies only after the defaults have registered
        // their slice macros and the full family has been constructed.
        const dir=recordDirectory(scope,defs,(m,d)=>closedFactory(schema,env,m.scope,d));
        if(dir){
          const extra=directoryExports(dir);
          const dirSource=group.source+"\n"+extra.source;
          const exposed=items.map(i=>i.record===dir.record?i.ts.slice("export ".length):i.ts);
          const dirTS=[...imports,"",...exposed.map(ts=>ts+"\n"),extra.ts+"\n"].join("\n").trimStart();
          if(similarity(dirSource,dirTS)>=0.6){
            group.ts=dirTS;
            group.source=dirSource;
            group.directory=dir;
          }
        }
      }catch(error){
        // Resolving optional siblings must not disable direct imports.
        if(!(error instanceof SyntaxError))throw error;
      }
    }
    if(checked){
      // A named type-only binding in a mixed import can be elided by Bun.
      // Keep every binding and only use the shorter spelling if it emits
      // exactly the same JS and improves the ordinary source score.
      const named=group.ts.replace(/^import \{ .+$/gm,line=>line.replaceAll(/([,{] )type /g,"$1"));
      const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
      if(similarity(group.source,named)>similarity(group.source,group.ts)&&
          bun.transformSync(named)===bun.transformSync(group.ts))group.ts=named;
    }
    // Expression-only enum constructors can use the exact same arrow
    // form as the variants. Preserve all import paths and type arguments.
    if(items.some(i=>i.compact)&&similarity(group.source,group.ts)<0.6){
      const short=[...imports,"",...items.map(i=>(i.compact??i.ts)+"\n")].join("\n").trimStart();
      const aliases=short.replace(/^export interface (\w+) \{$/gm,"export type $1 = {");
      const named=aliases.replace(/^import type \{/gm,"import {");
      const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
      for(const candidate of [short,aliases,named]){
        if(similarity(group.source,candidate)>=0.6&&bun.transformSync(candidate)===bun.transformSync(short)){
          group.ts=candidate;
          break;
        }
      }
    }
  }
  return groups;
}

export function publishProjections(ctx:RecordIndex,groups:Map<RecordScope,Projection>){
  for(const g of groups.values())checkSimilarity(g.spec,g.source,g.ts);
  for(const {scope,key,ts,directory} of groups.values())ctx.provide(scope,key,ts,undefined,!!directory);
}
