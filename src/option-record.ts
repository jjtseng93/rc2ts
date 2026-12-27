import {literal} from "./byte-scans";
import {outside,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {characterPredicate,diagnosticGuards,guardedSplit,simpleName} from "./option-helpers";
import {optionInputs,splitHeader} from "./option-inputs";
import {indent} from "./record-code";
import {recordFields} from "./record-fields";
import {recordItems} from "./record-functions";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {ensure} from "./sequence-expr";
import {splitBranch,type SplitLocals,type SplitPair} from "./split-record";
import type {ResolveUse} from "./use";

function ownedBranches(opts:string,types:Map<string,string>,keys:Row,notes:Row){
  function arm(row:Row,vars:SplitLocals):SplitPair{
    const c=new MethodSyntax(row);
    if(c.peek()==="{"){
      c.need("{","if",opts,".","namespaced_crates","&&");const id=c.take();
      ensure(vars.get(id)?.optional===false);
      c.need(".","starts_with","(");
      const delimiter=literal(c.take());c.need(")");
      const a=arm(c.group("{"),vars);c.need("else");const b=arm(c.group("{"),vars);c.need("}");c.done();
      ensure(a.optional.join()===b.optional.join());
      return {code:[
        "{","    if ("+opts+".namespaced_crates && "+vars.get(id)!.id+".startsWith("+delimiter+")) {",
        ...notes.splice(0).map(t=>"        "+t),"        return "+a.code+" as const;","    } else {",
        "        return "+b.code+" as const;","    }","}",
      ].join("\n"),optional:a.optional};
    }
    const values=parts(c.group("("));ensure(values.length===keys.length);c.done();
    const optional:boolean[]=[];
    const output=values.map((v,i)=>{
      const prop=keys[i];
      if(v.length===1&&v[0]==="None"){optional.push(true);return "None";}
      const some=v[0]==="Some";optional.push(some);
      if(some){ensure(v[1]==="("&&groupEnd(v,1)===v.length);v=v.slice(2,-1);}
      const path=shape(v,"PathBuf::from(@arg)"),copy=shape(v,"@arg.to_string()");
      ensure(path||copy||v.length===1);
      const arg=path?.arg??copy?.arg??v[0],x=vars.get(arg);
      ensure(x&&!x.optional);
      const k=path?"PathBuf":"String";
      ensure(!types.has(prop)||types.get(prop)===k);types.set(prop,k);
      const value=path?"PathBuf.from("+x.id+")":copy?"str.to_string("+x.id+")":x.id;
      return some?"Some("+value+")":value;
    });
    return {code:"["+output.join(", ")+"]",optional};
  }
  return arm;
}

export function optionProgram(tokens:Row,scope:RecordScope){
  const p=recordItems(tokens,false,false,{lifetime:true});
  ensure(p&&["Some","None","String","Option","Result","Ok","Err","ToString","format"].every(k=>scope.prelude(k))&&
    ["str","char","bool"].every(k=>scope.primitive(k)));
  optionInputs(scope,p.uses);
  const record=p.items.find(f=>f.row[f.start]==="struct"),entry=p.items.find(f=>f.vis&&f.row[f.start]==="fn");
  const helpers=p.items.filter(f=>f.row[f.start]==="fn"&&!f.vis);
  ensure(p.items.length===4&&record&&entry&&helpers.length===2&&record.vis===entry.vis&&["crate","pub","super"].includes(entry.vis));
  const definitions=helpers.map(v=>({row:v.row.slice(v.start),comments:v.comments}));
  const test=definitions.find(d=>d.row.includes("chars")),check=definitions.find(d=>d.row.includes("split_once"));
  ensure(test&&check&&test!==check);
  const predicate=characterPredicate(test.row),validate=guardedSplit(check.row,predicate.id);
  const rec=record.row.slice(record.start),fields=recordFields(rec.slice(3,-1)),header:Row=[];
  ensure(rec[2]==="{"&&fields.size);
  for(const f of fields.values()){
    const t=f.type.join("");ensure(!f.initial&&f.vis===entry.vis&&["Option<PathBuf>","Option<String>","String"].includes(t));
    header.push(simpleName(f.name)+": "+t+",");
  }
  const input=entry.row.slice(entry.start),row=input.filter(t=>!t.startsWith("//"));
  const h=splitHeader(row);ensure(h.record===rec[1]);
  for(const id of [h.id,h.arg,h.record,h.dcx,h.opts])simpleName(id);
  const body:Row=[],vars:SplitLocals=new Map([[h.arg,{id:h.arg,optional:false}]]),types=new Map<string,string>();
  let i=input.indexOf("{")+1;
  while(input[i]==="let"){
    const semi=outside(input,";",i),bind=shape(input.slice(i,i+7),"let(@a,@b)=");
    ensure(bind&&semi<input.length);
    const keys=[simpleName(bind.a),simpleName(bind.b)];
    ensure(bind.a!==bind.b&&keys.every(k=>!vars.has(k)&&![h.dcx,h.opts,validate.id,predicate.id].includes(k)));
    const raw=input.slice(i+7,semi),notes=raw.filter(t=>t.startsWith("//"));
    const expr=splitBranch(raw.filter(t=>!t.startsWith("//")),vars,ownedBranches(h.opts,types,keys,notes));
    body.push(...notes,"const ["+keys.join(", ")+"] = "+expr.code+";");
    keys.forEach((k,j)=>vars.set(k,{id:k,optional:expr.optional[j]}));
    i=semi+1;
  }
  while(input[i]?.startsWith("//"))body.push(input[i++]);
  const c=new MethodSyntax(input.slice(i)),texts=new Set([...vars].filter(([,v])=>!v.optional).map(([id])=>id));
  body.push(...diagnosticGuards(c,h.dcx,h.opts,texts,validate.id,predicate.id));
  c.need("Ok","(",h.record);
  const seen=new Set<string>(),members=parts(c.group("{")).map(r=>{
    const field=fields.get(r[0]),target=r.at(-1)!;
    ensure(field&&!seen.has(field.name)&&(r.length===1||r.length===3&&r[1]===":"));seen.add(field.name);
    const v=vars.get(target),t=types.get(target);
    ensure(v&&t&&field.type.join("")===(v.optional?"Option<"+t+">":t));
    return field.name===target?target:field.name+": "+target;
  });
  ensure(seen.size===fields.size);c.need(")","}");c.done();
  body.push("return Ok({ "+members.join(", ")+" });");
  const ts=[...p.header,
    'import { PathBuf, Diag, UnstableOptions, EarlyDiagCtxt, String, Option, str, Result, Some, None, Ok, Err, bool, Chars, is_ascii_alphabetic, is_ascii_alphanumeric } from "@rc2ts/host";',"",
    ...record.comments,"export interface "+h.record+" {",indent(header.join("\n")),"}","",
    ...entry.comments,"export function "+h.id+"(",
    "    "+h.dcx+": EarlyDiagCtxt,","    "+h.opts+": UnstableOptions,","    "+h.arg+": str,",
    "): Result<"+h.record+", Diag> {",indent(body.join("\n")),"}","",
    ...check.comments,validate.ts,"",...test.comments,predicate.ts,...p.footer,"",
  ].join("\n");
  return {ts,fields,id:h.id};
}
export function optionRecords(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["early_struct_fatal","chars","split_once","PathBuf"].every(id=>tokens.includes(id)))return;
  return optionProgram(tokens,resolver.recordIndex().scope).ts;
}
