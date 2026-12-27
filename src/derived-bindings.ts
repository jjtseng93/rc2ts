// Derives and associated-type constraints on a data declaration are
// type-only dependencies. Only use this path once every use has resolved
// in the original crate and every imported name has a consumer.
import {basename} from "node:path";
import {associatedItems,sameBinding} from "./input-shapes";
import {genericBindings,parametersAt,parts,type Row} from "./item-syntax";
import {decl,formals,types} from "./receiver-types";
import {memberName,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {similarity} from "./similarity";
import type {ResolveUse,Use} from "./use";

export function derivedBindings(ctx:RecordIndex,resolve:ResolveUse,groups:Use[][],locals:Map<string,RecordBinding>){
  const {scope}=ctx,bindings=new Map<string,{u:Use;b:RecordBinding}>(),used=new Set<string>();
  const macros=new Map<string,boolean>(),slots=new Map<string,Set<string>>(),native=new Set<string>();
  const marker=new Set(["Eq"]),helpers=new Set<string>(),privateUnits=new Set<string>();
  function reserve(name:string){
    if(bindings.has(name)||locals.has(name)||privateUnits.has(name)||name==="impl")
      throw SyntaxError("data name collision "+name);
  }
  function crateUnit(name:string){
    reserve(name);
    privateUnits.add(name);
    return "readonly ["+name+"]: void";
  }
  function lookup(name:string){
    const item=bindings.get(name);
    if(!item)throw SyntaxError("unresolved type or derive "+name);
    used.add(name);
    return item.b;
  }
  for(const u of groups.flat()){
    const b=scope.find(u.path),name=typeName(u.local);
    if(!b||u.selfImport||u.glob||bindings.has(name)||locals.has(name)||!sameBinding(scope.find([name]),b))
      throw SyntaxError("ambiguous data import "+name);
    bindings.set(name,{u,b});
  }
  function prelude(name:string){
    if(!scope.prelude(name)||bindings.has(name)||locals.has(name))throw SyntaxError("shadowed "+name);
  }
  function trait(name:string){
    const b=lookup(name);
    if(!b.owner.local||b.kind!=="trait"||formals(b).params.length)throw SyntaxError("expected non-generic trait "+name);
    if(!slots.has(name))slots.set(name,new Set());
    return b;
  }
  function derive(name:string,attribute:boolean){
    const b=lookup(name);
    if(b.kind!=="macro"||macros.has(name)&&macros.get(name)!==attribute||
       (attribute?b.name!=="derive_where":!resolve.isDerive?.(name,[])))
      throw SyntaxError("unverified derive "+name);
    macros.set(name,attribute);
  }
  function attributes(attrs:Row[],params:Row[]){
    const active=new Set<string>();
    for(const a of attrs){
      if(a[1]!=="("||groupEnd(a,1)!==a.length)throw SyntaxError("unsupported data attribute");
      const end=a.indexOf(";");
      if(a[0]==="derive"&&end===-1){
        for(const p of parts(a.slice(2,-1))){
          if(p.length!==1||active.has(p[0]))throw SyntaxError("invalid data derive");
          derive(p[0],false);
          active.add(p[0]);
        }
      }else{
        derive(a[0],true);
        if(end<=2)throw SyntaxError("missing derive bounds");
        const required=parts(a.slice(end+1,-1));
        if(required.length!==params.length||!params.every((p,i)=>{
          const r=required[i];
          if(r.join(" ")===p.join(" "))return true;
          if(p.length!==1||r.length!==3||r[0]!==p[0]||r[1]!==":"||r[2]!=="Copy")return false;
          prelude(r[2]);
          return true;
        }))throw SyntaxError("unsupported derive bounds");
        for(const p of parts(a.slice(2,end))){
          if(p.length!==1||active.has(p[0])||!["Clone","Copy","Hash","Debug","PartialEq","Eq"].includes(p[0]))
            throw SyntaxError("unsupported derive_where trait");
          active.add(p[0]);
        }
      }
    }
    if(!active.has("PartialEq"))throw SyntaxError("unverified equality");
    return active;
  }
  function fieldHelpers(attrs:Row[],active:Set<string>){
    const seen=new Set<string>();
    for(const a of attrs){
      const key=a[0],arg=a.slice(1).join("");
      if(seen.has(key))throw SyntaxError("duplicate data field attribute");
      seen.add(key);
      if(macros.get(key)&&arg==="(skip(Debug))"&&active.has("Debug"))continue;
      if(!["(ignore)","(identity)"].includes(arg)||
         ![...active].some(n=>macros.get(n)===false&&resolve.isDerive?.(n,[],key)))
        throw SyntaxError("unverified derive helper "+key);
    }
  }
  function generic(params:Row[],alias=false,impl=false,inherent=false){
    const {types:vars,regions}=genericBindings(params),bounds=new Map<string,string>(),requires:Row=[];
    if(!vars.size||regions.size)throw SyntaxError("expected generic data parameters");
    function constrain(param:string,name:string){
      if(!vars.has(param)||bounds.has(param)&&bounds.get(param)!==name)
        throw SyntaxError("incompatible associated type bound");
      bounds.set(param,name);
    }
    for(const p of params){
      if(bindings.has(p[0])||locals.has(p[0])||marker.has(p[0])||["Variant","Vec","As","Copy","PartialEq"].includes(p[0]))
        throw SyntaxError("shadowed data type "+p[0]);
      if(p.length===1)continue;
      if(p.length!==3)throw SyntaxError("unsupported data bound");
      if(inherent&&p[2]==="Copy"){
        prelude("Copy");
        helpers.add("Copy");
        constrain(p[0],"Copy");
      }else if(impl&&!inherent&&["Eq","PartialEq"].includes(p[2])){
        prelude(p[2]);
        marker.add(p[2]);
        requires.push(p[2]+types([p[0]]));
      }else{
        trait(p[2]);
        constrain(p[0],p[2]);
      }
    }
    function type(row:Row):string{
      if(!row.length)throw SyntaxError("empty data type");
      if(row.join(" ")==="( )")return "void";
      if(row[0]==="<"){
        if(row.length!==7||row[2]!=="as"||row[4]!==">"||row[5]!=="::"||bounds.get(row[1])!==row[3])
          throw SyntaxError("unverified qualified data slot");
        const slot=type([row[1],"::",row[6]]);
        helpers.add("As");
        return "As"+types([row[1],row[3]])+slot.slice(row[1].length);
      }
      const name=typeName(row[0]);
      if(vars.has(name)){
        if(row.length===1)return name;
        const bound=bounds.get(name);
        if(!bound||row.length!==3||row[1]!=="::")throw SyntaxError("missing associated type bound");
        const slot=memberName(row[2]),item=associatedItems(trait(bound)).get(slot);
        if(!item||![";",":","="].includes(item[2]))throw SyntaxError("unknown or generic associated type "+slot);
        slots.get(bound)!.add(slot);
        return name+"["+JSON.stringify(slot)+"]";
      }
      const g=parametersAt(row,1);
      if(g.end!==row.length)throw SyntaxError("invalid data type "+row.join(" "));
      if(name==="Vec"&&g.params.length===1){
        prelude(name);
        native.add(name);
        return name+types(g.params.map(type));
      }
      const local=locals.get(name),b=local??lookup(name);
      if(!b.owner.local||!["enum","struct","type"].includes(b.kind))throw SyntaxError("not a data type "+name);
      const formal=formals(b).params;
      if(formal.length!==g.params.length)throw SyntaxError("data type arity "+name);
      for(const [i,p] of formal.entries()){
        if(p.length===1)continue;
        const arg=g.params[i],bound=b.owner.find([p[2]]);
        if(p.length!==3||p[1]!==":"||arg.length!==1||bound?.kind!=="trait")
          throw SyntaxError("unsupported type requirement "+name);
        const known=bounds.get(arg[0]);
        if(alias&&!known){
          const matched=[...bindings].filter(([,item])=>sameBinding(item.b,bound));
          if(matched.length!==1)throw SyntaxError("ambiguous alias bound");
          constrain(arg[0],matched[0][0]);
        }
        if(!sameBinding(bound,trait(bounds.get(arg[0])!)))throw SyntaxError("wrong trait "+p[2]);
      }
      const applied=name+types(g.params.map(type));
      if(local?.kind!=="enum")return applied;
      native.add("Variant");
      return "Variant<"+applied+">";
    }
    const header=()=>types([...vars].map(n=>bounds.has(n)?n+" extends "+bounds.get(n):n));
    return {type,header,requires,vars,bounds};
  }
  // A by-value accessor may accept an opaque imported kind only if the
  // same macro derives Copy for every instantiation of this trait bound.
  function copyInput(name:string,spec:string,symbol:string){
    const b=bindings.get(name)!.b;
    if(!["struct","enum"].includes(b.kind))return;
    const params=formals(b).params;
    if(params.length!==1||params[0].length!==3||params[0][1]!==":")return;
    const bound=b.owner.find([params[0][2]]);
    const matching=[...slots.keys()].filter(t=>sameBinding(bound,bindings.get(t)!.b));
    if(matching.length!==1)return;
    for(const a of decl(b).attrs){
      const i=a.indexOf(";");
      if(i<3||a[1]!=="("||groupEnd(a,1)!==a.length||a.slice(i+1,-1).join(" ")!==params[0].join(" "))continue;
      if(!parts(a.slice(2,i)).some(p=>p.length===1&&p[0]==="Copy"))continue;
      const provider=b.owner.find([a[0]]);
      if([...macros].some(([local,attr])=>attr&&sameBinding(provider,bindings.get(local)!.b)))
        return "import("+JSON.stringify(spec)+")."+symbol+types(matching);
    }
  }
  function emit(source:string,head:Row,body:string,compact?:{body:string;keys:Row}){
    prelude("Eq");
    if(used.size!==bindings.size||!slots.size||!macros.size||![...macros.values()].includes(true)||
       [...slots.values()].some(s=>!s.size))throw SyntaxError("unobserved data dependency");
    const extra=[...marker,...native,...helpers,...privateUnits];
    if(extra.concat("impl").some(n=>locals.has(n)||bindings.has(n)))throw SyntaxError("data helper collision");
    const declarations:Row=[],inputs=new Map<string,{name:string;spec:string}>();
    for(const [name,{u,b}] of bindings){
      if(macros.has(name)){
        const dep=resolve.deriveType?.(u);
        if(!dep||dep.attribute!==macros.get(name)||dep.name!==b.name)throw SyntaxError("unverified derive import");
        inputs.set(name,dep);
      }else if(slots.has(name)){
        declarations.push("// "+b.owner.id+"::"+b.name,
          "export interface "+name+" {",...[...slots.get(name)!].map(s=>"    readonly "+s+": unknown;"),"}");
      }else inputs.set(name,{name:u.path.at(-1)!,spec:ctx.typeImport(scope,u.path,true)});
    }
    for(const name of marker)declarations.push("export type "+name+"<Self, Requires = void> = { readonly trait: "+
      JSON.stringify("core::cmp::"+name)+"; readonly Self: Self; readonly requires: Requires };");
    if(helpers.has("As"))declarations.push("export type As<I extends Trait, Trait> = Pick<I, keyof Trait>;");
    if(helpers.has("Copy")){
      const copies=["number","bigint","boolean"];
      for(const [name,dep] of inputs){
        const checked=copyInput(name,dep.spec,dep.name);
        if(checked)copies.push(checked);
      }
      declarations.push("export type Copy = "+copies.join(" |\n    ")+";");
    }
    for(const name of privateUnits)declarations.push("export declare const "+name+": unique symbol;");
    if(native.size)declarations.push("export type { "+[...native].join(", ")+' } from "@rc2ts/compat";');
    const path="./@"+basename(scope.file,".rs"),imports:Row=[],exports:Row[]=[];
    const named=(names:Row,spec:string)=>"{ "+names.join(", ")+" } from "+JSON.stringify(spec)+";";
    for(const g of groups){
      const providers=new Map<string,Row>();
      for(const u of g){
        const dep=inputs.get(u.local);
        if(!dep)continue;
        const rows=providers.get(dep.spec)??[];
        rows.push(dep.name+(u.local===dep.name?"":" as "+u.local));
        providers.set(dep.spec,rows);
      }
      const lines=[...providers].map(([spec,names])=>named(names,spec));
      exports.push(lines.map(l=>"export type "+l));
      if(lines.length===1&&g.every(u=>macros.has(u.local))&&imports.length===exports.length-1)
        imports.push("import "+lines[0]);
    }
    // Keep whole use groups in source order. The suffix can be forwarded
    // alongside the associated types using equivalent named type exports.
    const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
    let best:{ts:string;i:number;score:number}|undefined;
    for(let i=imports.length;i>=0;i--){
      const names=[...groups.slice(i).flat().map(u=>u.local),...extra];
      const ts=[...head,...imports.slice(0,i),"import "+named(names,path),"",body].join("\n");
      const score=similarity(source,ts);
      if(!best||score>best.score)best={ts,i,score};
      if(score>=0.6)break;
    }
    // Every one-field variant is a typed instantiation of a slot
    // constructor. Keep its ordinal key, even when payloads have the
    // same type. The Eq marker applies to the constructed union.
    if(best&&best.score<.6&&compact&&extra.join(" ")==="Eq Variant"&&
        compact.keys.every(key=>!locals.has(key)&&!bindings.has(key))){
      const spec=ctx.relative(scope,"imports");
      for(let i=imports.length;i>=0;i--){
        const pending=groups.slice(i),at=pending.findIndex(group=>!group.every(u=>macros.has(u.local)));
        if(at<0)continue;
        const before=pending.slice(0,at).flat().map(u=>u.local),after=pending.slice(at).flat().map(u=>u.local);
        const load="import "+named([...before,...compact.keys,...after,"Eq"],spec);
        const ts=[...head,...imports.slice(0,i),load,"",compact.body].join("\n");
        if(similarity(source,ts)<.6)continue;
        const runtime="import "+named(compact.keys,spec);
        if(bun.transformSync(ts)!==bun.transformSync([...head,runtime,compact.body].join("\n")))
          throw SyntaxError("unexpected runtime dependency in constructor table");
        if(ctx.inputs(scope,[...exports.slice(i).flat(),...declarations,""].join("\n"))!==path)
          throw SyntaxError("unexpected constructor input path");
        const ref="import("+JSON.stringify(path)+")";
        ctx.provide(scope,"imports",[
          "export type "+named([...before,...after],path),
          "export type Eq<K> = "+ref+".Eq<"+ref+".Variant<K>>;",
          ...compact.keys.map(key=>"export function "+key+"<T>("+key+": T) { return { "+key+" }; }"),""
        ].join("\n"));
        return ts;
      }
    }
    if(best){
      const {ts,i}=best;
      if(bun.transformSync(ts)!==bun.transformSync([...head,body].join("\n")))
        throw SyntaxError("runtime use of a data import");
      if(ctx.inputs(scope,[...exports.slice(i).flat(),...declarations,""].join("\n"))!==path)
        throw SyntaxError("unexpected data input path");
      return ts;
    }
  }
  return {attributes,generic,emit,fieldHelpers,crateUnit,macros};
}
