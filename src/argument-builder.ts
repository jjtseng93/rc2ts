// Borrowed method families for constructing generic arguments. Follow
// Self:: calls into their declaring impl, including the recursive fill.
// Non-projected methods and enum variants cannot be requested by a caller.
import {InputContracts} from "./input-contracts";
import {readField} from "./input-operations";
import {recordVars,sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {decl,members} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function methods(b:RecordBinding){
  const rows:string[]=[],all=new Map<string,string[]>();
  for(const d of b.owner.source().implementations){
    const brace=d.row.indexOf("{");
    if(!shape(d.row.slice(0,brace),"impl<'tcx>"+b.name+"<'tcx>"))continue;
    for(const m of members(d.row,brace)){
      if(m.row[m.start]!=="fn"||m.vis!=="pub"||m.attrs.length)continue;
      const name=m.row[m.start+1];
      need(!all.has(name),"ambiguous method");
      all.set(name,m.row);
    }
  }
  function read(name:string){
    const row=all.get(typeName(name));
    need(row,"unverified associated method "+name);
    all.delete(name);
    rows.push(row.join(" "));
    return new MethodSyntax(row);
  }
  return {read,source:()=>"impl<'tcx> "+b.name+"<'tcx> {\n"+rows.join("\n")+"\n}"};
}
function distinct(...keys:string[]){
  need(new Set(keys.map(typeName)).size===keys.length,"shadowed generic argument");
}
function fnMut(c:MethodSyntax,param:string){
  c.need("where",param,":","FnMut","(","&","ty","::","GenericParamDef",",","&","[","GenericArg",
    "<","'","tcx",">","]",")","->","GenericArg","<","'","tcx",">",",","{");
}
const callback="(param: ty.GenericParamDef, args: readonly GenericArg<tcx>[]) => GenericArg<tcx>";
function filling(read:(name:string)=>MethodSyntax,fn:string,recurse:boolean){
  const c=read(fn);
  c.need("pub","fn",fn,"<");
  const F=c.take();c.need(">");
  const p=shape(c.group("("),"@args:&mut SmallVec<[GenericArg<'tcx>;8]>,"+
    (recurse?"@cx:TyCtxt<'tcx>,":"")+"@defs:&ty::Generics,@mk:&mut "+F+",");
  need(p,"borrowed arguments");
  const {args,defs,mk,cx}=p;
  fnMut(c,F);
  const lines=[`    ${fn}<tcx>(`,`        ${args}: SmallVec<GenericArg<tcx>>,`];
  if(recurse)lines.push(`        ${cx}: TyCtxt<tcx>,`);
  lines.push(`        ${defs}: ty.Generics,`,`        ${mk}: ${callback},`,"    ): void {");
  if(recurse){
    c.need("if","let","Some","(");
    const id=c.take();c.need(")","=",defs,".","parent","{","let");
    const parent=c.take();distinct(args,cx,defs,mk,id,parent,"GenericArgs");
    c.need("=",cx,".","generics_of","(",id,")",";","Self","::",fn,"(",args,",",cx,",",parent,",",mk,")",";","}","Self","::");
    const child=c.take();
    c.need("(",args,",",defs,",",mk,")","}");c.done();
    lines.push(`        let ${id} = ${defs}.parent;`,`        if (${id} !== null) {`,
      `            let ${parent} = ${cx}.generics_of(${id});`,
      `            GenericArgs.${fn}(${args}, ${cx}, ${parent}, ${mk});`,"        }",
      `        GenericArgs.${child}(${args}, ${defs}, ${mk});`,"    },");
    return {lines,child};
  }
  c.need(args,".","reserve","(",defs,".","own_params",".","len","(",")",")",";","for");
  const param=c.take();c.need("in","&",defs,".","own_params","{","let");
  const kind=c.take();distinct(args,defs,mk,param,kind,"assert_eq");
  c.need("=",mk,"(",param,",",args,")",";","assert_eq","!","(",param,".","index","as","usize",",",args,".","len","(",")",",");
  const message=stringToken(c.take());
  need(message==="{"+args+":#?}, {"+defs+":#?}","pretty Debug fields");
  c.need(")",";",args,".","push","(",kind,")",";","}","}");c.done();
  lines.push(`        ${args}.reserve(${defs}.own_params.length);`,`        for (let ${param} of ${defs}.own_params) {`,
    `            let ${kind} = ${mk}(${param}, ${args}.as_slice());`,
    `            assert_eq(${param}.index, ${args}.len(), ${JSON.stringify(message)}, ${args}, ${defs});`,
    `            ${args}.push(${kind});`,"        }","    },");
  return {lines,child:""};
}

function build(b:RecordBinding,entry:string,spec:string){
  const {read,source}=methods(b),head=read(entry);
  head.need("pub","fn",entry);
  const p=shape(head.group("("),"@cx:TyCtxt<'tcx>,@id:impl Into<DefId>");
  need(p,"identity arguments");
  head.need("->","GenericArgs","<","'","tcx",">","{","Self","::");
  const fn=typeName(head.take());
  head.need("(",p.cx,",",p.id,".","into","(",")",",","|");
  const param=head.take();distinct(p.cx,p.id,param,"GenericArgs");
  head.need(",","_","|",p.cx,".","mk_param_from_def","(",param,")",")","}");head.done();
  const c=read(fn);c.need("pub","fn",fn,"<");
  const F=c.take();c.need(">");
  const arg=shape(c.group("("),"@cx:TyCtxt<'tcx>,@id:DefId,mut @mk:"+F);
  need(arg,"constructor inputs");
  const {cx,id,mk}=arg;
  c.need("->","GenericArgs","<","'","tcx",">");fnMut(c,F);
  c.need("let");
  const defs=c.take();c.need("=",cx,".","generics_of","(",id,")",";","let");
  const count=c.take();c.need("=",defs,".","count","(",")",";","let","mut");
  const args=c.take();distinct(cx,id,mk,defs,count,args,"GenericArgs","SmallVec");
  c.need("=","SmallVec","::","with_capacity","(",count,")",";","Self","::");
  const fill=c.take();
  c.need("(","&","mut",args,",",cx,",",defs,",","&","mut",mk,")",";",cx,".","mk_args","(","&",args,")","}");c.done();
  const first=filling(read,fill,true),last=filling(read,first.child,false);
  const ts=[
    `import { DefId, Into, ty, TyCtxt, GenericArg, GenericArgs as Args } from "${spec}";`,
    'import { ArgVec as SmallVec, assert_index_eq as assert_eq } from "@rc2ts/collections";',"",
    "export const GenericArgs = {",
    `    ${entry}<tcx>(${p.cx}: TyCtxt<tcx>, ${p.id}: Into<DefId>): Args<tcx> {`,
    `        return GenericArgs.${fn}(${p.cx}, ${p.id}.into(), (${param}, _) => ${p.cx}.mk_param_from_def(${param}));`,
    "    },",`    ${fn}<tcx>(${cx}: TyCtxt<tcx>, ${id}: DefId, ${mk}: ${callback}): Args<tcx> {`,
    `        let ${defs} = ${cx}.generics_of(${id});`,`        let ${count} = ${defs}.count();`,
    `        let ${args} = SmallVec.with_capacity<GenericArg<tcx>>(${count});`,
    `        GenericArgs.${fill}(${args}, ${cx}, ${defs}, ${mk});`,
    `        return ${cx}.mk_args(${args}.as_slice());`,"    },",...first.lines,...last.lines,"};",""].join("\n");
  signature(b.owner,"use rustc_hir::def_id::DefId;");
  signature(b.owner,"use smallvec::SmallVec;");
  const rust="use rustc_hir::def_id::DefId; use smallvec::SmallVec; use crate::ty::{self,TyCtxt};\n"+source();
  const report=checkSimilarity(b.owner.id+"::"+entry+" 片段",rust,ts);
  return {report,ts};
}

function instance(b:RecordBinding,entry:string,spec:string){
  const {read,source}=methods(b),c=read(entry),d=decl(b),record=d.row.slice(d.start);
  const kind=b.owner.find(["InstanceKind"]),visitor=b.owner.find(["TypeVisitableExt"]);
  need(kind?.owner===b.owner&&kind.kind==="enum"&&visitor?.owner.id==="rustc_type_ir::visit"&&
    shape(record,"struct Instance<'tcx>{pub def:InstanceKind<'tcx>,pub args:GenericArgs<'tcx>,}"),"instance input");
  signature(b.owner,"pub enum InstanceKind<'tcx>{Item(DefId),");
  signature(visitor.owner,"fn has_escaping_bound_vars(&self)->bool{self.has_vars_bound_at_or_above(ty::INNERMOST)}");
  c.need("pub","fn",entry);
  const p=shape(c.group("("),"@id:DefId,@args:GenericArgs<'tcx>");
  need(p,"instance signature");
  const {id,args}=p;
  distinct(id,args,"assert");
  c.need("->","Instance","<","'","tcx",">","{","assert","!","(","!",args,".","has_escaping_bound_vars","(",")",",");
  const message=stringToken(c.take());
  need(message&&message.indexOf("{"+id+":?}")>=0&&message.indexOf("{"+args+":?}")>message.indexOf("{"+id+":?}")&&
    !/[{}]/.test(message.replace("{"+id+":?}","").replace("{"+args+":?}","")),"instance diagnostic");
  c.need(")",";","Instance","{","def",":","InstanceKind","::","Item","(",id,")",",","args","}","}");c.done();
  need(args==="args","shorthand field");
  const ts=[
    `import { DefId, GenericArgs } from "${spec}";`,
    'import { assert_debug as assert } from "@rc2ts/collections";',"",
    "export interface Instance<tcx> {","    def: InstanceKind<tcx>,","    args: GenericArgs<tcx>,","}",
    "type InstanceKind<tcx> = { Item: DefId };",
    "export abstract class Instance<tcx> {",
    `    static ${entry}<tcx>(${id}: DefId, ${args}: GenericArgs<tcx>): Instance<tcx> {`,
    "        assert(",`            !${args}.has_escaping_bound_vars(),`,
    `            ${JSON.stringify(message)},`,`            ${id}, ${args}`,"        );",
    `        return { def: { Item: ${id} }, ${args} };`,"    }","}",""].join("\n");
  const rust="use rustc_hir::def_id::DefId; use crate::ty::{GenericArgs,TypeVisitableExt};\n"+
    d.row.join(" ")+"\npub enum InstanceKind<'tcx>{ Item(DefId), }\n"+source();
  const report=checkSimilarity(b.owner.id+"::"+entry+" 片段",rust,ts);
  return {report,ts};
}

export function argumentBuilder(ctx:RecordIndex,query:RecordScope,generic:RecordBinding,identity:string){
  const g=generic.owner,t=g.find(["TyCtxt"]),defs=g.find(["ty","Generics"]),params=g.find(["ty","GenericParamDef"]);
  const id=g.find(["DefId"]),vec=g.find(["SmallVec"]);
  need(g.id==="rustc_middle::ty::generic_args"&&
    generic.name==="GenericArgs"&&generic.kind==="struct"&&
    id?.owner.id==="rustc_span::def_id"&&
    sameBinding(query.find(["DefId"]),id)&&t&&sameBinding(ctx.scope.find(["TyCtxt"]),t)&&
    defs?.owner.id==="rustc_middle::ty::generics"&&params?.owner===defs.owner&&
    sameBinding(query.find(["ty","Generics"]),defs)&&
    g.find(["GenericArg"])?.owner===g&&g.prelude("Some")&&g.prelude("Into")&&g.prelude("FnMut")&&
    (vec?.external==="smallvec::SmallVec"||vec?.owner.id==="smallvec"&&vec.kind==="struct"&&!vec.owner.local),
    "generic builder inputs");
  signature(defs.owner,"pub struct Generics{pub parent:Option<DefId>,pub parent_count:usize,pub own_params:Vec<GenericParamDef>,");
  signature(defs.owner,"pub struct GenericParamDef{pub name:Symbol,pub def_id:DefId,pub index:u32,");
  signature(defs.owner,"pub fn count(&self)->usize{self.parent_count+self.own_params.len()}");
  signature(query,"query generics_of(key:DefId)->&'tcx ty::Generics{");
  signature(t.owner,"pub fn mk_param_from_def(self,param:&ty::GenericParamDef)->GenericArg<'tcx>{");
  signature(t.owner,"pub fn mk_args(self,args:&[GenericArg<'tcx>])->ty::GenericArgs<'tcx>{");
  const inputs=new InputContracts(ctx);
  for(const key of ["index","krate"])inputs.field(readField(g,{name:id.name,binding:id,args:[]},key,recordVars(id).vars));
  inputs.publish();
  const dep=ctx.contractExport(["rustc_span","def_id","DefId"],id);
  const input=ctx.inputs(g,`import type { DebugValue } from "@rc2ts/collections";
export type DefId = import("${dep}").DefId;
export interface Into<T> { into(): T }
export namespace ty {
    interface GenericParamDef { readonly index: number }
    interface Generics extends DebugValue {
        readonly parent: DefId | null;
        readonly own_params: readonly GenericParamDef[];
        count(): number;
    }
}
export interface GenericArg<tcx> extends DebugValue { readonly value: tcx }
export interface GenericArgs<tcx> extends DebugValue {
    readonly items: readonly GenericArg<tcx>[];
    has_escaping_bound_vars(): boolean;
}
export interface TyCtxt<tcx> {
    mk_param_from_def(param: ty.GenericParamDef): GenericArg<tcx>;
    generics_of(id: DefId): ty.Generics;
    mk_args(args: readonly GenericArg<tcx>[]): GenericArgs<tcx>;
}
`);
  const a=build(generic,identity,input);
  return {generic:ctx.provide(g,generic.name,a.ts),input,report:a.report};
}

export function argumentBuilders(ctx:RecordIndex,query:RecordScope,generic:RecordBinding,inst:RecordBinding,
  identity:string,constructor:string){
  const i=inst.owner,id=ctx.scope.find(["DefId"]);
  need(i.id==="rustc_middle::ty::instance"&&inst.name==="Instance"&&inst.kind==="struct"&&
    sameBinding(i.find(["GenericArgs"]),generic)&&id&&sameBinding(generic.owner.find(["DefId"]),id)&&
    sameBinding(i.find(["DefId"]),id)&&sameBinding(query.find(["ty","Instance"]),inst),"instance inputs");
  const a=argumentBuilder(ctx,query,generic,identity),input=a.input;
  const raw=ctx.inputs(i,`export type DefId = import("${input}").DefId & import("@rc2ts/collections").DebugValue;
export type { GenericArgs } from "${input}";
`);
  const b=instance(inst,constructor,raw);
  return {generic:a.generic,instance:ctx.provide(i,inst.name,b.ts),reports:[a.report,b.report]};
}
