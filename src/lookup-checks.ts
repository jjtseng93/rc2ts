// Crate-level table checks. A mutable table can be passed to a shared
// checker. Model iter().any with Array.some and retain nested set insertion
// loops, conditional queries and the actual order of emitted diagnostics.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {diagnosticInput} from "./lookup-diagnostics";
import {enumSlice} from "./lookup-static";
import {MethodSyntax} from "./method-syntax";
import {decl} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {tableColumns} from "./table-enum";
import {need} from "./traversal-model";
import {numericEnum} from "./unit-enum";
import type {Use} from "./use";

function inputs(ctx:RecordIndex,uses:Use[]){
  const {scope}=ctx,imports=new Set<string>();
  const diagnostics=new Map<string,ReturnType<typeof diagnosticInput>>();
  for(const u of uses){
    const b=scope.find(u.path);
    need(!u.glob&&u.local===u.path.at(-1)&&!imports.has(u.local)&&b&&
      sameBinding(scope.find([u.local]),b),"unresolved import "+u.local);
    imports.add(u.local);
    if(b.kind==="struct"&&u.path.slice(0,-1).join("::")==="crate::diagnostics")
      diagnostics.set(u.local,diagnosticInput(b));
  }
  function get(n:string){
    const b=scope.find([n]);
    need(b&&imports.delete(n),"missing import "+n);
    return b;
  }
  const ns=get("lang_items"),kind=get("LangItem"),lookup=kind.owner,policy=get("required"),ty=get("TyCtxt");
  const keys=get("CrateType"),hash=get("FxHashSet"),runtime=ty.owner.find(["DiagCtxtHandle"]);
  const queries=scope.find(["rustc_middle","queries"])?.owner.child("queries");
  need(ns.owner.child(ns.name)===lookup&&lookup.id==="rustc_attr_ir::lang_items"&&
    policy.owner.id==="rustc_middle::middle::lang_items"&&sameBinding(policy.owner.find(["LangItem"]),kind)&&
    ty.owner.id==="rustc_middle::ty::context"&&sameBinding(policy.owner.find(["TyCtxt"]),ty)&&
    keys.owner.id==="rustc_structures::crate_type"&&sameBinding(ty.owner.find(["CrateType"]),keys)&&
    runtime?.owner.id==="rustc_errors"&&queries?.find(["CrateNum"])?.owner.id==="rustc_span::def_id"&&
    sameBinding(queries.find(["LangItem"]),kind)&&(hash.hashSet||hash.external==="rustc_hash::FxHashSet"),"lookup inputs");
  signature(queries,"query crates(_:())->&'tcx [CrateNum]{");
  signature(queries,"query missing_lang_items(_:CrateNum)->&'tcx [LangItem]{");
  signature(ty.owner,"pub fn crate_types(self)->&'tcx [CrateType]{");
  signature(runtime.owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed{");
  signature(policy.owner,"pub fn required(tcx:TyCtxt<'_>,lang_item:LangItem)->bool{");
  need(ctx.recordExport?.(lookup,"LanguageItems","export class LanguageItems {")&&
    ctx.recordExport(lookup,"LangItem","export const LangItem:")&&
    ctx.recordExport(policy.owner,policy.name,"export function required("),"translated lookup providers");
  const call=lookup.source().calls.filter(({definition})=>definition.some((t,i)=>
    t==="enum"&&shape(definition.slice(i-1,i+3),"pub enum LangItem {")));
  need(call.length===1,"unresolved language table");
  const entries=tableColumns(call[0].row.slice(3,-1),3);
  const variants=new Set(entries.map(r=>r.variant)),getters=new Set(entries.map(r=>r.method));
  const {row,start}=decl(keys);
  need(keys.kind==="enum"&&row[start+2]==="{","crate discriminants");
  const model=numericEnum(keys.name,row.slice(start+3,-1),keys.owner.id+"::"+keys.name);
  for(const d of diagnostics.keys())imports.delete(d);
  const [name]=imports;
  need(imports.size===1&&typeName(name)===name,"missing slice binding");
  const binding=get(name),projection=enumSlice(binding,kind,variants);
  return {variants,getters,diagnostics,name,projection,keys:new Set(model.discriminants.keys()),
    publish(compat:string){
      const language=ctx.link(lookup),check=ctx.link(policy.owner),type=ctx.typeImport(scope,["CrateType"]);
      const slice=ctx.provide(binding.owner,"slice",projection.ts);
      const defs=[...diagnostics.values()];
      const input=ctx.inputs(scope,`import type { TyCtxt as Lookup } from "${check}";
import type { LangItem } from "${language}";
import type { CrateType } from "${type}";

export interface Diagnostics {
${defs.map(d=>d.field).join("\n")}
}
export type Diagnostic = ${defs.map(d=>d.event).join("\n    | ")};
export interface TyCtxt extends Lookup<unknown> {
    readonly diagnostics: Diagnostics;
    crate_types(): readonly CrateType[];
    crates(): readonly number[];
    missing_lang_items(krate: number): readonly LangItem[];
    dcx(): { emit_err(diagnostic: Diagnostic): void };
}
`);
      return [
        'import * as lang_items from "'+language+'";',
        'import { LangItem } from "'+language+'";',
        'import { '+name+' } from "'+slice+'";',
        'import { FxHashSet } from "'+compat+'";',
        'import { required } from "'+check+'";',
        'import { TyCtxt } from "'+input+'";',
        'import { CrateType } from "'+type+'";',
      ];
    }};
}
type Input=ReturnType<typeof inputs>;

function fn(entry:Entry,mutable:boolean){
  const {d:{row,attrs,start}}=entry,open=row.indexOf("{");
  const p=shape(row.slice(start,open),"fn @f(@cx:TyCtxt<'_>,@items:&"+(mutable?"mut ":"")+"lang_items::LanguageItems)");
  need(p&&!attrs.length&&shape(row.slice(0,start),mutable?"pub(crate)":"")&&row.at(-1)==="}","table function signature");
  return {cx:p.cx,items:p.items,f:p.f,c:new MethodSyntax(row.slice(open+1,-1)),
    header:(mutable?"export ":"")+"function "+typeName(p.f)+"("+typeName(p.cx)+": TyCtxt, "+typeName(p.items)+": lang_items.LanguageItems) {"};
}

function check(entry:Entry,m:Input){
  const {c,cx,items,header,f}=fn(entry,false);
  const locals=new Set([cx,items,"FxHashSet","CrateType","LangItem","required",m.name]);
  function local(){
    const n=typeName(c.take());
    need(!locals.has(n),"shadowed binding");
    locals.add(n);
    return n;
  }
  c.need("let");
  const condition=local();
  c.need("=",cx,".","crate_types","(",")",".","iter","(",")",".","any","(","|");
  const value=local();
  c.need("|","match","*",value);
  const out=[header,`    let ${condition} = ${cx}.crate_types().some(${value} => {`,`        switch (${value}) {`];
  for(const row of parts(c.group("{"))){
    const arm=new MethodSyntax(row);
    do{
      arm.need("CrateType","::");
      const key=arm.take();
      need(m.keys.delete(key),"invalid crate pattern");
      out.push("            case CrateType."+key+":");
    }while(arm.accept("|"));
    arm.need("=>");
    const answer=arm.take();
    need(answer==="true"||answer==="false","expected a boolean");
    arm.done();
    out.push("                return "+answer+";");
  }
  need(!m.keys.size,"non-exhaustive match");
  c.need(")",";","if","!",condition,"{","return",";","}","let","mut");
  const set=local();
  out.push("        }","    });","    if (!"+condition+") { return; }","",
    "    let "+set+" = FxHashSet.default<LangItem>();");
  c.need("=","FxHashSet","::","default","(",")",";","for","&");
  const krate=local();
  c.need("in",cx,".","crates","(","(",")",")",".","iter","(",")","{","for","&");
  const el=local();
  c.need("in",cx,".","missing_lang_items","(",krate,")",".","iter","(",")","{",set,".","insert","(",el,")",";","}","}");
  out.push(`    for (let ${krate} of ${cx}.crates()) {`,`        for (let ${el} of ${cx}.missing_lang_items(${krate})) {`,
    `            ${set}.insert(${el});`,"        }","    }","");
  locals.delete(el);locals.delete(krate);
  c.need("for","&");
  const item=local();
  c.need("in",m.name,".","iter","(",")","{","if",set,".","contains","(","&",item,")","&&","required","(",cx,",",item,")","&&",
    items,".","get","(",item,")",".","is_none","(",")","{");
  out.push(`    for (let ${item} of ${m.name}) {`,
    `        if (${set}.contains(${item}) && required(${cx}, ${item}) && ${items}.get(${item}) === null) {`);
  const used=new Set<string>();
  let prefix="            ";
  for(;;){
    const conditional=c.accept("if");
    if(conditional){
      c.need(item,"==","LangItem","::");
      const key=c.take();
      need(m.variants.has(key),"unknown language item");
      out.push(prefix+`if (${item} === LangItem.${key}) {`);
    }else out.push(prefix+"{");
    c.need("{",cx,".","dcx","(",")",".","emit_err","(");
    const name=c.take(),diag=m.diagnostics.get(name);
    need(diag,"unknown error type");
    used.add(name);
    if(!diag.unit)c.need("{","name",":",item,".","name","(",")","}");
    c.need(")",";","}");
    out.push(`                ${cx}.dcx().emit_err({ template: ${cx}.diagnostics.${name}`+
      (diag.unit?"":", name: LangItem.name("+item+")")+" });");
    if(!conditional)break;
    c.need("else");
    prefix="            } else ";
  }
  c.need("}","}");c.done();
  need(used.size===m.diagnostics.size,"unused diagnostic import");
  out.push("            }","        }","    }","}");
  return {f,out};
}

export function checkPlan(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!tokens.includes("missing_lang_items")||!tokens.includes("LangItem")||!tokens.includes("trim_missing"))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||plan.items.length!==2)return;
  const {items:[first,second],groups,notes}=plan,input=inputs(get(),groups.flat());
  const {c,cx,items,header}=fn(first,true),body=check(second,input);
  const preamble=notes(first.at),lines=[...notes(second.at),header];
  while(c.accept("if",items,".")){
    const getter=c.take();
    c.need("(",")",".","is_none","(",")","{",items,".","missing",".","push","(","LangItem","::");
    const key=c.take();
    need(input.getters.has(getter)&&input.variants.has(key),"unresolved language item");
    c.need(")",";","}");
    lines.push(`    if (${items}.${getter}() === null) {`,`        ${items}.missing.push(LangItem.${key});`,"    }");
  }
  c.need(items,".","trim_missing","(",")",";",body.f,"(",cx,",",items,")",";");c.done();
  lines.push("    "+items+".trim_missing();","    "+body.f+"("+cx+", "+items+");","}","",...notes(Infinity),...body.out,"");
  return {input,preamble,lines};
}
export function lookupChecks(tokens:Row,get:(()=>RecordIndex)|undefined,compat:string){
  const plan=checkPlan(tokens,get);
  if(plan)return [...plan.preamble,...plan.input.publish(compat),"",...plan.lines].join("\n");
}
