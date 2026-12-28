// Expand equality edges in the order chosen by iter_outlives. Reversing
// traversal changes the order of *source* pairs only. Origins are borrowed
// by both directed edges and must never be cloned or interned.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {decl,members} from "./receiver-types";
import {typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {internedRegions} from "./region-relations";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function arms(c:MethodSyntax,remaining:Set<string>){
  const names:Row=[];
  do{
    c.need("ConstraintKind","::");
    const k=typeName(c.take());
    need(remaining.delete(k),"unknown or repeated constraint "+k);
    names.push("case ConstraintKind."+k+":");
  }while(c.accept("|"));
  c.need("=>");
  return names.join(" ");
}

export function outlives(ctx:RecordIndex,owner:RecordScope){
  const region=internedRegions(owner);
  signature(region,"pub fn as_var(self)->RegionVid");
  const check=definition(owner,"ty::VisibleForLeakCheck","enum","rustc_type_ir::solve");
  const iter=owner.find(["iter","once"]);
  need(iter&&["std::iter::once","core::iter::sources::once::once"].includes(iter.external??"")&&
    owner.prelude("Some")&&owner.prelude("None"),"constraint iterator");
  const kind=decl(binding(owner,"ConstraintKind","enum")),data=decl(binding(owner,"Constraint","struct"));
  for(const d of [kind,data])need(d.vis==="pub"&&d.attrs.some(r=>shape(r,"derive(Clone,Copy,PartialEq,Eq,Debug,Hash)")),"copyable constraints");
  const kinds=variants(kind.row.slice(kind.row.indexOf("{")+1,-1));
  need([...kinds.values()].every(v=>!v.tuple&&!v.fields),"unit constraint kind");
  requireShape(data.row.slice(data.start),`struct Constraint<'tcx>{
    pub kind:ConstraintKind,pub sub:Region<'tcx>,pub sup:Region<'tcx>,pub visible_for_leak_check:ty::VisibleForLeakCheck,
  }`,{});
  const defs=owner.source().implementations.filter(x=>shape(x.row.slice(0,x.row.indexOf("{")),"impl Constraint<'_>"));
  need(defs.length===1,"constraint implementation");
  const d=defs[0].row,open=d.indexOf("{");
  const methods=[...members(d,open)].filter(m=>m.row[m.start+1]==="iter_outlives");
  need(methods.length===1,"constraint edge method");
  const row=methods[0].row,body=new MethodSyntax(row);
  body.need("pub","fn","iter_outlives","(","self",")","->","impl","Iterator","<","Item","=","Self",">","{",
    "let","Constraint","{","kind",",","sub",",","sup",",","visible_for_leak_check","}","=","self",";","match","kind");
  const c=new MethodSyntax(body.group("{")),lines:Row=[],remaining=new Set(kinds.keys());
  body.need("}");body.done();
  function edge(){
    c.need("Constraint");
    const fields=c.group("{"),v:Capture={};
    const direct=shape(fields,"kind:ConstraintKind::@kind,sub,sup,visible_for_leak_check,",v);
    if(!direct)requireShape(fields,"kind:ConstraintKind::@kind,sub:sup,sup:sub,visible_for_leak_check,",v);
    need(kinds.has(v.kind),"expanded edge");
    return "new Constraint(ConstraintKind."+v.kind+", "+(direct?"sub, sup":"sup, sub")+", visible_for_leak_check)";
  }
  while(c.peek()!==undefined){
    const labels=arms(c,remaining);
    c.need("iter","::","once","(");
    if(c.accept("self")){
      c.need(")",".","chain","(","None",")",",");
      lines.push("            "+labels+" return [this];");
    }else{
      const left=edge();
      c.need(")",".","chain","(","Some","(");
      const right=edge();
      c.need(")",")",",");
      lines.push("            "+labels+" return [","                "+left+",","                "+right+",","            ];");
    }
  }
  need(!remaining.size,"incomplete constraint expansion");
  const rust=["use std::iter;use rustc_middle::ty::{self,Region};",...kind.row,...data.row,...d.slice(0,open+1),...row,"}"].join(" ");
  const ts=`import * as ty from "./${basename(owner.file,".rs")}.outlives.inputs";

${variantTags(owner,"ConstraintKind")}
export class Constraint<$tcx> {
    constructor(
        readonly kind: ConstraintKind,
        readonly sub: ty.Region<$tcx>,
        readonly sup: ty.Region<$tcx>,
        readonly visible_for_leak_check: ty.VisibleForLeakCheck,
    ) {}
    iter_outlives(): Constraint<$tcx>[] {
        let { kind, sub, sup, visible_for_leak_check } = this;
        switch (kind) {
${lines.join("\n")}
            default: throw Error("invalid constraint");
        }
    }
}
`;
  const report=checkSimilarity(owner.id+"::iter_outlives",rust,ts);
  const inputs=ctx.provide(owner,"outlives.inputs",`${variantTags(check,"VisibleForLeakCheck")}
export interface Region<T> { as_var(): number }
`);
  return {rust,ts,report,kinds:[...kinds.keys()],inputs,spec:ctx.provide(owner,"outlives",ts)};
}

function visit(c:MethodSyntax,a:Capture,kinds:Row,prefix:string,note:()=>string){
  const h:Capture={...a};
  const at=c.rest().indexOf("{");
  need(at>0,"constraint loop");
  const row=c.rest().slice(0,at);
  const reversed=row.includes("rev");
  requireShape(row,`for @pair @@ (@c,_) in @data.constraints.iter()${reversed?".rev()":""}
    .flat_map(|(@c,@origin)|@c.iter_outlives().map(move|@c|(@c,@origin)))`,h);
  c.need(...row,"{","match",h.c,".","kind");
  const branch=new MethodSyntax(c.group("{"));c.need("}");
  const remaining=new Set(kinds),lines:Row=[];
  distinct([a.data,h.pair,h.c,h.origin,a.out,a.input,"ConstraintKind","unreachable"]);
  while(branch.peek()!==undefined){
    const labels=arms(branch,remaining),code=branch.group("{");
    if(!code.length)lines.push("                "+labels+" break;");
    else if(shape(code,"unreachable!();"))lines.push("                "+labels+" unreachable();");
    else{
      const k={...h};
      requireShape(code,"@edges[@c.@field.as_var()].push(@pair);",k);
      need([a.out,a.input].includes(k.edges)&&["sub","sup"].includes(k.field),"adjacency field");
      lines.push("                "+labels,"                    "+k.edges+".at("+h.c+"."+k.field+".as_var()).push("+h.pair+");","                    break;");
    }
  }
  need(!remaining.size,"incomplete constraint cases");
  return prefix+substitute(`        for (let @pair of iter(@data.constraints)${reversed?".rev()":""}
            .flat_map(([@c, @origin]) => @c.iter_outlives().map(@c => [@c, @origin] as const))) {
            let [@c] = @pair;
%NOTE%            switch (@c.kind) {
${lines.join("\n")}
            }
        }`,h).replace("%NOTE%",note);
}

export function constraintEdges(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["RegionConstraintData","ConstraintKind","iter_outlives","adjacent_edges"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","type","struct","impl"]);
  need(plan?.items.length===4,"constraint index");
  const ctx=get(),s=ctx.scope,{items,notes}=plan;
  const required=new Set(["IndexVec","RegionVid","SubregionOrigin","Constraint","ConstraintKind","RegionConstraintData"]);
  const names=plan.groups.flat().map(u=>{
    const local=s.find([u.local]);
    need(local&&sameBinding(s.find(u.path),local)&&required.delete(u.local)&&!u.glob,"constraint input "+u.local);
    return u.local;
  });
  need(!required.size,"constraint inputs");
  const vec=definition(s,"IndexVec","struct","rustc_index::vec");
  signature(vec,"pub fn from_fn_n(func:impl FnMut(I)->T,n:usize)->Self{let _=I::new(n);IndexVec::from_raw((0..n).map(I::new).map(func).collect())}");
  definition(s,"SubregionOrigin","enum","rustc_infer::infer");
  const owner=definition(s,"Constraint","struct","rustc_infer::infer::region_constraints");
  for(const n of ["ConstraintKind","RegionConstraintData"])definition(s,n,n==="ConstraintKind"?"enum":"struct",owner.id);
  signature(owner,"pub constraints:Vec<(Constraint<'tcx>,SubregionOrigin<'tcx>)>,");
  const index=s.orderedIndex?.(["RegionVid"]);
  need(index&&s.find(["RegionVid"])?.owner.id==="rustc_type_ir::region_kind","index key");
  const [dir,pair,table,methods]=items,a:Capture={};
  requireShape(dir.d.row,"#[derive(Clone,Copy,Debug)] pub(super) enum @dir{@one,@two,}",a);
  requireShape(pair.d.row,"type @pairType<'@lt,'@tcx>=(Constraint<'@tcx>,&'@lt SubregionOrigin<'@tcx>);",a);
  requireShape(table.d.row,`pub(super) struct @table<'@lt,'@tcx>{
    @out:IndexVec<RegionVid,Vec<@pairType<'@lt,'@tcx>>>,
    @input:IndexVec<RegionVid,Vec<@pairType<'@lt,'@tcx>>>,
  }`,a);
  const r=methods.d.row,begin=r.indexOf("for"),c=new MethodSyntax(r.slice(begin));
  requireShape(r.slice(0,begin),`impl<'@lt,'@tcx>@table<'@lt,'@tcx>{
    pub(super) fn @build(@n:usize,@data:&'@lt RegionConstraintData<'@tcx>)->Self{
      let mut @out=IndexVec::from_fn_n(|_|vec![],@n);
      let mut @input=IndexVec::from_fn_n(|_|vec![],@n);
  `,a);
  const projected=outlives(ctx,owner);
  const intro=notes(dir.at+1),beforePair=notes(pair.at+1),beforeTable=notes(table.at+1);
  function loop(){
    const start=r.length-c.rest().length;
    const lines=(at:number,n:number)=>notes(methods.at+at+1).map(t=>" ".repeat(n)+t+"\n").join("");
    return visit(c,a,projected.kinds,lines(start,8),()=>lines(r.indexOf("match",start),12));
  }
  const forward=loop(),reverse=loop();
  requireShape(c.rest(),`@table{@out,@input}
    }
    pub(super) fn adjacent_edges(&self,@id:RegionVid,@direction:@dir,)->&[@pairType<'@lt,'@tcx>]{
      let @edges=match @direction{@dir::@one=>&self.@out,@dir::@two=>&self.@input,};
      &@edges[@id]
    }
  }`,a);
  names.push("Vec","unreachable","iter");
  distinct([...names,a.table,a.pairType,a.dir,a.input,a.out,a.n,a.data,a.edges,a.id,a.direction,"Pair","constructor"]);
  distinct([a.one,a.two]);distinct([a.lt,a.tcx]);
  ctx.provide(s,"inputs",`import { newtype_index, Rows } from "@rc2ts/collections";
export { slice_iter as iter } from "@rc2ts/collections";
import type { Constraint } from "${projected.spec}";
export { Constraint, ConstraintKind } from "${projected.spec}";
export { unreachable } from "@rc2ts/compat";
export type RegionVid = number;
export const RegionVid = newtype_index<RegionVid>(${index.max});
export type Vec<T> = T[];
export type IndexVec<I extends number, T extends unknown[]> = Rows<I,T[number]>;
export const IndexVec = {
    from_fn_n<T>(f:(i:RegionVid)=>T[],n:number) { return Rows.from_fn_n(f,RegionVid.new(n)); }
};
export type SubregionOrigin<T> = {};
export interface RegionConstraintData<T> {
    constraints: readonly (readonly [Constraint<T>,SubregionOrigin<T>])[];
}
`);
  const code=substitute(`export class @table<$@lt, $@tcx> {
    constructor(
        private @out: IndexVec<RegionVid, Vec<@pairType<$@lt, $@tcx>>>,
        private @input: IndexVec<RegionVid, Vec<@pairType<$@lt, $@tcx>>>,
    ) {}
    static @build<$@lt, $@tcx>(@n: number, @data: RegionConstraintData<$@tcx>) {
        type Pair = @pairType<$@lt, $@tcx>;
        let @out = IndexVec.from_fn_n(_ => [] as Pair[], @n);
        let @input = IndexVec.from_fn_n(_ => [] as Pair[], @n);
%FIRST%
%SECOND%
        return new @table(@out, @input)
    }

%NOTES%    adjacent_edges(@id: RegionVid, @direction: @dir): readonly @pairType<$@lt, $@tcx>[] {
        let @edges = @direction === @dir.@one ? this.@out : @direction === @dir.@two ? this.@input : unreachable();
        return @edges.at(@id)
    }
}`,a);
  const final=notes(Infinity).map(t=>"    "+t+"\n").join("");
  return ["import { "+names.join(", ")+" } from "+JSON.stringify(ctx.relative(s,"inputs"))+";","",...intro,
    substitute("export enum @dir { @one, @two }",a),"",...beforePair,
    substitute("type @pairType<$@lt, $@tcx> = readonly [Constraint<$@tcx>, SubregionOrigin<$@tcx>];",a),"",...beforeTable,
    code.replace(/%(FIRST|SECOND|NOTES)%/g,(_,k)=>k==="FIRST"?forward:k==="SECOND"?reverse:final),""].join("\n");
}
