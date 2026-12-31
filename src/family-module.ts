import {bodyDeclarations,type FnItem,type ImplItem,type TraitItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import {FamilySlice,sliceTrait} from "./family-slice";
import {FamilyInputs,FamilyTypes,safe,simple,traitSource,type Family} from "./family-types";
import {FamilyValues} from "./family-values";
import type {Row} from "./item-syntax";
import {typeList,type Signature} from "./protocol-types";
import {indent} from "./record-code";
import type {RecordIndex} from "./record-index";

function equivalent(t:TraitItem,m:ImplItem){
  ensure(!m.negative&&!m.modifiers.length&&!m.vis&&!m.attrs.length&&!m.predicates.length&&!m.items.length&&
    m.trait?.kind==="path"&&m.self.row.length===1&&t.params.length+1===m.params.length&&
    m.params.every(p=>p.kind==="type"&&!p.attrs.length&&!p.default),"expected a blanket implementation");
  const key=m.self.row[0],args=m.trait.path.args[0],param=m.params.find(q=>q.name===key);
  ensure(param?.kind==="type"&&param.bounds.length===t.bounds.length&&args.length===t.params.length&&
    param.bounds.every((b,i)=>sameRow(b.row,t.bounds[i].row)),"incorrect blanket requirement");
  for(const [i,p] of t.params.entries()){
    const v=m.params.find(q=>q.name===p.name);
    ensure(p.kind==="type"&&v?.kind==="type"&&v.name!==key&&sameRow(args[i].row,[v.name])&&
      p.bounds.length===v.bounds.length&&p.bounds.every((b,j)=>sameRow(v.bounds[j].row,b.row)),
      "unverified blanket parameter");
  }
}
function method(s:Signature,self?:string){
  const args=s.labels.map((n,i)=>n+": "+s.args[i]);
  if(self)args.unshift("this: "+self);
  return (s.name==="new"?'"new"':s.name)+typeList(s.params)+"("+args.join(", ")+"): "+s.result;
}
function render(u:Family,values:FamilyValues){
  const {trait:t,args,params}=u,base=u.parents.slice(),name=t.name+"Impl";
  const hasSelf=t.items.some(m=>m.kind==="const"||m.kind==="fn"&&[...m.args.map(a=>a.type),m.result].some(x=>x?.row.includes("Self")));
  const executable=t.items.some(m=>m.kind==="fn"&&m.body);
  const own=(hasSelf||executable&&u.slot)&&!u.bindings.size?[u.slot?"Self extends "+u.self+" = "+u.self:"Self"]:[];
  const env={...u.env,vars:new Map(u.env.vars)};
  if(own.length)env.vars.set("Self","Self");
  const declarations=t.items.flatMap(m=>{
    if(m.kind==="type")return m.notes;
    if(m.kind==="const"){
      ensure(!m.attrs.length&&!m.init&&!m.mutable&&!m.vis&&!m.modifiers.length,"invalid family constant");
      return [...m.notes,"readonly "+safe(m.name)+": "+values.types.type(m.type,env)+";"];
    }
    ensure(m.kind==="fn"&&!m.vis,"invalid family member");
    const sig=u.methods.get(m.name)!;
    const header=method(own.length?values.types.familyMethod(m,env):sig,m.receiver&&m.body?(own.length?"Self":u.self):undefined);
    if(!m.body)return [...m.notes,(executable?"abstract ":"")+header+";"];
    const body=values.render(u,m,sig);
    return [...m.notes,header+" {\n"+indent(body)+"\n}"];
  });
  if(executable)base.push(name+typeList(args));
  else if(declarations.length)base.push("{\n"+indent(declarations.join("\n"))+"\n}");
  ensure(base.length,"empty family trait "+t.name);
  const rows=["export type "+t.name+typeList([...params,...executable?[]:own])+" = "+base.join(" & ")+";"];
  if(executable)rows.push("export abstract class "+name+typeList([...params,...own])+" {",indent(declarations.join("\n")),"}");
  return rows.join("\n");
}
export function familyModule(tokens:Row,get:()=>RecordIndex,strict=false){
  if(!tokens.includes("trait")||!tokens.some((v,i)=>v==="Self"&&tokens[i-1]==="=")||!tokens.includes("fn"))return;
  try{
    const items=bodyDeclarations(tokens),locals=new Map<string,TraitItem>();
    for(const t of items)if(t.kind==="trait"){
      ensure(!locals.has(t.name),"duplicate family name");
      locals.set(t.name,t);
    }
    const selected=[...locals.values()].find(t=>t.params.some(p=>p.row.includes("Self")&&p.row.includes("=")));
    if(!selected)return;
    const ctx=get(),scope=ctx.scope,c=selected.params[0];
    ensure(sameRow(scope.source().tokens,tokens.filter(t=>!t.startsWith("//")))&&c.kind==="type"&&c.bounds.length===1,
      "unindexed family source");
    const path=simple(c.bounds[0]),context=scope.find(path.segments),first=scope.find([selected.name]);
    ensure(context?.kind==="trait"&&context.name===path.segments[0]&&context.owner!==scope&&first,"invalid family context");
    const uses=items.flatMap(d=>{
      if(d.kind!=="use")return [];
      ensure(!d.vis&&!d.attrs.length&&!d.modifiers.length,"unsupported family import");
      return d.uses;
    });
    const input=new FamilyInputs(ctx,uses,first,context,safe(c.name));
    for(const t of locals.values()){
      const b=scope.find([t.name]);
      ensure(b?.owner===scope&&b.kind==="trait"&&t.items.every(m=>m.kind==="fn"||m.kind==="type"||m.kind==="const"),
        "invalid local family trait");
      input.local.add(t.name);
    }
    const callbacks=uses.flatMap(u=>{
      const b=scope.find([u.local]);
      return b?.owner===context.owner&&b.kind==="trait"&&b.name!==context.name?[traitSource(b)]:[];
    });
    ensure(callbacks.length<=1,"ambiguous family iterator bound");
    const types=new FamilyTypes(input,locals,callbacks[0]);
    const slices=new Map<string,FamilySlice>();
    for(const t of locals.values()){
      if(sliceTrait(t))slices.set(t.name,new FamilySlice(types,t));
      else types.declare(t);
    }
    const values=new FamilyValues(types);
    const lines:string[]=[],blankets=new Set<string>();
    for(const m of items){
      lines.push(...m.notes);
      if(m.kind==="use")continue;
      if(m.kind==="impl"){
        ensure(m.trait?.kind==="path"&&m.trait.path.segments.length===1&&!m.trait.path.qualifier&&
          !m.trait.path.call,"invalid family implementation");
        const key=m.trait.path.segments[0],t=locals.get(key);
        ensure(t,"nonlocal family implementation");
        const slice=slices.get(key);
        lines.push(...m.items.flatMap(i=>i.notes));
        if(slice)lines.push(slice.impl(m));
        else{
          ensure(!t.items.length&&!blankets.has(key),"unexpected family implementation");
          equivalent(t,m);
          blankets.add(key);
        }
      }else if(m.kind==="trait")lines.push(slices.get(m.name)?.render()??render(types.units.get(m.name)!,values));
      else throw SyntaxError("unexpected family item "+m.kind);
      lines.push("");
    }
    for(const t of locals.values())ensure(t.items.length||types.units.get(t.name)?.slot||blankets.has(t.name),"unproved family marker "+t.name);
    const imports=values.finish();
    if(types.runtime.has("Iterator"))types.imports.add("type Pull as Iterator");
    const collect=(key:string)=>[...types.imports].filter(k=>k.includes("@")?k.endsWith("@"+key):key==="pull")
      .map(k=>k.split("@")[0])
      .map(k=>k.startsWith("type ")&&types.runtime.has(k.slice(5))?k.slice(5):k);
    for(const [key,spec] of [["pull","@rc2ts/std-pull"],["cases","@rc2ts/std-cases"],["compat","@rc2ts/compat"],["context",ctx.relative(context.owner)]]){
      const names=collect(key);
      if(names.length)imports.push("import { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
    }
    imports.push(input.emit());
    return [...imports,"",...lines].join("\n");
  }catch(e){if(strict||!(e instanceof SyntaxError))throw e;}
}
