// Lower a two-column ABI match to ordered, short-circuit bitset tests.
// Only pure guards are supported. Keep the ABI payload and call convention
// from the translated provider and require unguarded coverage of every pair.
import {basename} from "node:path";
import {bind,inside,print,read,type Captures} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {matchArms,parts as split,top} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {labels,maskEnum} from "./pattern-masks";
import {indent,stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {recordFamily} from "./record-modules";
import {need} from "./traversal-model";

function inputs(ctx:RecordIndex){
  const scope=ctx.scope;
  const source=definition(scope,"ExternAbi","enum","rustc_abi::extern_abi");
  const external=source.source().items.get("ExternAbi")!;
  const abi=maskEnum("ExternAbi",external.row.slice(external.start+2));
  const canon=definition(scope,"CanonAbi","enum","rustc_abi::canon_abi");
  const variants=new Map<string,string>();
  const fields=new Map<string,string[]>();
  const code=ctx.load(canon);
  need(code?.includes("export const CanonAbi = {"),"translated canonical ABI");
  for(const name of ["ArmCall","InterruptKind","X86Call"]){
    definition(scope,name,"enum",canon.id);
    const d=canon.source().items.get(name)!;
    fields.set(name,labels(d.row.slice(d.start+2)));
    need(code?.includes("export enum "+name+" {"),"canonical calling convention");
  }
  const d=canon.source().items.get("CanonAbi")!;
  for(const v of parts(d.row.slice(d.start+3,-1),true)){
    const field=bind(v,"@name(@type)");
    const id=(field??read(v,"@name")).name[0];
    const type=field?.type[0]??"";
    need(!variants.has(id)&&(!type||fields.has(type)),"canonical ABI variant");
    variants.set(id,type);
  }
  const spec=definition(scope,"Target","struct","rustc_target::spec");
  const target=scope.find(["Target"])!;
  const arch=scope.find(["Arch"]);
  need(arch?.owner===spec&&arch.name==="Arch","target architecture");
  for(const path of ["pub arch:Arch,","pub llvm_target:StaticCow<str>,","pub options:TargetOptions,",
    "impl Deref for Target{type Target=TargetOptions;#[inline]fn deref(&self)->&Self::Target{&self.options}}"])
    signature(spec,path);
  for(const k of ["Option","None","Some"])need(scope.prelude(k),"ABI map prelude");
  need(scope.primitive("bool"),"native boolean");
  const family=recordFamily(ctx,target),group=family.groups.get(spec);
  need(group,"target record family");
  const archNames=new Set(group.ts.split("export const Arch = {")[1]?.split("}")[0].split(",").map(entry=>entry.split(":")[0].trim()));
  need(archNames.size,"missing architecture table");
  function publish(){
    for(const s of family.full.keys())ctx.link(s);
    for(const g of family.groups.values())ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
    ctx.provide(scope,"api",variantTags(source,"ExternAbi")+"\n"+abi.masks("Pattern")+"\n");
    return [
      'import {ArmCall,CanonAbi,InterruptKind,X86Call} from "'+ctx.link(canon)+'"',
      'import {Pattern as ExternAbi,ExternAbi as Abi} from "./'+basename(scope.file,".rs")+'.api"',
      'import {Arch,Target} from "'+group!.spec+'"',
      'import {Option,Some,None,unwrapOption,unreachable} from "@rc2ts/compat"',
    ];
  }
  return {abi,variants,fields,archNames,spec,publish};
}

type Input=ReturnType<typeof inputs>;
type Mask=ReturnType<typeof maskEnum>;

function lowerResult(tokens:Row,env:Input,a:Captures):string{
  const row=tokens[0]==="{"?inside(tokens):tokens;
  if(row[0]==="return"){
    const r=row.at(-1)===";"?row.slice(1,-1):row.slice(1);
    if(bind(r,"@mapping::Invalid",a))return print(a,"@mapping.Invalid");
    const d=read(r,"@mapping::Deprecated(CanonAbi::@id)",a);
    need(env.variants.get(d.id[0])==="","deprecated ABI");
    return print(d,"@mapping.Deprecated(CanonAbi.@id)");
  }
  const tuple=bind(row,"CanonAbi::@id(@type::@field)");
  if(tuple){
    need(env.variants.get(tuple.id[0])===tuple.type[0]&&env.fields.get(tuple.type[0])?.includes(tuple.field[0]),"ABI argument");
    return print(tuple,"Direct(CanonAbi.@id(@type.@field))");
  }
  const tag=read(row,"CanonAbi::@id");
  need(env.variants.get(tag.id[0])==="","direct ABI");
  return print(tag,"Direct(CanonAbi.@id)");
}

function lowerMatch(env:Input,a:Captures,arch:Mask,os:string[]){
  const covered=env.abi.ids.map(()=>0),lines:string[]=[];
  for(const {pattern,value} of matchArms(inside(a.cases))){
    const i=top(pattern,"if"),cols=parts(inside(pattern.slice(0,i),"("));
    need(cols.length===2&&cols[0][0]!=="..","two-column match");
    const x=env.abi.parse(cols[0]),y=arch.parse(cols[1]);
    let guard="";
    if(i<pattern.length){
      const conditions=split(pattern.slice(i+1),"&&");
      need(conditions.length>0,"empty match guard");
      for(const t of conditions){
        if(bind(t,"!@varargs",a))guard+=print(a,"&&!@varargs");
        else{
          const b=read(t,(t[0]==="self"?"self.":"")+"os==@os::@platform",a);
          need(os.includes(b.platform[0]),"unknown OS");
          guard+="&&"+(t[0]==="self"?"this.":"")+print(b,"os===@os.@platform");
        }
      }
    }
    let live=false;
    for(let k=0;k<covered.length;k++)if((1<<k)&x.bits){
      if(y.bits&~covered[k])live=true;
      if(!guard)covered[k]|=y.bits;
    }
    need(live,"unreachable ABI pattern");
    lines.push("is("+x.code+","+y.code+")"+guard+"?"+lowerResult(value,env,a)+":");
  }
  need(covered.every(n=>n===arch.all),"non-exhaustive ABI pattern");
  return lines.join("\n")+"\nunreachable()";
}

function fromTarget(env:Input,a:Captures,arch:Mask,os:string[]){
  const seen=new Set<string>(),rows=matchArms(inside(a.archCases));
  const choices=rows.map(({pattern,value},i)=>{
    if(i===rows.length-1){
      read(pattern,"_");
      read(value,"@kind::@id",a);
      return arch.parse(value).code;
    }
    const lhs=split(pattern,"|").map(p=>{
      const b=read(p,"Arch::@id");
      const key=b.id[0];
      need(env.archNames.has(key)&&!seen.has(key),"target architecture "+key);
      seen.add(key);
      return print(a,"@target.arch===Arch.")+key;
    }).join("||");
    let rhs:string;
    const m=bind(value,"@kind::@id(if @target.llvm_target.starts_with(@@prefix){@sub::@yes}else{@sub::@no})",a);
    if(m){
      const t=arch.tuples.get(m.id[0]),prefix=stringToken(m.prefix[0]);
      need(t?.type===m.sub[0]&&t?.values.includes(m.yes[0])&&t.values.includes(m.no[0])&&prefix!==undefined,"conditional architecture");
      rhs=print(m,"@kind.@id(@target.llvm_target.startsWith(")+JSON.stringify(prefix)+print(m,")?@sub.@yes:@sub.@no)");
    }else{
      read(value,"@kind::@id",a);
      rhs=arch.parse(value).code;
    }
    return lhs+"?"+rhs+":";
  });
  const branches:string[]=[];
  let t=a.conditions;
  while(t[0]==="if"){
    const b=read(t,"if @target.@flag{@os::@id}else @@@rest",a);
    signature(env.spec,"pub "+b.flag[0]+":bool=false,");
    need(os.includes(b.id[0]),"bad platform");
    branches.push(print(b,"@target.options.@flag?@os.@id:"));
    t=b.rest;
  }
  const last=read(t,"{@os::@id}",a);
  need(branches.length>0&&os.includes(last.id[0]),"fallback OS");
  branches.push(print(last,"@os.@id"));
  return print(a,"static @build(@target:Target){\n")+
    "    const arch=\n"+indent(indent(choices.join("\n")))+"\n    const os=\n"+
    indent(indent(branches.join("\n")))+print(a,"\n    return new @map(arch,os)\n}");
}

export function abiMapping(tokens:Row,open?:()=>RecordIndex){
  if(!open||!["CanonAbi","ExternAbi","Arch","Target","match","impl"].every(x=>tokens.includes(x)))return;
  const {imports,items,header,footer}=sections(tokens);
  if(!bind(imports,"use rustc_abi::{ArmCall,CanonAbi,ExternAbi,InterruptKind,X86Call};use crate::spec::{Arch,Target};"))return;
  const env=inputs(open());
  need(items.length===7,"ABI mapping module");
  const [decl,output,methods,body,kinds,systems,subtypes]=items;
  const d=read(decl.body,"#[derive(Clone,Debug)]pub struct @map{arch:@kind,os:@os,}");
  const o=read(output.body,"#[derive(Copy,Clone,Debug)]pub enum @mapping{Direct(CanonAbi),Deprecated(CanonAbi),Invalid,}",d);
  const m=read(methods.body,`impl @mapping{
    pub fn @option(self)->Option<CanonAbi>{
      match self{Self::Direct(@abi)|Self::Deprecated(@abi)=>Some(@abi),Self::Invalid=>None,}
    }
    #[track_caller]pub fn @unwrap(self)->CanonAbi{self.@option().unwrap()}
    pub fn @mapped(self)->bool{self.@option().is_some()}
  }`,o);
  const f=read(body.body,`impl @map{
    pub fn @build(@target:&Target)->Self{
      let arch=match @target.arch @@archCases;
      let os=@@@conditions;
      @map{arch,os}
    }
    pub fn @lower(&self,@external:ExternAbi,@varargs:bool)->@mapping{
      let @map{os,arch}=*self;
      if @external==ExternAbi::@special{match os{@os::@support=>{} _=>return @mapping::Invalid,}}
      let @converted=match(@external,arch)@@cases;
      @mapping::Direct(@converted)
    }
  }`,m);
  const a=read(subtypes.body,"#[derive(Debug,PartialEq,Copy,Clone)]enum @sub @@values",f);
  const sub=labels(a.values);
  const arch=maskEnum(a.kind[0],read(kinds.body,"#[derive(Debug,PartialEq,Copy,Clone)]enum @kind @@kinds",a).kinds,new Map([[a.sub[0],sub]]));
  const os=labels(read(systems.body,"#[derive(Debug,PartialEq,Copy,Clone)]enum @os @@systems",a).systems);
  distinct([a.kind[0],a.os[0],a.sub[0],a.map[0],a.mapping[0],a.external[0],a.varargs[0],a.target[0],
    "is","mask","Direct","arch","os","ExternAbi","Abi","Arch","CanonAbi","ArmCall","X86Call","InterruptKind","unreachable","Some","None","unwrapOption"]);
  distinct([a.option[0],a.mapped[0],a.unwrap[0],"abi","tag","constructor"]);
  need(os.includes(a.support[0])&&env.abi.ids.includes(a.special[0])&&a.lower[0]!=="constructor","ABI precondition");
  const notes=(item:typeof decl)=>[...item.docs,...item.comments];
  const lower=print(a,`@lower(@external:Abi,@varargs:boolean):@mapping{
    const {os,arch}=this
    if(!Number.isInteger(@external)||@external<0||@external>=${env.abi.ids.length})throw RangeError("ABI")
    if(@external===Abi.@special&&os!==@os.@support)return @mapping.Invalid
    const _=-1,mask=1<<@external,is=(e:number,a:number)=>(mask&e)!==0&&(arch&a)!==0
    const {Direct}=@mapping
    return (
`)+indent(indent(lowerMatch(env,a,arch,os)))+"\n    )\n}";
  return [...header,...env.publish(),...notes(output),...notes(methods),print(a,`export class @mapping {
    private constructor(readonly tag:0|1|2,private abi:Option<CanonAbi>){}
    static Direct(abi:CanonAbi){return new @mapping(0,Some(abi))}
    static Deprecated(abi:CanonAbi){return new @mapping(1,Some(abi))}
    static get Invalid(){return new @mapping(2,None)}
    @option():Option<CanonAbi>{return this.abi}
    @unwrap():CanonAbi{return unwrapOption(this.@option())}
    @mapped():boolean{return this.@option()!==None}
}`),...notes(decl),...notes(body),print(a,`export class @map{
    private constructor(readonly arch:@kind,readonly os:@os){}`),
    indent(fromTarget(env,a,arch,os)),indent(lower),"}",...notes(kinds),arch.code,
    ...notes(systems),"enum "+a.os[0]+" {"+os.join(",")+"}",
    ...notes(subtypes),"enum "+a.sub[0]+" {"+sub.join(",")+"}",...footer,""].join("\n");
}
