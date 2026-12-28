// Character scanners with a char_indices table and a stateful Iterator.
// Keep the three-element byte-range tuples in the same representation in
// the producer, peek methods, pattern bindings and public API.
import {resolve} from "node:path";
import {matchArms,top,parts as split} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {modulePath} from "./modules";
import {members,method,type Method} from "./receiver-types";
import {memberName,recordFields,typeName} from "./record-fields";
import {attributes,declaration,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {cfgMatches,groupEnd,itemEnd,rustTokens} from "./rust";
import {blocks,indent} from "./scalar-blocks";
import type {ScanEnv} from "./scalar-values";
import {need} from "./traversal-model";

type ScannerMethod=Method&{docs:Row};
type Model={name:string;fields:Map<string,string>;variants:Map<string,Row>;notes:Row;defaults:Set<string>;defaulted:boolean;methods:ScannerMethod[];def?:string};
function type(row:Row):string{
  const raw=row.join("");
  if(raw==="Vec<(Range<usize>,usize,char)>")return "Map<usize, InputChar>";
  if(raw==="(Range<usize>,usize,char)")return "InputChar";
  if(raw==="(Range<usize>,usize)")return "{r: Range<usize>, idx: usize}";
  if(row[0]==="&")return type(row.slice(row[1]==="'"?3:1));
  if(row[0]==="("&&groupEnd(row,0)===row.length)return "["+parts(row.slice(1,-1)).map(type).join(", ")+"]";
  if(!row.length)return "void";
  const name=typeName(row[0]);
  if(row.length===1||row.length===5&&row[1]==="<"&&row[2]==="'"&&row[4]===">")return name==="String"?"string":name;
  need(row[1]==="<"&&row.at(-1)===">"&&["Vec","Option","Range","Box"].includes(name),"scanner type "+raw);
  const arg=type(row.slice(2,-1));
  return name==="Box"?arg:name+"<"+arg+">";
}

function parse(tokens:Row,cfg:ReadonlySet<string>){
  const opening:Row=[],models=new Map<string,Model>(),globs=new Set<string>(),row:Row=[],notes:Row[]=[];
  const env:ScanEnv={defaults:new Map(),classes:new Set(),tuples:new Set(),aliases:new Map(),methods:new Set(),records:new Map(),variants:new Map()};
  for(const t of tokens){
    if(t.startsWith("//"))(notes[row.length]??=[]).push(t.replace(/\r$/,"").replace(/[\r\u2028\u2029]/g,"$&//"));
    else row.push(t);
  }
  const comments=(a:number,b:number)=>notes.slice(a,b).flat();
  let item="",iterator="";
  for(let i=0;i<row.length;){
    const at=i,attrs=attributes(row,i),start=attrs.end+Number(row[attrs.end]==="pub");
    i=itemEnd(row,start);
    need(i>start,"scanner item "+row.slice(start,start+6).join(" "));
    const d=declaration(row.slice(at,i)),v=d.row.slice(d.start),k=v[0],label=v[1],docs=comments(at,i);
    if(k==="use"){
      opening.push(...docs);
      if(!d.attrs.length&&!d.start&&v.join("")==="usestd::ops::Range;")continue;
      need(d.start===1&&shape(v,"use @name::*;"),"scanner use "+v.join(" "));
      globs.add(label);continue;
    }
    if(d.attrs.some(a=>a[0]==="cfg"&&a[1]==="("&&!cfgMatches(a.slice(2,-1),cfg)))continue;
    const body=top(v,"{");
    need(body<v.length&&groupEnd(v,body)===v.length,"scanner item "+k);
    if(k==="impl"){
      need(!d.attrs.length,"unsupported impl attributes");
      const declared=v.slice(1,body),forAt=declared.indexOf("for"),target=type(declared.slice(forAt+1+(forAt<0&&declared[0]==="<"?4:0)));
      const model=models.get(target);need(model,"impl target "+target);
      if(forAt>=0){
        need(declared[forAt-1]==="Iterator"&&!iterator,"iterator trait");
        iterator=target;
      }
      let n=at;
      for(const m of members(v,body)){
        const next=n+m.row.length+(n===at?d.start+body+1:0);
        if(m.row[m.start]==="type"){
          need(!item&&forAt>=0&&m.row.slice(m.start,m.start+3).join("")==="typeItem=","iterator item");
          item=type(m.row.slice(m.start+3,-1));
          model.notes.push(...comments(n,next));n=next;
          continue;
        }
        const h=method(m);
        need(h?.body&&!h.generics.length&&!h.predicates.length&&!m.attrs.length,"scanner method");
        model.methods.push({...h,docs:comments(n,next)});n=next;
      }
      continue;
    }
    need(k==="struct"||k==="enum","scanner declaration "+k);
    const name=typeName(label),fields=new Map<string,string>(),variants=new Map<string,Row>();
    const model:Model={name,fields,variants,notes:docs,methods:[],defaults:new Set(),defaulted:d.attrs.some(a=>a[0]==="derive"&&a.includes("Default"))};
    need(!models.has(name)&&d.attrs.every(a=>a[0]==="derive"&&a.slice(2,-1).every(k=>["Debug","Clone","PartialEq","Eq","Copy","Default",","].includes(k))),"scanner attributes "+name);
    models.set(name,model);
    if(k==="struct"){
      for(const [key,f] of recordFields(v.slice(body+1,-1))){
        need(!f.initial,"field initializer");fields.set(key,type(f.type));
      }
      env.records.set(name,fields);
    }else{
      for(const p of parts(v.slice(body+1,-1))){
        const {attrs,end}=attributes(p),key=typeName(p[end]);
        need(!variants.has(key)&&!env.variants.has(key),"unique variants");
        if(attrs.length){
          need(model.defaulted&&!model.def&&attrs.length===1&&attrs[0].join("")==="default","enum default");
          model.def=key;
        }
        const rest=p.slice(end+1);
        need(!rest.length||rest[0]==="("&&groupEnd(rest,0)===rest.length,"tuple variant");
        variants.set(key,parts(rest.slice(1,-1)).map(type));
      }
      const numeric=[...variants.values()].every(a=>!a.length);
      for(const [key,args] of variants)env.variants.set(key,{type:name,arity:args.length,glob:globs.has(name),numeric});
    }
  }
  need(iterator&&item&&[...globs].every(g=>models.get(g)?.variants.size),"scanner iterator");
  env.classes.add(item);
  for(const m of models.values())if(m.methods.length&&m.variants.size)env.tuples.add(m.name);
  else if(m.methods.length&&m.fields.size){
    if(m.name!==iterator)env.classes.add(m.name);
    for(const h of m.methods)env.methods.add(h.name);
  }
  // Instantiate empty Vec fields on each fresh instance before any
  // method can observe it. Object.assign fills only the remaining fields.
  const owner=models.get(iterator)!;
  const ctor=owner.methods.filter(h=>!h.receiver&&h.result.join("")==="Self");
  need(ctor.length===1,"one scanner constructor");
  const init=ctor[0].body!;
  let pos=0;
  while(init[pos]==="let")pos=top(init,";",pos)+1;
  need(init[pos]===iterator&&init[pos+1]==="{"&&groupEnd(init,pos+1)===init.length,"scanner constructor");
  for(const field of split(init.slice(pos+2,-1))){
    if(field.slice(1).join("")===":vec![]"&&owner.fields.get(field[0])?.startsWith("Vec<"))owner.defaults.add(field[0]);
  }
  env.defaults=new Map([[owner.name,owner.defaults]]);
  return {opening,models,env,globs,item,iterator};
}
type Context=ReturnType<typeof parse>;
function enumeration(model:Model,c:Context){
  const {name,variants,methods}=model,defs=[...variants],keys=[...variants.keys()],glob=c.globs.has(name);
  if(defs.every(([,args])=>!args.length)){
    need(!methods.length,"numeric enum methods");
    return "export enum "+name+" { "+keys.join(", ")+" }"+(glob?"\nexport const { "+keys.join(", ")+" } = "+name+";":"");
  }
  if(name===c.item){
    need(!methods.length&&!glob&&defs.length===2&&defs.every(([,a])=>a.length===1)&&defs.some(([,a])=>a[0]==="str"),"iterator variant");
    return "export type "+name+" = { data: "+defs.map(([,a])=>a[0]).join(" | ")+" };\nexport const "+name+" = {\n"+
      indent(defs.map(([key,[ty]])=>key+": (data: "+ty+") => ({ data }),").join("\n"))+"\n};";
  }
  if(methods.length){
    const h=methods[0],t=h.body!;
    need(glob&&methods.length===1&&!h.params.length&&h.receiver==="shared"&&type(h.result)==="Option<usize>"&&
      t.slice(0,3).join("")==="matchself{"&&groupEnd(t,2)===t.length&&defs.every(([,a])=>a.length===1),"tuple index");
    const arms=matchArms(t.slice(3,-1)),cases=split(arms[0].pattern,"|"),tests:Row=[];
    need(arms.length===2&&arms[1].pattern.join("")==="_"&&arms[1].value.join("")==="None","index fallback");
    for(const v of cases){
      const a=shape(v,"@tag(@i,..)")??shape(v,"@tag(@i)");
      need(a&&variants.get(a.tag)?.[0]==="usize"&&shape(arms[0].value,"Some(*@i)",a),"index variant");
      tests.push('tag === '+JSON.stringify(a.tag));
    }
    return `export class ${name} {
    constructor(readonly data: ${defs.map(([k,[a]])=>'["'+k+'", '+a+']').join(" | ")}) {}
    get tag() { const [tag] = this.data; return tag; }
${indent(h.docs.join("\n"))}
    ${h.name}(): Option<usize> {
        const [tag, i] = this.data;
        return ${tests.join(" || ")} ? Some(Number(i)) : None;
    }
}
export const ${defs.map(([k,[a]])=>k+' = (i: '+a+') => new '+name+'(["'+k+'", i])').join(",\n    ")};`;
  }
  const out=["export type "+name+" =\n"+indent(defs.map(([k,a])=>a.length?'["'+k+'", '+a.join(", ")+']':JSON.stringify(k)).join("\n| ")+";")];
  if(glob)out.push("export const "+defs.map(([k,a])=>{
    const vars=a.map((_,i)=>"a"+i);
    return k+(a.length?" = ("+a.map((ty,i)=>vars[i]+": "+ty).join(", ")+"): "+name+" => [\""+k+"\", "+vars.join(", ")+"]":' = "'+k+'"');
  }).join(",\n    ")+";");
  return out.join("\n");
}

function emitMethod(h:Method,m:Model,c:Context){
  const t=h.body!,name=memberName(h.name),ret=type(h.result),env={...c.env,aliases:new Map<string,string>()};
  const args=h.params.map(p=>{
    const k=typeName(p.name);
    env.aliases.set(k,k);
    return k+": "+type(p.type);
  });
  const init=!h.receiver&&ret==="Self";
  need(init||h.receiver,"method receiver");
  const bind=t.filter(k=>k==="self").length>2;
  const receiver=bind?"self":"this";
  if(!init)env.aliases.set("self",receiver);
  const id=shape(t,"matches!(self.@field,@pos::@tag(_)) && self.@fmt==@ty::default()");
  const ws=shape(t,`let @rest=&self.@vec[self.@idx..];
      let @step=@rest.iter().position(|&(_,_,@c)|!@c.is_whitespace()).unwrap_or(@rest.len());
      self.@idx+=@step;`);
  let body:string;
  if(id){
    need(m.fields.get(id.field)===id.pos&&c.models.get(id.pos)?.variants.has(id.tag)&&m.fields.get(id.fmt)===id.ty&&c.models.get(id.ty)?.defaulted,"matching default");
    body='return '+receiver+'.'+id.field+'.tag === "'+id.tag+'" && '+receiver+'.'+id.fmt+'.is_default();';
  }else if(ws){
    need(m.fields.get(ws.vec)==="Map<usize, InputChar>"&&m.fields.get(ws.idx)==="usize","whitespace cursor");
    body=`let ${ws.step} = 0;
for (;;) {
    let ${ws.c} = ${receiver}.${ws.vec}.get(${receiver}.${ws.idx} + ${ws.step});
    if (!${ws.c} || !/\\p{White_Space}/u.test(${ws.c}.ch)) break;
    ${ws.step}++;
}
${receiver}.${ws.idx} += ${ws.step};`;
  }else if(init){
    body=blocks(env,t,"return ",false);
    const start=body.lastIndexOf("return {");
    need(start>=0,"struct literal");
    body=body.slice(0,start)+"return Object.assign(new "+m.name+"(), "+body.slice(start+7,-1)+");";
  }else body=blocks(env,t,ret==="void"?"":"return ",ret==="Option<{r: Range<usize>, idx: usize}>");
  return (init?"static ":"")+name+"("+args.join(", ")+")"+(ret==="void"?"":": "+(init?m.name:ret))+" {\n"+
    indent((bind?"let self = this;\n":"")+body)+"\n}";
}

function record(m:Model,c:Context){
  const {name,fields,methods,defaulted}=m;
  const decl=[...fields].map(([k,t])=>k+": "+t);
  if(!methods.length&&!defaulted)return "export type "+name+" = {\n"+indent(decl.join(",\n"))+"\n};";
  const lines:Row=[],tests:Row=[];
  if(c.iterator===name)lines.push("private constructor() { super(); }");
  for(const [k,t] of fields){
    if(defaulted){
      const variant=c.models.get(t)?.def;
      const value=t==="bool"?"false":t==="str"?'""':t.startsWith("Option<")?"None":variant&&
        (c.globs.has(t)?variant:c.env.variants.get(variant)?.numeric?t+"."+variant:JSON.stringify(variant));
      need(value,"field default "+t);
      lines.push(k+": "+t+" = "+value+";");
      tests.push(t==="bool"||t==="str"?"!x."+k:"x."+k+" === "+value);
    }else if(m.defaults.has(k))lines.push(k+": "+t+" = [];");
    else if(!c.env.classes.has(name))lines.push(k+"!: "+t+";");
  }
  if(defaulted)lines.push("static default() { return new "+name+"(); }","is_default() { let x = this; return "+tests.join(" && ")+"; }");
  else if(c.env.classes.has(name))lines.push("constructor("+decl.map(f=>"public "+f).join(", ")+") {}");
  for(const h of methods)lines.push(...h.docs,emitMethod(h,m,c));
  return "export class "+name+(c.iterator===name?" extends Iterator<"+c.item+">":"")+" {\n"+indent(lines.join("\n"))+"\n}";
}

export function scannerModule(tokens:Row,scope:RecordScope,target:string,cfg:ReadonlySet<string>){
  const range=scope.find(["std","ops","Range"]),esc=scope.find(["rustc_literal_escaper","unescape_str"]);
  need(range?.external==="std::ops::Range"||range?.owner.id==="core::ops::range"&&range.name==="Range","Range API");
  need(esc?.external==="rustc_literal_escaper::unescape_str"||esc?.owner.id==="rustc_literal_escaper"&&esc.owner.registry==="rustc-literal-escaper-0.0.8","escape API");
  if(esc.owner.registry){
    const row=esc.owner.packageTokens?.();
    const api=rustTokens("pub fn unescape_str(src: &str, callback: impl FnMut(Range<usize>, Result<char, EscapeError>))");
    need(row?.some((t,i)=>t===api[0]&&api.every((k,j)=>row[i+j]===k)),"scalar escape callback");
  }
  for(const k of ["is_id_start","is_id_continue"]){
    const b=scope.find(["rustc_lexer",k]);
    need(b?.name===k&&b.owner.id==="rustc_lexer","lexer API");
    signature(b.owner,"pub fn "+k+"(c: char) -> bool");
  }
  const c=parse(tokens,cfg);
  const dep=modulePath(target,resolve(import.meta.dir,"scanner-runtime"));
  const out=[...c.opening,'import { usize, Option, bool, str, Vec, Range, InputChar, u16, char, slice, same, rustc_lexer, empty, len, chars as scalar_chars, escape_debug, unescape_chars, to_digit, copy_range, labelled, all_bytes, clone_char, triple, rng, Some, None, Iterator } from '+JSON.stringify(dep)+';'];
  for(const m of c.models.values())out.push([...m.notes,m.fields.size?record(m,c):enumeration(m,c)].join("\n"));
  return out.slice(0,c.opening.length+1).join("\n")+"\n\n"+out.slice(c.opening.length+1).join("\n\n")+"\n";
}
