// Existing integer tuple structs can receive a verified bitflags! impl.
// Keep the wrapper and method syntax local, while method inputs and
// receiver operations use the same checked contracts as other modules.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {itemEnd} from "./rust";
import {type Row} from "./item-syntax";
import {type RecordBinding} from "./record-index";
import {type ResolveUse} from "./use";
import {typeName,structure} from "./record-fields";
import {indent} from "./record-code";
import {decl,members,method,scalar,type Type} from "./receiver-types";
import {id} from "./receiver-inputs";
import {inputAttributes} from "./input-data";
import {InputCalls} from "./input-calls";
import {InputContracts} from "./input-contracts";
import {InputPaths} from "./input-paths";
import {implementation} from "./input-operations";
import {constrain,inputType,sameBinding} from "./input-shapes";
import {copied} from "./input-traits";

type Plan=NonNullable<ReturnType<typeof implementationItems>>;
function emit(plan:Plan,resolve:ResolveUse,compat:string){
  const ctx=resolve.recordIndex!(),{scope}=ctx,contracts=new InputContracts(ctx);
  const macros=plan.groups.flat().filter(u=>resolve.isDerive?.(u.local,[]));
  const derived=new Set<string>(),attributes=inputAttributes(scope,macros,derived);
  const groups=plan.groups.map(g=>g.filter(u=>!macros.includes(u))).filter(g=>g.length);
  const paths=new InputPaths(ctx,groups),builtin=new Set<string>();
  const names=new Set<string>(),masks=new Map<string,RecordBinding>(),output:Row=[];
  for(const u of plan.groups.flat()){
    if(u.glob||u.selfImport||names.has(typeName(u.local)))throw SyntaxError("invalid record import");
    names.add(u.local);
  }
  const header=plan.notes(plan.items[0].at);
  function mask(b:RecordBinding,storage:string,invocation:Entry){
    const {name,flags}=b,{d,at}=invocation;
    if(!flags?.contains||!flags.values.size||d.row.join(" ")!==flags.source||
       !["u8","u16","u32"].includes(storage)||!scope.primitive(storage))
      throw SyntaxError("unverified flag storage "+name);
    const base="BitFlags"+storage.slice(1);
    builtin.add(base);
    masks.set(name,b);
    const lines:Row=[];
    let cursor=d.row.indexOf("{")+6;
    for(const [key,value] of flags.values){
      if(["prototype","name","length","caller","arguments","constructor","__proto__"].includes(key)||
         d.row[cursor]!=="const"||d.row[cursor+1]!==key)throw SyntaxError("invalid flag member "+key);
      lines.push(...plan.notes(at+cursor+1),"static get "+key+"() { return "+value+"; }");
      cursor=itemEnd(d.row,cursor);
    }
    if(cursor!==d.row.length-2)throw SyntaxError("unexpected flag members");
    output.push('export class '+name+' extends '+base+'<"'+name+'"> {',indent(lines.join("\n")),"}","");
  }
  function display(row:Row,t:Type){
    if(!t.binding&&scalar(t.name)){
      builtin.add(t.name);
      return t.name;
    }
    if(t.binding&&sameBinding(masks.get(t.binding.name),t.binding)){
      if(t.args.length||row.length!==1||row[0]!==t.binding.name)throw SyntaxError("unmapped local wrapper");
      return t.binding.name;
    }
    return paths.type(row,t);
  }
  function record(b:RecordBinding,item:Entry,block:Entry){
    const {d,at}=block,model=implementation(scope,d);
    const fields=structure(item.d),lines:Row=[],seen=new Set<string>(["constructor"]);
    if(block.kind!=="impl"||!fields?.size||!sameBinding(b,model.b)||model.params.length||model.receiver.length!==1||
        model.receiver[0]!==b.name||d.vis)throw SyntaxError("invalid record implementation");
    const params:Row=[];
    for(const [key,f] of fields){
      if(seen.has(key)||f.vis!=="pub"||f.initial)throw SyntaxError("unsupported record field "+key);
      const t=inputType(scope,f.type,model.vars);
      if(t.borrow||!copied(t)||t.binding&&!sameBinding(masks.get(t.binding.name),t.binding))
        throw SyntaxError("expected a copyable mask or scalar field");
      seen.add(key);
      params.push("public "+typeName(key)+": "+display(f.type,t));
    }
    lines.push(...plan.notes(item.at+item.d.row.length),"constructor("+params.join(", ")+") {}");
    let cursor=at+model.open+1;
    lines.push(...plan.notes(cursor),...attributes(d));
    for(const entry of members(d.row,model.open)){
      const fn=method(entry,false,true);
      if(!fn?.body||!fn.receiver||fn.receiver==="mut"||fn.receiver==="value"&&!copied(model.self)||
         entry.vis!=="pub"||entry.row[entry.start]!=="fn"||seen.has(fn.name))throw SyntaxError("unsupported record method");
      seen.add(fn.name);
      const vars=constrain(scope,fn.generics,fn.predicates,model.vars);
      if(fn.receiverLifetime)inputType(scope,["'",fn.receiverLifetime],vars);
      contracts.bounds(vars);
      const calls=new InputCalls(scope,vars,contracts,paths.runtime,!!resolve.cfg?.has("debug_assertions"));
      calls.bindThis(model.self,masks);
      const args=fn.params.map(p=>{
        const t=inputType(scope,p.type,vars);
        contracts.observe(t,vars);
        calls.bind(p.name,t,p.mutable);
        return typeName(p.name)+": "+display(p.type,t);
      });
      const result=inputType(scope,fn.result,vars);
      contracts.observe(result,vars);
      const suffix=result.name==="()"?"":": "+display(fn.result,result);
      const start=cursor+entry.row.length-fn.body.length-1;
      lines.push("",...plan.notes(start),...attributes(entry));
      const body=calls.body(fn.body,result,end=>plan.notes(start+end));
      const generics=contracts.generics(vars,paths.bound);
      lines.push("public "+typeName(fn.name)+generics+"("+args.join(", ")+")"+suffix+" {",indent(body),"}");
      cursor+=entry.row.length;
    }
    output.push("export class "+b.name+" {",...lines.map(line=>line?indent(line):""),"}","");
  }
  for(let i=0;i<plan.items.length;i++){
    const item=plan.items[i],{kind,d,at}=item,{row,start}=d,block=plan.items[++i];
    const name=typeName(row[start+1]),b=scope.find([name]);
    if(!block||kind!=="struct"||d.vis!=="pub"||names.has(name)||!b||b.kind!=="struct"||b.owner!==scope||
       decl(b).row.join(" ")!==row.join(" "))throw SyntaxError("unexpected flag record "+name);
    names.add(name);
    paths.exclude.add(id(b));
    output.push(...plan.notes(at+start+1),...attributes(d,true));
    if(row[start+2]==="("&&row[start+4]===")"&&row[start+5]===";"&&row.length===start+6)
      mask(b,row[start+3],block);
    else record(b,item,block);
  }
  if(!masks.size||macros.some(u=>!derived.has(u.local))||[...builtin].some(n=>names.has(n)))
    throw SyntaxError("incomplete flag imports");
  const imports=macros.length?resolve({uses:macros,modules:[],derives:derived},[]):[];
  if(imports.some(line=>!line.startsWith("import type { ")))throw SyntaxError("unexpected flag derive");
  const named="import { "+[...builtin].join(", ")+" } from "+JSON.stringify(compat)+";";
  const extra=macros.length?{names:macros.map(u=>u.local),exports:imports.map(s=>s.replace(/^import /,"export ")+"\n")}:undefined;
  const source=[...header,...paths.render(contracts,extra),named,"",...output,...plan.notes(Infinity)];
  contracts.publish(paths.exclude);
  return source.join("\n").trimEnd()+"\n";
}

export function flagRecords(tokens:Row,resolve:ResolveUse,compat:string){
  if(!tokens.includes("struct")||!tokens.includes("impl")||!tokens.includes("!")||!tokens.includes("fn"))return;
  const plan=implementationItems(tokens,["struct","impl","!"]);
  if(!plan||!plan.items.some(item=>item.kind==="struct"&&item.d.row[item.d.start+2]==="(")||
     !plan.items.some(item=>!["struct","impl"].includes(item.kind)&&item.d.row.includes("!")))return;
  return emit(plan,resolve,compat);
}
