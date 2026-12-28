// Display through an exhaustive conversion to a second enum. Keep the mixed
// enum's existing numeric/tuple ABI. The scalar guard on every tuple test is
// important to Native Bun even when TS already narrowed away all unit cases.
import {ensure} from "./body-inputs";
import {enumStringTable} from "./enum-string-table";
import {parts,type Row} from "./item-syntax";
import {typeName,variants,type Variant} from "./record-fields";
import {declaration,type RecordIndex} from "./record-index";
import {matchRows,metadata,methodRows,shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";

type Cases=Map<string,Variant>;
type Data={name:string;cases:Cases;tags:Map<string,number>;text:string;tuple:boolean};
function readEnum(tokens:Row,docs:Row):Data{
  const {row,start,attrs,vis}=declaration(tokens.filter(x=>!x.startsWith("//")));
  const name=typeName(row[start+1]);
  ensure(vis==="pub"&&metadata(attrs)&&row[start+2]==="{"&&groupEnd(row,start+2)===row.length,"simple public enum");
  const cases=variants(row.slice(start+3,-1)),tags=new Map<string,number>();
  const tuple=[...cases.values()].some(v=>v.tuple);
  const out=docs.concat(tuple?"export const "+name+" = {":"export enum "+name+" {");
  // Nested constructors can appear together with the record-family projection.
  // Keep the display-capable dictionary distinct so Native Bun can resolve
  // each tuple constructor to a single implementation.
  if(tuple){
    ensure(!cases.has("display"),"display name collision");
    out.push("    display,");
  }
  const entries=parts(tokens.slice(tokens.indexOf("{",tokens.indexOf("enum"))+1,-1));
  for(const [key,v] of cases){
    const tag=tags.size;
    tags.set(key,tag);
    for(const c of entries[tag].filter(x=>x.startsWith("//")))out.push("    "+c);
    ensure(!v.fields&&(!v.tuple||v.tuple.length===1&&v.tuple[0].length===1),"unit or single tuple");
    const value=v.tuple?"variant("+tag+")<"+typeName(v.tuple[0][0])+">":String(tag);
    out.push("    "+key+(tuple?": "+value:"")+",");
  }
  out.push(tuple?"} as const;":"}");
  if(tuple)out.push("export type "+name+" = FmtVariant<typeof "+name+">;");
  return {name,cases,tags,text:out.join("\n"),tuple};
}

function predicate(row:Row,data:Data){
  const start=row.indexOf("{"),sig=shape(row.slice(0,start+1),"fn @fn(self) -> bool {");
  const arms=matchRows(row.slice(start+1,-1),2);
  ensure(sig&&arms&&row[start+2]==="self","expected boolean match");
  const remaining=new Map(data.cases);
  const out=["export function "+typeName(sig.fn)+"(self: "+data.name+"): boolean {",
    '    switch (typeof self === "number" ? self : self.tag) {'];
  for(const {pattern,expr} of arms){
    ensure(expr.length===1&&["true","false"].includes(expr[0]),"literal bool");
    for(let i=0;i<pattern.length;){
      const at=pattern.indexOf("|",i),p=pattern.slice(i,at<0?undefined:at);
      const v=remaining.get(p[2]);
      ensure(v&&shape(p,v.tuple?"@name::@key(_)":"@name::@key",{name:data.name}),"invalid predicate case");
      remaining.delete(v.name);
      out.push("        case "+(v.tuple?data.tags.get(v.name):data.name+"."+v.name)+":");
      if(at<0)break;
      i=at+1;
      ensure(i<pattern.length,"empty pattern");
    }
    out.push("            return "+expr[0]+";");
  }
  ensure(!remaining.size,"incomplete predicate");
  return out.concat("    }","}").join("\n");
}

function conversion(body:Row,data:Data,types:Map<string,Data>,dest:string,outputs:Cases,local="self"){
  const arms=matchRows(body,2),remaining=new Map(data.cases);
  ensure(arms&&body[1]===local,"expected nested enum match");
  const x=local==="self"?"x":"x.v0",lines:string[]=[];
  for(const {pattern,expr} of arms){
    const v=remaining.get(pattern[2]);
    ensure(v&&shape(pattern,v.tuple?"@name::@key(@arg)":"@name::@key",{name:data.name}),"invalid display pattern");
    remaining.delete(v.name);
    if(v.tuple){
      const nested=types.get(v.tuple[0][0]);
      ensure(nested&&!nested.tuple&&pattern[4]!=="self","local unit enum");
      const inner=conversion(expr,nested,types,dest,outputs,pattern[4]);
      lines.push('typeof x !== "number" && x.tag === '+data.tags.get(v.name)+" ? (\n"+inner.replace(/^/gm,"    ")+") :");
    }else{
      const out=outputs.get(expr[2]);
      ensure(out&&shape(expr,out.fields?"@dest::@key { @field: @value }":"@dest::@key",{dest}),"invalid destination");
      if(out.fields)ensure(out.fields.has(expr[4])&&["true","false"].includes(expr[6]),"invalid bool payload");
      lines.push(x+" === "+data.name+"."+v.name+" ? "+dest+"."+out.name+
        (out.fields?"({ "+expr[4]+": "+expr[6]+" })":"")+" :");
    }
  }
  ensure(!remaining.size,"incomplete enum conversion");
  return lines.concat("unreachable()").join("\n");
}

export function nestedEnumDisplay(tokens:Row,ctx:RecordIndex){
  tokens=tokens.map(t=>t.startsWith("//")?t.replace(/[\r\u2028\u2029]/g,"$&//"):t);
  const {scope}=ctx,types=new Map<string,Data>(),items:string[]=[],uses=new Set<string>();
  let dest="",spec="",table="",method="",displayed="";
  const comments:Row=[],seen=new Set<string>();
  const reserved=new Set(["variant","FmtVariant","unreachable","fmt","display"]);
  for(const [name,d] of scope.source().items)
    if(d.row[d.start]==="enum"){
      ensure(!reserved.has(name),"enum name collision");
      reserved.add(name);
      types.set(name,readEnum(d.row,[]));
    }
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){comments.push(tokens[i++]);continue;}
    const start=declaration(tokens.slice(i)).start+i,end=itemEnd(tokens,start);
    ensure(end>i,"enum item boundary");
    const original=tokens.slice(i,end),{row,start:k,attrs}=declaration(original.filter(t=>!t.startsWith("//")));
    const head=row.slice(k),notes=comments.splice(0);
    i=end;
    if(head[0]==="enum"){
      const type=readEnum(original,notes);
      ensure(types.has(type.name)&&!seen.has(type.name),"duplicate or unresolved enum");
      seen.add(type.name);
      types.set(type.name,type);
      items.push(type.text);
      continue;
    }
    items.push(...notes,...original.filter(t=>t.startsWith("//")));
    ensure(!k&&!attrs.length,"unsupported attributes");
    if(head[0]==="use"){
      ensure(!uses.has(head[3]),"duplicate enum import");
      uses.add(head[3]);
      if(shape(head,"use std::fmt;")||shape(head,"use core::fmt;")||shape(head,"use rustc_macros::StableHash;"))continue;
      ensure(!dest&&shape(head,"use crate::@name;"),"expected enum import");
      dest=typeName(head[3]);
      continue;
    }
    ensure(head[0]==="impl","enum impl");
    const open=head.indexOf("{"),sig=head.slice(0,open+1),body=head.slice(open+1,-1);
    ensure(open>=0&&groupEnd(head,open)===head.length,"enum impl body");
    if(shape(sig,"impl @name {")){
      const type=types.get(sig[1]);
      ensure(type?.tuple&&scope.primitive("bool"),"predicate receiver");
      for(const [key,fn] of methodRows(body)){
        ensure(!reserved.has(key),"predicate name collision");
        reserved.add(key);
        items.push(predicate(fn,type));
      }
      continue;
    }
    const trait=shape(sig,"impl fmt::Display for @name {"),receiver=trait&&types.get(trait.name);
    ensure(!displayed&&receiver?.tuple&&["Display","Formatter","Result"].every(id=>
      scope.find(["fmt",id])?.external==="core::fmt::"+id),"expected Display for a tuple enum");
    displayed=receiver.name;
    const a=body.indexOf("{"),b=body.indexOf("match",a),c=groupEnd(body,b+2);
    const m=shape(body.slice(0,b),"fn fmt(&self, @out: &mut fmt::Formatter<'_>) -> fmt::Result { let @local =");
    ensure(m&&shape(body.slice(c),"; @local.@method().fmt(@out) }",m)&&m.out!==m.local,"display conversion");
    const binding=scope.find([dest]);
    ensure(!reserved.has(dest)&&binding&&binding.owner!==scope&&binding.name===dest&&binding.owner.local,"enum input");
    ensure(![m.out,m.local].some(n=>n==="x"||n===dest||reserved.has(n)),"display binding collision");
    method=typeName(m.method);
    const input=enumStringTable(binding,method);
    table=input.ts;
    spec=ctx.relative(binding.owner,dest+"."+method);
    const value=conversion(body.slice(b,c),receiver,types,dest,input.cases);
    items.push("export function display(x: "+receiver.name+", "+typeName(m.out)+": fmt.Formatter): fmt.Result {\n"+
      "    const "+typeName(m.local)+" =\n"+value.replace(/^/gm,"        ")+";\n    return "+m.out+".write_str("+m.local+");\n}");
  }
  const dep=scope.find([dest]);
  ensure(displayed&&dep&&seen.size===types.size&&uses.has("fmt")&&[...types.values()].every(t=>!t.tuple||t.name===displayed),"missing Display mapping");
  ctx.provide(dep.owner,dest+"."+method,table);
  return ['import { fmt, unreachable, variant, FmtVariant } from "@rc2ts/compat";',
    "import { "+dest+" } from "+JSON.stringify(spec)+";","",items.concat(comments).join("\n\n"),""].join("\n");
}
