// The configured tracing macro selects a level and target. Values are
// borrowed by a subscriber only after the optional sink is known to exist.
import {ensure} from "./body-inputs";
import {parts,type Row} from "./item-syntax";
import {groupEnd,identifierName,identifierToken} from "./rust-tokens";
import {stringToken} from "./record-code";
import {plain,primitive,show,unit,value,type Signature,type Term,type Value} from "./body-values";
import {plainCopy} from "./body-container-calls";
import {BodyObligations} from "./body-obligations";
import {bodyDeclaration,type Item,type FnItem} from "./body-declarations";
import type {BodyType} from "./body-type";
import {metadataAttribute} from "./item-attributes";
import {brace,parseArg,type BodyExpressions} from "./body-expressions";
import type {StandardBindings} from "./body-standard-bindings";
import type {Path} from "./body-syntax";
import type {Use} from "./use";
import type {RecordScope} from "./record-index";

type Macro=NonNullable<ReturnType<RecordScope["macro"]>>;
type Span={level:string;skip:Set<string>;skipAll:boolean;ret:boolean};
type Import={macro:Macro;used:boolean};
type Style="debug"|"display"|"value";
const quote=(s:string)=>JSON.stringify(s);
const same=(a:Row,b:Row)=>a.length===b.length&&a.every((t,i)=>t===b[i]);
function verified(m:Macro|undefined):m is Macro{
  if(!m||m.owner.local||!m.owner.registry)return false;
  if(m.name==="instrument")return m.attribute===true&&m.owner.id==="tracing_attributes"&&
    /^tracing-attributes-0\.1\.\d+$/.test(m.owner.registry);
  return ["debug","trace"].includes(m.name)&&!m.attribute&&!!m.rules.length&&
    m.owner.id==="tracing::macros"&&/^tracing-0\.1\.\d+$/.test(m.owner.registry);
}
function options(input:Row):Span{
  const keys=new Set<string>(),skip=new Set<string>();
  let level="info";
  for(const part of parts(input,true)){
    const key=part[0];
    ensure(key&&!keys.has(key),"duplicate or empty instrument argument");
    keys.add(key);
    if(key==="level"&&part.length===3&&part[1]==="="){
      const text=stringToken(part[2])?.toLowerCase();
      ensure(text&&["trace","debug","info","warn","error"].includes(text),"unsupported span level");
      level=text;
    }else if(key==="skip"&&part[1]==="("&&groupEnd(part,1)===part.length){
      for(const name of parts(part.slice(2,-1))){
        ensure(name.length===1&&identifierToken(name[0]),"invalid skipped parameter");
        const id=identifierName(name[0]);
        ensure(!skip.has(id),"duplicate skipped parameter "+id);
        skip.add(id);
      }
    }else ensure((key==="skip_all"||key==="ret")&&part.length===1,"unsupported instrument option "+key);
  }
  ensure(!keys.has("skip_all")||!keys.has("skip"),"conflicting span skip options");
  return {level,skip,skipAll:keys.has("skip_all"),ret:keys.has("ret")};
}
function fieldName(row:Row){
  ensure(row.length%2===1&&row.every((t,i)=>i%2?t===".":identifierToken(t)),"invalid tracing field");
  return row.filter((_,i)=>!(i%2)).map(identifierName).join(".");
}
function field(row:Row){
  const eq=row.indexOf("=");
  const source=eq<0?row:row.slice(eq+1);
  const style:Style=source[0]==="?"?"debug":source[0]==="%"?"display":"value";
  const expr=style==="value"?source:source.slice(1);
  const name=fieldName(eq<0?expr:row.slice(0,eq));
  ensure(expr.length&&expr[0]!=="_","missing field value "+name);
  return {name,style,expr};
}
function derived(t:Term){
  if(!t.binding||!t.def)return false;
  const owner=t.binding.owner;
  const paths=t.def.attrs.filter(a=>a[0]==="derive"&&a[1]==="(").flatMap(a=>parts(a.slice(2,-1)));
  return paths.filter(p=>same(p,["Debug"])).length===1&&owner.prelude("Debug")&&
    !owner.macro(["Debug"])&&!owner.find(["Debug"]);
}
function fmtType(owner:RecordScope,t:BodyType|undefined,name:"Formatter"|"Result"){
  if(t?.kind!=="path"||t.path.qualifier||t.path.call||t.path.args.slice(0,-1).some(a=>a.length))return false;
  const args=t.path.args.at(-1)!,b=owner.find(t.path.segments);
  return b?.external==="core::fmt::"+name&&b.owner.id==="core::fmt"&&!b.owner.local&&
    (name==="Formatter"?b.kind==="struct"&&(!args.length||args.length===1&&args[0].kind==="lifetime"&&
      args[0].name==="_"):b.kind==="type"&&!args.length);
}
function formatting(input:Term,style:Style,space:StandardBindings){
  const t=plain(input),name=style==="display"?"Display":"Debug";
  const hit=space.infer.externalImplementation(t,b=>b.kind==="trait"&&!b.owner.local&&
    b.owner.id==="core::fmt"&&b.external==="core::fmt::"+name);
  if(!hit)return false;
  new BodyObligations(space.infer).checkImplementation(t,hit);
  const impl=bodyDeclaration(hit.impl,{signaturesOnly:true});
  if(impl.kind!=="impl"||impl.modifiers.length||impl.vis||impl.items.length!==1||
     !impl.attrs.every(a=>metadataAttribute(a)))return false;
  const fn=impl.items[0];
  if(fn.kind!=="fn"||fn.name!=="fmt"||fn.vis||fn.row.at(-1)!=="}"||fn.params.length||fn.predicates.length||
     fn.modifiers.length||fn.variadic||fn.receiver?.kind!=="shared"||fn.receiver.type||fn.receiver.lifetime||
     fn.args.length!==1||fn.args[0].attrs.length||!fn.attrs.every(a=>metadataAttribute(a)))return false;
  const arg=fn.args[0].type;
  return arg.kind==="reference"&&arg.mutable&&!arg.lifetime&&fmtType(hit.owner,arg.target,"Formatter")&&
    fmtType(hit.owner,fn.result,"Result");
}
function accepts(t:Term,style:Style,space:StandardBindings):boolean{
  if(t.pointee)return accepts(t.pointee,style,space);
  if(t.parameter||t.region)return false;
  if(t.def||t.binding){
    if(style==="value")return false;
    if(t.binding&&(style==="display"||!derived(t)))return formatting(t,style,space);
    if(style!=="debug"||!t.binding&&!space.debugging.has(t.name))return false;
    return t.args.every(a=>a.region||accepts(a,style,space));
  }
  if(t.container)return style==="debug"&&(t.container.kind!=="Cell"||plainCopy(t.args[0]))&&
    accepts(t.args[0],style,space);
  if(primitive(t.name)||t.name==="String")return true;
  if(t.name==="Box")return accepts(t.args[0],style,space);
  return style==="debug"&&["Option","Result","Vec","slice","array","tuple","()"].includes(t.name)&&
    t.args.every(a=>accepts(a,style,space));
}
function payload(v:Value){
  ensure(!v.lease&&v.handle!=="fresh","unverified guard in tracing payload");
  return v.ts+(v.type.borrow==="mut"&&v.type.name==="String"?".text":"");
}
// The subscriber receives the original pattern and handles, including
// repeated captures. Explicit expressions retain source order and run once.
function message(pattern:string,rows:Row[],read:(row:Row)=>Value,space:StandardBindings){
  const args:Value[]=[],names:Row=[],indices=new Map<string,number>(),used=new Set<number>();
  for(const row of rows){
    const key=identifierToken(row[0])&&row[1]==="="?identifierName(row[0]):"";
    ensure(key?!indices.has(key):!indices.size,"invalid named trace argument "+key);
    if(key)indices.set(key,args.length);
    names.push(key);
    args.push(read(key?row.slice(2):row));
  }
  let next=0;
  for(const match of pattern.matchAll(/\{\{|\}\}|\{([\p{ID_Start}_]\p{ID_Continue}*|\d*?)(?::(#?\?))?\}|[{}]/gu)){
    const [token,key,debug]=match;
    if(token==="{{"||token==="}}")continue;
    ensure(key!==undefined,"unsupported trace format "+token);
    let index=indices.get(key);
    if(index===undefined){
      if(!key||/^\d+$/.test(key)){
        index=key?Number(key):next++;
        ensure(index<rows.length&&!names[index],"missing positional trace argument");
      }else{
        index=args.length;
        names.push(key);
        indices.set(key,index);
        args.push(read([key]));
      }
    }
    ensure(accepts(args[index].type,debug?"debug":"display",space),"unverified trace format "+show(args[index].type));
    used.add(index);
  }
  ensure(used.size===args.length,"unused trace argument");
  const values=args.map(payload);
  return {value:values.length===0?"null":values.length===1?values[0]:"["+values.join(", ")+"]",
    names:indices.size?JSON.stringify(names):undefined};
}

export class BodyTracing{
  private readonly imports=new Map<string,Import>();
  private readonly spans=new Map<FnItem,Span>();
  private readonly helpers=new Map<string,string>();
  private readonly scope:RecordScope;
  constructor(private readonly space:StandardBindings){this.scope=space.ctx.scope;}
  register(u:Use){
    const macro=this.scope.macro(u.path);
    if(!verified(macro))return false;
    const local=this.scope.macro([u.local]);
    ensure(!this.imports.has(u.local)&&local?.name===macro.name&&local.owner===macro.owner,
      "unresolved tracing import "+u.local);
    this.imports.set(u.local,{macro,used:false});
    return true;
  }
  private resolve(path:Row){
    const m=this.scope.macro(path);
    if(!verified(m))return;
    const input=path.length===1?this.imports.get(path[0]):undefined;
    if(input){
      ensure(input.macro.owner===m.owner&&input.macro.name===m.name,"ambiguous tracing macro "+path[0]);
      input.used=true;
    }
    return m;
  }
  private helper(name:string){
    const prior=this.helpers.get(name);
    if(prior)return prior;
    let local="$"+name;
    while(this.space.used.has(local))local="$"+local;
    this.space.used.add(local);
    this.helpers.set(name,local);
    return local;
  }
  attribute(d:Item,a:Row){
    if(d.kind!=="fn"||!identifierToken(a[0]))return false;
    let i=1;
    const path=[identifierName(a[0])];
    while(a[i]==="::"&&identifierToken(a[i+1])){path.push(identifierName(a[i+1]));i+=2;}
    if(this.resolve(path)?.name!=="instrument")return false;
    ensure(!d.modifiers.length&&!this.spans.has(d)&&(i===a.length||a[i]==="("&&groupEnd(a,i)===a.length),
      "invalid or duplicate instrument on "+d.name);
    this.spans.set(d,options(a.slice(i+1,-1)));
    return true;
  }
  open(sig:Signature,expr:BodyExpressions){
    const {fn}=sig,span=this.spans.get(fn);
    if(!span)return;
    this.spans.delete(fn);
    const vars:Row=[];
    if(fn.receiver)vars.push("self");
    for(const a of fn.args){
      const p=a.pattern;
      if(p.kind==="wild"||span.skipAll)continue;
      ensure(p.kind==="binding"&&!p.byRef&&!p.sub&&!p.pinned,"unsupported instrument destructuring");
      vars.push(p.name);
    }
    for(const key of span.skip)ensure(vars.includes(key),"unknown skipped parameter "+key);
    const fields:Row=[];
    if(!span.skipAll)for(const name of vars){
      if(span.skip.has(name))continue;
      const v=expr.locals.get(name);
      ensure(v&&name!=="__proto__"&&accepts(v.type,"debug",this.space),"unverified span parameter "+name);
      fields.push(quote(name)+": "+payload(v));
    }
    const start=quote(fn.name)+", { "+fields.join(", ")+" }";
    const meta=JSON.stringify({level:span.level,target:this.scope.id});
    if(span.ret)ensure(accepts(sig.result,"debug",this.space),"unverified span return "+show(sig.result));
    const end=expr.fresh(),call=this.helper("span"),ret=span.ret?expr.fresh():"";
    return (lines:Row)=>{
      // A local invocation retains one native call target per Rust body.
      // The return observer runs only after successful completion.
      const setup=["const "+end+" = "+call+"("+start+", "+meta+");"];
      if(ret){
        setup.push("let "+ret+": { value: "+this.space.spelling(sig.result)+" } | undefined;");
        lines=[ret+" = { value: (() => "+brace(lines)+")() };","return "+ret+".value;"];
      }
      return [...setup,"try "+brace(lines)+" finally "+brace([end+"("+ret+");"])];
    };
  }
  event(path:Path,input:Row,expr:BodyExpressions){
    const m=this.resolve(path.segments);
    if(!m||m.name==="instrument")return;
    ensure(!path.qualifier&&!path.args.some(a=>a.length)&&input.length,"invalid tracing path");
    const out=this.scope.expand(path.segments,input),root=out?.[0];
    ensure(out&&root?.split("@")[0]==="$crate:"+m.owner.registry,"unresolved tracing expansion");
    const head=[root,"::","event","!","(","target",":","module_path","!","(",")",",",root,"::","Level","::",m.name.toUpperCase(),","];
    ensure(same(out,[...head,...input,")"])||same(out,[...head,"{",...input,"}",")"]),"unsupported tracing expansion");
    const rows=parts(input,true),messageAt=rows.findIndex(r=>r.length===1&&stringToken(r[0])!==undefined);
    const read=(r:Row)=>{
      ensure(r.length,"empty tracing argument");
      const pre:Row=[],v=expr.expr(parseArg(r),pre,undefined,true);
      ensure(!pre.length,"tracing argument requires unconditional setup");
      return v;
    };
    // valueset_all! prepends the message when it reaches the remaining
    // format arguments. The message expressions run before the fields.
    const pattern=messageAt<0?"":stringToken(rows[messageAt][0])!;
    const arg=message(pattern,messageAt<0?[]:rows.slice(messageAt+1),read,this.space);
    const names=new Set<string>(),fields:Row=[];
    for(const row of messageAt<0?rows:rows.slice(0,messageAt)){
      const f=field(row);
      ensure(!names.has(f.name)&&(messageAt<0||f.name!=="message"),"duplicate tracing field "+f.name);
      names.add(f.name);
      const v=read(f.expr);
      ensure(accepts(v.type,f.style,this.space),"unverified tracing field "+f.name);
      fields.push("{ name: "+quote(f.name)+", style: "+quote(f.style)+", value: "+payload(v)+" }");
    }
    const meta=JSON.stringify({level:m.name,target:this.scope.id});
    const call=this.helper("trace")+"("+meta+", "+quote(pattern)+")?.(";
    const params=[arg.value];
    if(fields.length||arg.names)params.push(fields.length?"["+fields.join(", ")+"]":"undefined");
    if(arg.names)params.push(arg.names);
    return value(unit,call+params.join(", ")+")");
  }
  publish(){
    for(const [key,u] of this.imports)ensure(u.used,"unconsumed tracing import "+key);
    ensure(!this.spans.size,"instrumented body missing");
    const imports=Array.from(this.helpers,([name,local])=>name+" as "+local);
    return imports.length?['import { '+imports.join(", ")+' } from "@rc2ts/flow";']:[];
  }
}
