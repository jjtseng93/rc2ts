import type {RecordIndex,RecordScope,RecordBinding} from "./record-index";
import {find,entries,same} from "./query-contract";
import {matchArms} from "./fragment";
import {read,bind,inside} from "./choice-head";
import {stringToken,indent} from "./record-code";
import {parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {backendTarget} from "./backend-target";

function exported(b:RecordBinding){
  const item=b.owner.source().items.get(b.name);
  need(item?.vis==="pub"&&b.kind==="fn","missing feature conversion");
  return item.row.slice(item.start);
}
function str(t:string){
  const s=stringToken(t);
  need(s!==undefined,"expected feature literal");
  return JSON.stringify(s);
}

// Preserve arm order (including the default) and make a fresh vector on
// each call. An architecture appearing in several or-patterns is valid.
function architecture(b:RecordBinding,names:Set<string>){
  const row=exported(b);
  const {f,target,s,arms}=read(row,`fn @f<'@a>(@target:&Target,@s:&'@a str)->SmallVec<[&'@a str;2]>{
    match (&@target.arch,@s) @@arms }`);
  const v=typeName(s[0]),t=typeName(target[0]),values=matchArms(inside(arms)),fallback=values.pop();
  need(fallback&&bind(fallback.pattern,"(_,@s)",{s})&&bind(fallback.value,"smallvec![@s]",{s}),"feature fallback");
  const name=v==="a"?"arch":"a";
  const lines=["const "+name+" = "+t+".arch;"];
  for(const {pattern,value} of values){
    const {arch,key}=read(pattern,"(@@@arch,@@key)");
    const tests=parts(arch.map(x=>x==="|"?",":x),true).map(p=>{
      const id=read(p,"&Arch::@name").name[0];need(names.has(id),"target architecture "+id);
      return name+" === Arch."+id;
    });
    const {args}=read(value[0]==="{"?inside(value):value,"smallvec!@@args");
    const items=parts(inside(args,"["),true).map(q=>{need(q.length===1,"single literal");return str(q[0]);});
    const condition=tests.length===1?tests[0]:"("+tests.join(" || ")+")";
    lines.push("if ("+condition+" && "+v+" === "+str(key[0])+") return smallvec("+items.join(", ")+");");
  }
  lines.push("return smallvec("+v+");");
  return {row,ts:"export function "+typeName(f[0])+"("+t+': Pick<Target,"arch">, '+v+": string): SmallVec {\n"+indent(lines.join("\n"))+"\n}"};
}

function extension(b:RecordBinding){
  const row=exported(b);
  const {f,feature,result,arms}=read(row,`fn @f(@feature:&str)->Option<&'static str>{
    let @result=match @feature @@arms;Some(@result)}`);
  const values=matchArms(inside(arms)),fallback=values.pop(),table=new Map<string,string>();
  need(fallback&&bind(fallback.pattern,"_")&&bind(fallback.value,"return None"),"feature default");
  for(const {pattern,value} of values){
    need(value.length===1,"extension name");
    for(const key of parts(pattern.map(t=>t==="|"?",":t),true)){
      need(key.length===1,"feature key");
      const literal=str(key[0]);
      if(!table.has(literal))table.set(literal,str(value[0]));
    }
  }
  const id=typeName(feature[0]),v=typeName(result[0]);
  const pairs=Array.from(table,([key,value])=>"["+key+", "+value+"],");
  return {row,ts:`const extensions = new Map([
${indent(pairs.join("\n"))}
]);
export function ${typeName(f[0])}(${id}: string): string|null {
    let ${v} = extensions.get(${id});
    return ${v} ?? null;
}`};
}

function strings(b:RecordBinding){
  const row=exported(b);
  const {f,feature,skip,stripped}=read(row,`fn @f(@feature:&str)->Option<String>{
    if @feature.contains(@@skip){return None;}
    if @feature.starts_with('-'){Some(format!("no{}",@feature))}
    else if let Some(@stripped)=@feature.strip_prefix('+'){Some(@stripped.to_string())}
    else{Some(@feature.to_string())}}`);
  const v=typeName(feature[0]),t=typeName(stripped[0]);
  return {row,ts:`export function ${typeName(f[0])}(${v}: string): string|null {
    if (${v}.includes(${str(skip[0])})) return null;
    if (${v}.startsWith("-")) return "no" + ${v};
    if (${v}.startsWith("+")) {
        let ${t} = ${v}.slice(1);
        return ${t}.toString();
    }
    return ${v}.toString();
}`};
}

export function featureNames(ctx:RecordIndex,s:RecordScope,keys:string[]){
  const [map,ext,filter]=keys.map(k=>find(s,k)),u=map.owner;
  need(u===ext.owner&&u===filter.owner&&u.local,"feature helper module");
  const pkg=u.find(["SmallVec"]);
  need(pkg?.kind==="struct"&&pkg.owner.registry?.startsWith("smallvec-1.")&&u.macro(["smallvec"])?.owner===pkg.owner,"smallvec contract");
  const arch=find(u,"Arch");
  same(s,"Arch",arch);same(u,"Target",find(arch.owner,"Target"));
  const {target,architectures}=backendTarget(ctx,arch);
  const projected=[architecture(map,architectures),extension(ext),strings(filter)];
  const rs="use rustc_data_structures::smallvec::{SmallVec,smallvec};use rustc_target::spec::{Arch,Target};\n"+
    projected.map(({row})=>"pub "+row.join(" ")).join("\n");
  const ts=`import {Arch, type Target} from "${target}";
type SmallVec=string[];
function smallvec(...items:string[]):SmallVec{return items;}
${projected.map(({ts})=>ts).join("\n\n")}
`;
  checkSimilarity(u.id+"::features",rs,ts);
  return ctx.provide(u,"features",ts);
}

export function linkageCondition(ctx:RecordIndex,s:RecordScope,key:string){
  const b=find(s,key),row=exported(b);
  const {name,v,arms}=read(row,"fn @name(@v:Linkage)->bool{match @v @@arms}");
  const spec=ctx.typeImport(b.owner,["Linkage"]),link=find(b.owner,"Linkage");
  same(find(s,"CodegenFnAttrFlags").owner,"Linkage",link);
  const missing=new Set(entries(link).keys()),lines:Row=[];
  for(const {pattern,value} of matchArms(inside(arms))){
    need(value.length===1&&["true","false"].includes(value[0]),"boolean linkage condition");
    for(const choice of parts(pattern.map(x=>x==="|"?",":x),true)){
      const id=read(choice,"Linkage::@k").k[0];
      need(missing.delete(id),"unknown linkage "+id);lines.push("case Linkage."+id+":");
    }
    lines[lines.length-1]+=" return "+value[0]+";";
  }
  need(!missing.size,"incomplete linkage check");
  const ts=`import {Linkage} from "${spec}";
export function ${typeName(name[0])}(${typeName(v[0])}:Linkage):boolean {
    switch (${typeName(v[0])}) {
${indent(indent(lines.join("\n")))}
    }
}
`;
  checkSimilarity(b.owner.id+"::"+b.name,"use rustc_attr_ir::Linkage;pub "+row.join(" "),ts);
  return {base:ctx.provide(b.owner,"linkage",ts),spec};
}
