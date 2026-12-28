// Two-level enum matches over a tuple. Each alternative gets a fresh set
// of bindings. Only the first successful pair may feed the arm's body.
import {basename} from "node:path";
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {arms} from "./query-patterns";
import {memberName,typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Notes=(end:number)=>Row;
type Case={name:string,type:string,fields:Map<string,string>,docs:Row};
type Model={name:string,params:Row,ty:string,outer:boolean,cases:Map<string,Case>,docs:Row};
type Field={type:string,slot:string,mode:string};
type Slots=Map<string,Field>;

function model(item:Entry,outer:boolean,notes:Notes):Model{
  const {row}=item.d,docs=notes(item.at+1);
  const c=new MethodSyntax(row);
  c.need("#");
  const derive=c.group("[");
  need(shape(derive,"derive(Debug,Hash,Eq,PartialEq,Clone)")||
       shape(derive,"derive(Debug,Hash,Eq,PartialEq,PartialOrd,Ord,Clone)"),"standard enum derives");
  c.need("pub","enum");
  const name=typeName(c.take()),params:Row=[];
  c.need("<");
  do{params.push(typeName(c.take()));}while(c.accept(","));
  c.need(">");
  distinct([...params,"Vec","usize","V",name]);
  const ty=name+"<"+params.join(", ")+">";
  const cases=new Map<string,Case>();
  let offset=item.at+row.length-c.rest().length+1;
  for(const branch of parts(c.group("{"))){
    offset+=branch.length+1;
    const b=new MethodSyntax(branch),key=memberName(b.take()),fields=new Map<string,string>();
    need(!cases.has(key)&&key!=="constructor","duplicate enum member");
    let type="null";
    if(b.peek()==="{"){
      for(const field of parts(b.group("{"))){
        const [id,colon,t]=field;
        need(!outer&&field.length===3&&memberName(id)===id&&!fields.has(id)&&colon===":"&&
          (params.includes(t)||t==="usize"),"named fields of a nested variant");
        fields.set(id,t);
      }
      need(fields.size,"empty field group");
      type="{ "+Array.from(fields,([id,t])=>id+": "+t).join(", ")+" }";
    }else if(b.peek()==="("){
      const path=b.group("(");
      type=path.join("").replaceAll(",",", ");
      need(outer||type==="Vec<"+ty+">","recursive vector");
    }
    b.done();
    cases.set(key,{name:key,type,fields,docs:notes(offset-1)});
  }
  c.done();
  need(cases.size,"nonempty enum");
  return {name,params,ty,outer,cases,docs};
}
function vectorCases(m:Model){
  return Array.from(m.cases.values()).filter(v=>v.type.startsWith("Vec<")).map(v=>JSON.stringify(v.name)).join(" | ");
}
function declaration(m:Model){
  const vectors=vectorCases(m);
  const lines=[...m.docs,"export type "+m.ty+" = "+(m.outer?"Nested":"Enum")+"<{"];
  for(const v of m.cases.values())lines.push(...v.docs,"    "+v.name+": "+v.type+",");
  lines.push("}"+(vectors?", "+vectors:"")+">;","");
  return lines;
}

// Derive constructor signatures and uniform named slots from the fields.
// Pattern operands and actual values must remain distinct in the TS types.
function constructors(m:Model,models:Map<string,Model>){
  const keys=new Set(Array.from(m.cases.values()).flatMap(v=>[...v.fields.keys()]));
  const out=["export const "+m.name+"Ctor = {"];
  for(const v of m.cases.values()){
    const tag=JSON.stringify(v.name),prefix="    "+v.name;
    if(v.type==="null"){
      out.push(prefix+": "+(m.outer?"layered":"tagged")+"("+tag+", null),");
    }else if(v.fields.size){
      const params=m.params.filter(p=>Array.from(v.fields.values()).includes(p));
      const generic=params.length?"<"+params.join(", ")+">":"";
      const fields=Array.from(keys,key=>key+": "+(v.fields.has(key)?"v."+key:"null"));
      out.push(prefix+generic+"(v: "+v.type+") { return tagged("+tag+", { "+fields.join(", ")+" }) },");
    }else{
      let constraint=v.type;
      for(const param of m.params)constraint=constraint.replace(new RegExp("\\b"+param+"\\b","g"),"unknown");
      const vectors=m.outer&&vectorCases(models.get(v.type)!);
      const pattern=vectors?" | { kind: "+vectors+", slot: string, data: null, list: null }":"";
      out.push(prefix+"<V extends "+constraint+" | Bind"+pattern+">(v: V) { return "+(m.outer?"layered":"listed")+"("+tag+", v) },");
    }
  }
  out.push("};","");
  return out;
}

function glue(module:string,models:Map<string,Model>,root:Model,slots:Slots){
  const names=Array.from(models.values(),m=>m.name),params="<"+root.params.join(", ")+">";
  const lines=[
    'import { PairMatch, bindSlot, Bind, tagged, listed, layered, PatternVec as Vec } from "@rc2ts/collections/match";',
    'import type { '+names.join(", ")+' } from "./'+module+'";',
    'export { type EnumRecord as Enum, type NestedRecord as Nested, PatternVec as Vec } from "@rc2ts/collections/match";',
    'export type usize = number;',
    'export function vec<T>(a: T, b: T) { return Vec.from(a, b) }',"",
    ...["_",...slots.keys()].map(n=>'export const '+n+' = bindSlot("'+n+'");'),"",
    "class Bindings"+params+" extends PairMatch {",
    ...Array.from(slots,([n,f])=>"    get "+n+"() { return this."+f.mode+"<"+f.type+">("+n+") }"),
    "}","export function match"+params+"(l: "+root.ty+", r: "+root.ty+") { return new Bindings"+params+"(l, r) }","",
    ...Array.from(models.values()).flatMap(m=>constructors(m,models))
  ];
  return lines.join("\n");
}

function branch(c:MethodSyntax,m:Model){
  c.need(m.name,"::");
  const name=c.take(),v=m.cases.get(name);
  need(v&&!v.fields.size,"expected unit or tuple variant "+name);
  return v;
}
function pattern(row:Row,ty:string,models:Map<string,Model>,slots:Slots,held:Slots,avoid:Set<string>):{text:string,path:string}{
  if(row.length===1&&row[0]==="_"){
    need(!ty.startsWith("Vec<"),"named vector binding");
    return {text:"_",path:""};
  }
  const m=models.get(ty),c=new MethodSyntax(row);
  if(row[1]!=="::"){
    const mode=m?(m.outer?"outer":"inner"):"vector";
    const ref=c.accept("ref"),mut=c.accept("mut"),id=typeName(c.take());
    c.done();
    need(!held.has(id)&&(!ref||mut)&&mut===(mode==="vector"),"invalid repeated binding or borrow");
    let slot=id,i=0;
    while(avoid.has(slot)||slots.has(slot)&&slots.get(slot)!.type!==ty)slot=id+(++i);
    const f={slot,type:ty,mode:ref?"ref":mode};
    held.set(id,f);slots.set(slot,{...f,mode});
    return {text:slot,path:""};
  }
  need(m,"unsupported vector destructuring");
  const v=branch(c,m),text=m.name+"."+v.name;
  if(v.type==="null"){c.done();return {text,path:v.name};}
  const sub=pattern(c.group("("),v.type,models,slots,held,avoid);
  c.done();
  return {text:text+"("+sub.text+")",path:v.name+(sub.path?"/"+sub.path:"")};
}

function action(body:Row,m:Model,models:Map<string,Model>,held:Slots,method:string){
  const c=new MethodSyntax(body),out:Row=[];
  function read(id:string){
    const f=held.get(id);
    need(f,"unbound variable "+id);
    return f;
  }
  function move(id:string,ty:string,mode:string){
    const f=read(id);
    need(f.type===ty&&f.mode===mode,"incompatible pattern value "+id);
    held.delete(id);
    return "m."+f.slot;
  }
  function value(ty:string):string{
    const model=models.get(ty);
    if(!model){
      if(c.accept("vec","!","[")){
        const elem=ty.slice(4,-1),a=move(c.take(),elem,"inner");
        c.need(",");
        const b=move(c.take(),elem,"inner");c.need("]");
        return "vec("+a+", "+b+")";
      }
      return move(c.take(),ty,"vector");
    }
    if(c.peek()===model.name){
      const v=branch(c,model),text=model.name+"."+v.name;
      if(v.type==="null")return text;
      c.need("(");const payload=value(v.type);c.need(")");
      return text+"("+payload+")";
    }
    const bound=move(c.take(),ty,model.outer?"outer":"inner");
    if(model.outer&&c.accept(".",method,"(")){
      const v=branch(c,m);
      need(v.type==="null","recursive unit argument");
      c.need(")");
      return method+"("+bound+", "+m.name+"."+v.name+")";
    }
    return bound;
  }
  if(body[1]==="."&&["append","push"].includes(body[2])){
    const dst=read(c.take());
    need(dst.mode==="vector","mutable receiver");
    c.need(".");const call=c.take();c.need("(");
    const src=call==="append"?move(c.take(),dst.type,"ref"):move(c.take(),dst.type.slice(4,-1),"inner");
    c.need(")",";");
    out.push("m."+dst.slot+"."+call+"("+src+");");
  }
  out.push("return "+value(m.ty));
  c.done();
  return out;
}

function methods(entry:Entry,models:Map<string,Model>,root:Model,notes:Notes,slots:Slots,avoid:Set<string>){
  const {row}=entry.d,c=new MethodSyntax(row),lines:Row=[];
  const params="<"+root.params.join(", ")+">",ty=root.ty,head=row.indexOf("{");
  need(shape(row.slice(0,head),"impl"+params+" "+ty),"generic enum implementation");
  c.need(...row.slice(0,head+1));
  const seen=new Set<string>(),paths:Row=[];
  for(const v of root.cases.values()){
    if(v.type==="null")paths.push(v.name);
    else for(const key of models.get(v.type)!.cases.keys())paths.push(v.name+"/"+key);
  }
  function at(){return entry.at+row.length-c.rest().length}
  const accepts=(path:string,pattern:string)=>!pattern||path===pattern||path.startsWith(pattern+"/");
  while(c.peek()!=="}"){
    const first=at();
    c.need("pub","fn");
    const method=typeName(c.take());
    need(!seen.has(method)&&!avoid.has(method)&&!slots.has(method),"method name collision");
    seen.add(method);avoid.add(method);
    const header=c.rest(),open=header.indexOf("{"),rhs=typeName(header[3]);
    need(shape(header.slice(0,open),"(self,"+rhs+":"+ty+")->"+ty),"binary enum method");
    c.need(...header.slice(0,open+1),"let");
    const lhs=typeName(c.take());c.need("=","self",";","match","(",lhs,",",rhs,")");
    distinct([method,rhs,lhs,"self","match","m","vec",...Array.from(models.values(),m=>m.name)]);
    need(!slots.has(rhs)&&!slots.has(lhs),"pattern slot shadowed by method");
    avoid.add(rhs);avoid.add(lhs);
    lines.push(...notes(first+1),"export function "+method+params+"(self: "+ty+", "+rhs+": "+ty+"): "+ty+" {",
      "    let "+lhs+" = self, m = match("+lhs+", "+rhs+");");
    const start=at(),body=c.group("{"),remaining=paths.flatMap(l=>paths.map(r=>({l,r,hit:false})));
    let offset=0;
    for(const arm of arms(body)){
      let frame:Slots|undefined;
      const patterns=arm.patterns.map(row=>{
        const pair=new MethodSyntax(row),args=parts(pair.group("("));pair.done();
        need(args.length===2,"binary pattern");
        const held:Slots=new Map();
        const [l,r]=args.map(arg=>pattern(arg,ty,models,slots,held,avoid));
        if(frame)need(frame.size===held.size&&Array.from(frame).every(([id,f])=>
          held.get(id)?.type===f.type&&held.get(id)?.mode===f.mode),"inconsistent alternative binding");
        frame=held;
        for(const p of remaining)if(accepts(p.l,l.path)&&accepts(p.r,r.path))p.hit=true;
        offset+=row.length+1;
        return "["+l.text+", "+r.text+"]";
      });
      need(frame,"empty arm");
      const braced=body[offset]==="{";
      offset+=arm.body.length+(braced?2:0);
      if(body[offset]===",")offset++;
      lines.push(...notes(start+1+offset),"    if (m.is("+patterns.join(",\n             ")+")) {",
        ...action(arm.body,root,models,frame,method).map(t=>"        "+t),"    }");
    }
    need(remaining.every(p=>p.hit),"non-exhaustive tuple match");
    c.need("}");
    lines.push('    throw Error("unreachable enum pair")',"}","");
  }
  c.need("}");c.done();
  need(seen.size,"empty implementation");
  return lines;
}

export function pairEnums(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["enum","impl","append","push","match","Vec","vec","|"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","impl"]);
  if(!plan||plan.groups.length||plan.items.length<3||plan.items.at(-1)?.kind!=="impl"||
     plan.items.slice(0,-1).some(item=>item.kind!=="enum"))return;
  const {items,notes}=plan,ctx=resolve.recordIndex(),s=ctx.scope,module=basename(s.file,".rs");
  distinct([module]);
  need(s.primitive("usize")&&["Vec","vec","Clone","PartialOrd","Ord","Eq","Debug","Hash","PartialEq"].every(t=>s.prelude(t)),"enum prelude");
  const rows=items.slice(0,-1).map((item,i)=>model(item,i===0,notes)),root=rows[0];
  const models=new Map(rows.map(m=>[m.ty,m]));
  const identifiers=["Enum","Nested","match","vec","Vec","usize","PairMatch","Bindings","bindSlot","Bind","m","outer","inner","vector",
    "side","slots","is","test","leftValue","rightValue","constructor","tagged","listed","layered","Error","self",
    ...rows.flatMap(m=>[m.name,m.name+"Ctor"])];
  distinct(identifiers);
  const linked=new Set<string>();
  for(const v of root.cases.values()){
    if(v.type==="null")continue;
    const inner=models.get(v.type);
    need(inner&&!inner.outer&&inner.params.every(p=>root.params.includes(p)),"nested enum arguments");
    linked.add(inner.ty);
  }
  need(linked.size===models.size-1,"unrelated nested enum");
  const slots:Slots=new Map(),impl=methods(items.at(-1)!,models,root,notes,slots,new Set(identifiers));
  const imports=[...rows.map(m=>m.name+"Ctor"),"vec","Vec","Nested","Enum","usize","match","_",...slots.keys()];
  const lines=['import { '+imports.join(", ")+' } from "./'+module+'.types";',
    "export const "+rows.map(m=>m.name+" = "+m.name+"Ctor").join(", ")+";","",...rows.flatMap(declaration),...impl,...notes(Infinity),""];
  ctx.provide(s,"types",glue(module,models,root,slots));
  return lines.join("\n").trimEnd()+"\n";
}
