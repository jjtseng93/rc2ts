// Owned tuple diagnostics consume an already derived enum. A message
// override retains every original argument and replaces only message zero.
import {bind,inside,read} from "./choice-head";
import {diagnosticValues} from "./diagnostic-values";
import {distinct,sections} from "./expansion-bridge";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import {attributes,declaration,type RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

const q=JSON.stringify;
function literal(row:Row){
  const text=stringToken(row[0]);
  need(row.length===1&&text!==undefined,"diagnostic literal");
  return text;
}
function comments(attrs:Row[]){return attrs.map(attr=>attributeComment(["#","[",...attr,"]"]));}
const types=new Map([["String","string"],["Span","Span"],["std::ffi::c_uint","std.ffi.c_uint"],
  ["std::io::Error","std.io.Error"],["c_uint","c_uint"],["&'staticstr","str"],["SmallCStr","SmallCStr"],["CString","CString"]]);
function fields(row:Row,life:string,variant=false){
  const lines:Row=[],names=new Set<string>(),entries=new Map<string,string>();
  let used=false;
  for(const field of parts(row)){
    const [f]=recordFields(field,attr=>!variant&&attr.join("")==="primary_span").values();
    need(f&&!f.initial&&(variant?!f.vis:f.vis==="pub")&&!names.has(f.name),"named diagnostic field");
    names.add(typeName(f.name));
    const raw=f.type.join("");
    let type=types.get(raw);
    if(life&&(raw==="&'"+life+"Path"||raw==="&'"+life+"str")){
      type=f.type.at(-1)+"<"+(variant?"unknown":"$"+life)+">";
      used=true;
    }
    const attrs=attributes(field).attrs;
    need(type&&(!attrs.length||attrs.length===1&&type==="Span"),"diagnostic field type "+raw);
    lines.push(...comments(attrs),f.name+": "+type+",");
    entries.set(f.name,type);
  }
  return {lines,entries,used};
}
function args(text:string){
  const used=new Set<string>();
  const rest=text.replace(/\{\$(\w+)\}/g,(_,name)=>{used.add(name);return "";});
  need(!/[{}]/.test(rest),"simple inline diagnostic");
  return used;
}
function enumeration(body:Row,life:string){
  const keys:Row=[],layout:Row=[],actions:Row=[],variants=new Map<string,Set<string>>();
  let used=false;
  for(const row of parts(body)){
    const {attrs,end}=attributes(row);
    need(attrs.length===1,"primary diagnostic per variant");
    const text=literal(read(attrs[0],"diag(@@message)").message);
    const name=typeName(row[end]),ordinal=keys.length;
    need(!variants.has(name),"duplicate variant");
    keys.push(name);
    const values=args(text),empty=row.length===end+1;
    const f=fields(empty?[]:inside(row.slice(end+1)),life,true);
    used||=f.used;
    const names=new Set(f.entries.keys());
    need([...values].every(k=>names.has(k)),"unknown argument in variant message");
    variants.set(name,names);
    const value=empty?"unit("+ordinal+")":"fields("+ordinal+")<{ "+f.lines.join(" ")+" }>";
    layout.push(...comments(attrs),"    "+name+": "+value+",");
    actions.push("        case "+ordinal+": {","            let diag = Diag.new(dcx, level, msg("+q(text)+"), at);");
    if(values.size)actions.push(
      '            if (!("v0" in self)) throw TypeError("missing payload");',
      "            const {v0} = self;");
    for(const [key,type] of f.entries){
      if(!values.has(key))continue;
      actions.push('            if (!('+q(key)+' in v0)) throw TypeError("missing variant field");',"            {");
      if(type==="SmallCStr"||type==="CString"||type==="Path<unknown>"){
        const expected=type==="SmallCStr"?type:type==="CString"?"ffi.CString":"BytePath";
        const value=expected==="BytePath"?"part.display":"c_lossy(part.as_c_str().to_bytes_with_nul())";
        actions.push("                const part = v0."+key+";",
          '                if (!(part instanceof '+expected+')) throw TypeError("invalid variant field");',
          "                diag.arg("+q(key)+", "+value+");");
      }else{
        need(type==="std.io.Error"||type==="string","unsupported IntoDiagArg "+type);
        actions.push("                diag.arg("+q(key)+", v0."+key+(type==="string"?"":".toString()")+");");
      }
      actions.push("            }");
    }
    actions.push("            return diag;","        }");
  }
  need(used,"missing lifetime in enum");
  return {keys,layout,actions,variants};
}
type Layout=ReturnType<typeof enumeration>;
function overrides(arms:Row,layout:Layout,extra:string){
  const seen=new Set<string>(),lines:Row=[];
  for(let i=0;i<arms.length;){
    const key=typeName(arms[i++]),fields=layout.variants.get(key);
    need(fields&&!seen.has(key),"unresolved message override");
    seen.add(key);
    if(fields.size){
      const end=groupEnd(arms,i);
      read(arms.slice(i,end),"{..}");i=end;
    }
    need(arms[i++]==="=>","variant guard");
    const block=arms[i]==="{",end=groupEnd(arms,block?i:i+2);
    const arm=arms.slice(i,end);
    const text=literal(read(block?inside(arm):arm,"msg!(@@text)").text);
    need([...args(text)].every(k=>fields.has(k)||k===extra),"unknown message argument");
    lines.push("            "+key+": msg("+q(text)+"),");
    i=end;
    if(arms[i]===",")i++;
    else need(block||i===arms.length,"missing match comma");
  }
  need(layout.keys.length===seen.size,"incomplete message override");
  return lines;
}

function wrap(layout:Layout,owner:string,wrapper:Row,body:Row){
  const name=typeName(wrapper[1]),life=typeName(wrapper[4]);
  const shared={name:[name],owner:[owner],life:[life]};
  const h=read(body,`impl Diagnostic<'_> for @name<'_>{
    fn into_diag(self,@cx:DiagCtxtHandle<'_>,@level:Level)->Diag<'_> @@body
  }`,shared);
  const cx=typeName(h.cx[0]),level=typeName(h.level[0]),row=inside(h.body);
  const out=["export class "+name+"<$"+life+"> implements Diagnostic {"];
  let extra="",action:Row=[];
  const nested=bind(row,`let @diag=self.0.into_diag(@cx,@level);
    let (@first,_)=@diag.messages.first().expect(@@err);
    let @first=format_diag_message(@first,&@diag.args).into_owned();
    @diag.cancel();
    Diag::new(@cx,@level,msg!(@@text),).with_arg(@@key,@first)`,h);
  if(nested){
    const d=typeName(nested.diag[0]),first=typeName(nested.first[0]);
    distinct([d,first,cx,level,"at","input","Diag","into_diag","msg","format_diag_message","item"]);
    const message=literal(nested.text),key=literal(nested.key);
    need([...args(message)].every(field=>field===key),"unknown nested message argument");
    action=[
      "        let "+d+" = into_diag(item, "+cx+", "+level+", at);",
      "        let input = "+d+".diag!.messages[0];",
      "        if (!input) throw Error("+q(literal(nested.err))+");",
      "        let "+first+" = format_diag_message(input[0], "+d+".diag!.args);",
      "        "+d+".cancel();",
      "        return Diag.new("+cx+", "+level+", msg("+q(message)+"), at)",
      "            .with_arg("+q(key)+", "+first+");",
    ];
  }else{
    const a=read(row,`use @owner::*;
      let @choice=match &self.0 @@arms;
      self.0.into_diag(@cx,@level).with_primary_message(@choice).with_arg(@@key,self.1)`,h);
    const choice=typeName(a.choice[0]),key=literal(a.key);
    distinct([choice,cx,level,"at","msg","into_diag","choose","item"]);
    extra=", public v1: string";
    action=[
      "        let "+choice+" = choose(item, {",
      ...overrides(inside(a.arms),layout,key),
      "        });",
      "        return into_diag(item, "+cx+", "+level+", at)",
      "            .with_primary_message("+choice+")",
      "            .with_arg("+q(key)+", this.v1);",
    ];
  }
  read(wrapper,"struct @name<'@life>(pub @owner<'@life>"+(extra?",pub String":"")+");",shared);
  out.push("    #item: "+owner+"<$"+life+">;",
    "    constructor(item: "+owner+"<$"+life+">"+extra+") { this.#item = item; }",
    "    get v0() { return this.#item; }",
    "    into_diag<$d>("+cx+": DiagCtxtHandle<$d>, "+level+": Level, at: Loc): Diag<$d> {","        const item = this.#item;",...action,"    }","}");
  return out;
}

export function wrappedDiagnostics(tokens:Row,index:()=>RecordIndex,derive:ResolveUse["isDerive"]){
  const {imports,items,header,footer}=sections(tokens);
  if(!bind(imports,`use std::ffi::{CString,c_uint};
    use std::path::Path;
    use rustc_data_structures::small_c_str::SmallCStr;
    use rustc_errors::{Diag,DiagCtxtHandle,Diagnostic,Level,format_diag_message,msg};
    use rustc_macros::Diagnostic;
    use rustc_span::Span;`))return;
  for(const key of ["diag","note","primary_span"])need(derive?.("Diagnostic",[],key),"Diagnostic helper "+key);
  const ctx=index(),rows=items.map(({body})=>declaration(body));
  const enums=rows.filter(d=>d.row[d.start]==="enum");
  need(enums.length===1,"one diagnostic family");
  const en=enums[0],enumHead=read(en.row.slice(en.start),"enum @name<'@life> @@values");
  const name=typeName(enumHead.name[0]),life=typeName(enumHead.life[0]);
  const layout=enumeration(inside(enumHead.values),life);
  diagnosticValues(ctx);
  const primary=ctx.relative(ctx.scope),dependencies=ctx.relative(ctx.scope,"imports");
  ctx.provide(ctx.scope,"derive",`import type { ${name} } from ${q(primary)};
import { BytePath } from "@rc2ts/host";
import { ffi } from "@rc2ts/c";
import { SmallCStr, Diag, DiagCtxtHandle, Level, Loc, msg } from ${q(dependencies)};

class Payload<N, T> {
    constructor(readonly tag: N, readonly v0: T) {}
}
export function fields<const N extends number>(tag: N) {
    return <T extends object>(v0: T) => new Payload(tag, v0);
}
export function unit<const N extends number>(tag: N) {
    return new Payload(tag, null);
}
export function choose<T>(value: ${name}<unknown>, arms: Record<keyof typeof ${name}, T>) {
    if (!("tag" in value)) throw TypeError("invalid ${name}");
    switch (value.tag) {
${layout.keys.map((field,i)=>"        case "+i+": return arms."+field+";").join("\n")}
    }
    throw RangeError("invalid ${name} tag");
}
function c_lossy(bytes: Uint8Array) {
    return Buffer.prototype.toString.call(Buffer.from(bytes), "utf8", 0, bytes.length - 1);
}

export function into_diag<L, D>(self: ${name}<L>, dcx: DiagCtxtHandle<D>, level: Level, at: Loc): Diag<D> {
    if (!("tag" in self)) throw TypeError("invalid ${name}");
    switch (self.tag) {
${layout.actions.join("\n")}
    }
    throw TypeError("invalid ${name}");
}
`);
  const decls:Row=["CString","c_uint","Path","SmallCStr","Diag","DiagCtxtHandle","Diagnostic","Level","format_diag_message","msg","Span","Loc","str","Variant","std"];
  const out=[...header,"import { "+decls.join(", ")+" } from "+q(dependencies)+";",
    "import { into_diag, unit, fields, choose } from "+q(ctx.relative(ctx.scope,"derive"))+";"];
  const names=[...decls,"into_diag","unit","fields","choose"];
  for(let i=0;i<rows.length;i++){
    const d=rows[i],row=d.row.slice(d.start),id=typeName(row[1]);
    need(d.vis==="crate"&&["enum","struct"].includes(row[0]),"crate diagnostic declaration");
    names.push(id);
    out.push("",...items[i].docs,...items[i].comments,...comments(d.attrs));
    if(!d.attrs.length){
      const impl=items[++i];
      need(impl&&row[0]==="struct","tuple wrapper");
      out.push(...impl.docs,...impl.comments,...wrap(layout,name,row,impl.body));
      continue;
    }
    read(d.attrs[0],"derive(Diagnostic)");
    if(d===en){
      need(d.attrs.length===1,"variant-specific annotations");
      out.push("export const "+id+" = {",...layout.layout,"} as const;",
        "export type "+id+"<$"+life+"> = Variant<typeof "+id+", $"+life+">;");
      continue;
    }
    for(const [index,attr] of d.attrs.slice(1).entries())literal(read(attr,index?"note(@@text)":"diag(@@text)").text);
    need(d.attrs.length>1,"diagnostic annotation");
    if(row[2]===";"){
      need(row.length===3,"unit diagnostic");
      out.push("export class "+id+" {}");
      continue;
    }
    const generic=row[2]==="<",region=generic?typeName(row[4]):"";
    const shape=read(row,"struct @name"+(generic?"<'@region>":"")+" @@members");
    const f=fields(inside(shape.members),region);
    need(generic===f.used,"unused or missing borrow");
    out.push("export interface "+id+(generic?"<$"+region+">":"")+" {",...f.lines.map(line=>"    "+line),"}");
  }
  distinct(names);
  return [...out,...footer,""].join("\n");
}
