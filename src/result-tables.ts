// Data-bearing enums use checked per-variant constructor signatures and the
// discriminant from declaration order. A separate ordered enum can then
// supply comparisons and exhaustive, side-effect-free predicate tables.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {matchArms} from "./fragment";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {decl,members} from "./receiver-types";
import {typeName,variants,type Variant} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import {unitEnum} from "./unit-enum";
import type {ResolveUse} from "./use";
import {outerConversion} from "./result-conversion";

type Notes=(at:number)=>Row;

function predicates(e:Entry,key:string,vals:Map<string,Variant>,scope:RecordScope,notes:Notes){
  const {at,d:{row:r}}=e;
  need(shape(r.slice(0,3),"impl "+key+"{"),"ordered enum impl");
  const output=[...notes(at+3),"export const "+key+"Impl = {"],seen=new Set<string>();
  function value(id:string){
    const v=scope.variant([id]);
    need(v?.name===key&&v.owner===scope&&v.variant===id&&vals.has(id),"local variant from glob");
    return key+"."+id;
  }
  let offset=at+3;
  for(const {row:m} of members(r,2)){
    const h=shape(m.slice(0,9),"pub fn @name(self)->bool{");
    need(h&&!seen.has(h.name)&&typeName(h.name)===h.name,"boolean method");
    seen.add(h.name);output.push(...notes(offset+=m.length).map(c=>"    "+c));
    const b=m.slice(9,-1),eq=shape(b,"self==@id"),compare=eq??shape(b,"self<=@id");
    if(compare){
      output.push("    "+h.name+"(self: "+key+"): bool {",
        "        return self "+(eq?"===":"<=")+" "+value(compare.id)+";","    },");
    }else{
      need(shape(b.slice(0,3),"match self{")&&b.at(-1)==="}","finite boolean match");
      output.push("    "+h.name+": cases("+key+", {");
      const left=new Set(vals.keys());
      for(const a of matchArms(b.slice(3,-1))){
        need(a.value.length===1&&["true","false"].includes(a.value[0])&&a.pattern.length%2,"constant arm");
        for(const [i,id] of a.pattern.entries()){
          if(i%2)need(id==="|","or-pattern");
          else need(value(id)&&left.delete(id),"distinct pattern");
        }
        output.push('        "'+a.pattern.join("")+'": '+a.value[0]+",");
      }
      need(!left.size,"exhaustive predicate");output.push("    }),");
    }
  }
  need(seen.size,"predicate methods");
  return [...output,...notes(at+r.length),"};",""];
}

function table(e:Entry,name:string,life:string|undefined,operand:(r:Row)=>string,notes:Notes,wrapped=false){
  const {at,d:{row:r,start,attrs,vis}}=e,index=r.indexOf("{");
  need(vis==="pub"&&shape(r.slice(start,index),"enum "+name+(life?"<'"+life+">":""))&&r.at(-1)==="}"&&
    !r.slice(index).includes("#"),"enum header");
  const body=r.slice(index+1,-1),vals=variants(body);
  const out=[...notes(at+index),...attrs.map(a=>attributeComment(["#","[",...a,"]"]))];
  const plain=[...vals.values()].every(v=>!v.tuple&&!v.fields);
  if(plain){
    let offset=at+index+1;
    const names=Array.from(vals.keys(),name=>({name,docs:notes(offset+=2).map(c=>"    "+c)}));
    out.push(unitEnum(name,names,notes(at+r.length)),"");
  }else{
    let i=0,offset=0;
    out.push("export const "+name+" = {");
    for(const [k,v] of vals){
      const where=body.indexOf(k,offset);
      need(where>=0&&typeName(k)===k,"variant name");
      const docs=notes(at+index+where+2).map(c=>"    "+c);
      offset=where+1;
      // The unit and payload of an error can flow through one nested
      // variant. Give both the same slots to retain direct native reads.
      let rhs=wrapped?"{ tag: "+i+", cause: undefined }":String(i);
      if(v.fields){
        need(v.fields.size,"named data");
        const fields=Array.from(v.fields.values(),f=>typeName(f.name)+": "+operand(f.type));
        rhs="fields("+i+")<{ "+fields.join(", ")+" }>";
      }
      if(v.tuple){
        need(v.tuple.length===1,"single tuple field");
        const ty=operand(v.tuple[0]);
        rhs=wrapped?"(cause: "+ty+") { return { tag: "+i+", cause } as const; }":"variant("+i+")<"+ty+">";
      }
      out.push(...docs,"    "+k+(wrapped&&v.tuple?"":": ")+rhs+",");i++;
    }
    out.push(...notes(at+r.length),"} as const;","export type "+name+" = Variant<typeof "+name+">;","");
  }
  return {out,vals,plain};
}

export function resultTables(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["enum","impl","type","From","TypeVisitable","StableHash"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["type","enum","impl"]);
  if(!plan||plan.items.map(e=>e.kind).join()!=="type,type,enum,enum,impl,enum,impl,impl")return;
  const {items:[first,second,candidates,ordered,impl,errors,wrap,repack],groups,notes}=plan;
  const a=shape(first.d.row,"pub type @alias<'@l,@env>=@cache<(@env,@ns::@key<'@l>),@result<'@l,@candidate<'@l>>>;");
  const b=shape(second.d.row,"pub type @alias<'@l,@env>=@cache<(@env,@ns::@key<'@l>),@value>;");
  if(!a||!b||a.cache!==b.cache||a.ns!==b.ns)return;
  const ctx=resolve.recordIndex(),{scope}=ctx,imports:Row=[],seen=new Set<string>(),operands=new Set<string>();
  let glob=false,origin="";
  const derives:Row=[];
  for(const u of groups.flat()){
    const k=u.local,dep=scope.find(u.path);
    need(dep&&!u.selfImport,"enum dependency");
    if(u.glob){
      need(!glob&&dep.kind==="enum"&&dep.owner===scope&&dep.name===b.value,"local enum glob");
      glob=true;continue;
    }
    need(k===dep.name&&sameBinding(scope.find([k]),dep)&&!seen.has(k),"import binding");
    seen.add(k);
    if(dep.kind==="macro"){
      const der=resolve.deriveType?.(u);
      need(der&&resolve.isDerive?.(k,[])&&!der.attribute&&dep.owner.id==="rustc_macros"&&
        !derives.includes(k)&&(!origin||der.spec===origin),"derived operation");
      derives.push(k);origin=der.spec;
    }else if(k===a.ns||k===a.result||dep.kind==="enum"&&dep.owner===scope.parent?.())continue;
    else{
      need(["enum","struct"].includes(dep.kind),"external value type");
      imports.push("import type { "+k+" } from "+JSON.stringify(ctx.typeImport(scope,u.path))+";");
      if(k!==a.cache)operands.add(k);
    }
  }
  need(glob&&["StableHash","TypeVisitable"].every(k=>derives.includes(k))&&derives.length===2&&
    ["usize","bool"].every(k=>scope.primitive(k))&&scope.prelude("From"),"verified enum operations");
  imports.push("import type { "+derives.join(", ")+" } from "+JSON.stringify(origin)+";");
  need(seen.size===operands.size+derives.length+4&&[a.alias,b.alias,a.env,b.env,a.candidate,b.value].every(n=>typeName(n)===n&&!seen.has(n))&&
    ![a.ns,a.cache,a.result,a.candidate].includes(a.env)&&![b.ns,b.cache,b.value].includes(b.env),"alias bindings");
  const cache=scope.find([a.cache]),ns=scope.find([a.ns]);
  need(cache&&seen.has(a.cache)&&cache.kind==="struct"&&ns?.kind==="mod"&&seen.has(a.ns),"cache type");
  const d=decl(cache);
  need(shape(d.row.slice(d.start,d.row.indexOf("{")),"struct "+a.cache+"<@key,@value>"),"binary cache type");
  const member=(k:string)=>{
    const path=[a.ns,k],d=scope.find(path);
    need(d?.kind==="type"&&d.name===k,"imported type alias");
    return ctx.typeImport(scope,path,true);
  }
  const path=member(a.key);
  need(path===member(b.key),"common type module");
  imports.push("import type * as "+a.ns+" from "+JSON.stringify(path)+";");
  const left=new Set(operands);
  const operand=(row:Row)=>{
    if(row.length===1){
      const name=row[0];need(["usize","bool"].includes(name)||operands.has(name),"variant type "+name);
      left.delete(name);return name;
    }
    need(shape(row,a.ns+"::"+b.key+"<'"+a.l+">"),"borrowed alias");
    return a.ns+"."+b.key;
  }
  const err=errors.d.row[errors.d.start+1],attrs=(e:Entry,p:string)=>e.d.attrs.length===1&&shape(e.d.attrs[0],"derive("+p+")");
  need(attrs(candidates,"PartialEq,Eq,Debug,Clone,TypeVisitable")&&attrs(ordered,"Copy,Clone,Debug,PartialOrd,Ord,PartialEq,Eq,StableHash")&&
    attrs(errors,"Copy,Clone,Debug,PartialEq,Eq,StableHash"),"ordered and payload enum derives");
  const lead=notes(first.at);
  const out=[
    "export type "+a.alias+"<"+a.env+"> =",
    "    "+a.cache+"<["+a.env+", "+a.ns+"."+a.key+"], "+a.result+"<"+a.candidate+">>;","",
    ...notes(second.at+1),"export type "+b.alias+"<"+b.env+"> =",
    "    "+b.cache+"<["+b.env+", "+b.ns+"."+b.key+"], "+b.value+">;",""];
  const c=table(candidates,a.candidate,a.l,operand,notes),o=table(ordered,b.value,undefined,operand,notes);
  need(!c.plain&&o.plain,"payload and ordinal tables");
  out.push(...c.out,...o.out,...predicates(impl,b.value,o.vals,scope,notes));
  const e=table(errors,err,undefined,operand,notes,true);
  need(!left.size&&!e.plain,"all imported payload types used");
  out.push(...e.out,...outerConversion(ctx,wrap,repack,e.vals,err,a.result,seen,imports,notes));
  imports.push('import { bool, usize, Variant, variant, fields, cases } from "@rc2ts/compat";');
  return [...lead,...imports,"",...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
