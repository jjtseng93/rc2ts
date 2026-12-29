// Unit-returning TypeVisitor projections. Only the selected trait impl
// supplies the result operations. Propagating visitors need a different
// residual and must not reuse this specialization.
import {basename} from "node:path";
import {distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {decl,members} from "./receiver-types";
import {memberName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);

export function unitVisitor(owner:RecordScope){
  const result=binding(owner,"VisitorResult","trait"),{row}=decl(result);
  need(/^(core|std)::ops::(?:control_flow::)?ControlFlow$/.test(owner.find(["ControlFlow"])?.external??""),"control flow");
  requireShape(row,`pub trait VisitorResult {
    type Residual;
    fn output()->Self;
    fn from_residual(residual:Self::Residual)->Self;
    fn from_branch(b:ControlFlow<Self::Residual>)->Self;
    fn branch(self)->ControlFlow<Self::Residual>;
  }`,{});
  const defs=owner.source().implementations.filter(d=>shape(d.row.slice(0,d.row.indexOf("{")),"impl VisitorResult for ()"));
  need(defs.length===1,"unit visitor result");
  const impl=defs[0].row;
  requireShape(impl,`impl VisitorResult for () {
    type Residual=!;
    fn output()->Self{}
    fn from_residual(_:Self::Residual)->Self{}
    fn from_branch(_:ControlFlow<Self::Residual>)->Self{}
    fn branch(self)->ControlFlow<Self::Residual>{ControlFlow::Continue(())}
  }`,{});
  const rust=["use core::ops::ControlFlow;",...row,...impl].join(" ");
  const ts=`import { ControlFlow } from "@rc2ts/collections";

export interface VisitorResult<Self, SelfResidual extends {}|null> {
    output(): Self;
    from_residual(residual: SelfResidual): Self;
    from_branch(b: ControlFlow<SelfResidual>): Self;
    branch(self: Self): ControlFlow<SelfResidual>;
}

type Self = void;
type SelfResidual = never;
export const Unit: VisitorResult<Self, SelfResidual> = {
    output(): Self {},
    from_residual(_: SelfResidual): Self {},
    from_branch(_: ControlFlow<SelfResidual>): Self {},
    branch(self: Self): ControlFlow<SelfResidual> {
        return ControlFlow.Continue()
    }
};
`;
  return {rust,ts,report:checkSimilarity(owner.id+"::VisitorResult<()>",rust,ts)};
}

export function visitorContract(owner:RecordScope){
  const names=["TypeVisitable","TypeSuperVisitable","TypeVisitor"];
  const rows=names.map(n=>decl(binding(owner,n,"trait")).row);
  const result=binding(owner,"VisitorResult","trait").owner,region=owner.variant(["ty","ReError"]);
  need(region?.name==="RegionKind"&&region.owner.id==="rustc_type_ir::region_kind"&&
    owner.find(["Interner"])?.kind==="trait"&&owner.find(["PredicateProxy"])?.kind==="trait"&&
    result.id==="rustc_ast_ir::visit","type traversal bindings");
  signature(region.owner,"ReError(I::ErrorGuaranteed),");
  const e=decl(binding(region.owner,"RegionKind","enum"));
  const tag=parts(e.row.slice(e.row.indexOf("{")+1,-1),true).findIndex(r=>r[0]===region.variant);
  need(tag>=0,"region tag");
  const a:Capture={};
  requireShape(rows[0],`#[rustc_diagnostic_item="TypeVisitable"] pub trait TypeVisitable<I:Interner>:fmt::Debug{
    fn visit_with<V:TypeVisitor<I>>(&self,visitor:&mut V)->V::Result;
  }`,a);
  requireShape(rows[1],`pub trait TypeSuperVisitable<I:Interner>: TypeVisitable<I>{
    fn super_visit_with<V:TypeVisitor<I>>(&self,visitor:&mut V)->V::Result;
  }`,a);
  requireShape(rows[2],`pub trait TypeVisitor<I:Interner>:Sized{
    type Result:VisitorResult=();
    fn visit_binder<T:TypeVisitable<I>>(&mut self,@t:&ty::Binder<I,T>)->Self::Result{@t.super_visit_with(self)}
    fn visit_ty(&mut self,@t:I::Ty)->Self::Result{@t.super_visit_with(self)}
    fn visit_region(&mut self,@r:Region<I>)->Self::Result{
      if let ty::ReError(@guar)=@r.kind(){self.visit_error(@guar)}else{Self::Result::output()}
    }
    fn visit_const(&mut self,@c:Const<I>)->Self::Result{@c.super_visit_with(self)}
    fn visit_predicate<P:PredicateProxy<I>>(&mut self,@p:P)->Self::Result{@p.super_visit_with(self)}
    fn visit_clauses(&mut self,@c:I::Clauses)->Self::Result{@c.super_visit_with(self)}
    fn visit_error(&mut self,@err:I::ErrorGuaranteed)->Self::Result{Self::Result::output()}
  }`,a);
  distinct([...Object.values(a),"kind","Self","ty"]);
  const rust=["use crate::{self as ty, Const, Interner, PredicateProxy, Region};",...rows.flat()].join(" ");
  return {a,e,result,rust,tag};
}

export function typeVisitor(ctx:RecordIndex,owner:RecordScope){
  const {a,e,result,rust,tag}=visitorContract(owner);
  const ts="import { ty, Const, Interner, PredicateProxy, Region, Self } from "+quote("./"+basename(owner.file,".rs")+".inputs")+";\n"+
    substitute(`
export interface TypeVisitable<I extends Interner> {
    visit_with<V extends TypeVisitor<I>>(visitor: V): V["Result"];
}
export interface TypeSuperVisitable<I extends Interner> extends TypeVisitable<I> {
    super_visit_with<V extends TypeVisitor<I>>(visitor: V): V["Result"];
}
export class TypeVisitor<I extends Interner> {
    declare Result: void;
    visit_binder<T extends TypeVisitable<I>>(@t: ty.Binder<I,T>): Self.Result {
        @t.super_visit_with(this)
    }
    visit_ty(@t: I["Ty"]): Self.Result {
        @t.super_visit_with(this)
    }
    visit_region(@r: Region<I>): Self.Result {
        let kind = @r.kind();
        if (kind.tag === ty.ReError) {
            this.visit_error(kind.guar)
        } else {
            Self.Result.output()
        }
    }
    visit_const(@c: Const<I>): Self.Result {
        @c.super_visit_with(this)
    }
    visit_predicate<P extends PredicateProxy<I>>(@p: P): Self.Result {
        @p.super_visit_with(this)
    }
    visit_clauses(@c: I["Clauses"]): Self.Result {
        @c.super_visit_with(this)
    }
    visit_error(@err: I["ErrorGuaranteed"]): Self.Result {
        Self.Result.output()
    }
}
`,a);
  const report=checkSimilarity(owner.id+"::TypeVisitor",rust,ts),unit=unitVisitor(result);
  const spec=ctx.provide(result,"unit",unit.ts);
  ctx.provide(owner,"inputs",`import { Unit } from ${quote(spec)};
import type { TypeSuperVisitable } from ${quote("./"+basename(owner.file,".rs")+".visitor")};
export namespace Self {
    export type Result = void;
    export const Result = Unit;
}
export namespace ty {
    export const ReError = ${tag};
    export type Binder<I extends Interner,T> = TypeSuperVisitable<I>;
}
export interface Interner {
    readonly Ty: TypeSuperVisitable<this>;
    readonly Clauses: TypeSuperVisitable<this>;
    readonly ErrorGuaranteed: unknown;
}
export type Const<I extends Interner> = TypeSuperVisitable<I>;
export type PredicateProxy<I extends Interner> = TypeSuperVisitable<I>;
export interface Region<I extends Interner> {
    kind(): {tag:typeof ty.ReError;guar:I["ErrorGuaranteed"]}|{tag:${parts(e.row.slice(e.row.indexOf("{")+1,-1),true).flatMap((_,i)=>i===tag?[]:[i]).join("|")};node:unknown};
}`);
  return {rust,ts,report,spec:ctx.provide(owner,"visitor",ts),unit};
}

// A family of same-shaped constructors for a value plus an erased
// interner marker. Discover the whole family from its actual impl.
export function markedValues(owner:RecordScope,entry:string){
  const b=binding(owner,"Unnormalized","struct"),row=decl(b).row;
  need(/^(core|std)::marker::PhantomData$/.test(owner.find(["PhantomData"])?.external??"")&&
    owner.find(["Interner"])?.kind==="trait","marker type");
  requireShape(row,`#[derive_where(Clone, Copy, PartialOrd, PartialEq, Eq, Hash, Debug; T)]
  #[derive(StableHash_NoContext)]
  #[derive(TypeVisitable_Generic, GenericTypeVisitable)]
  pub struct Unnormalized<I:Interner,T>{
    value:T, #[type_visitable(ignore)] #[derive_where(skip(Debug))] _tcx: PhantomData<fn()->I>,
  }`,{});
  const impls=owner.source().implementations.filter(d=>shape(d.row.slice(0,d.row.indexOf("{")),"impl<I:Interner,T>Unnormalized<I,T>"));
  need(impls.length===1,"marker constructor impl");
  const impl=impls[0].row,open=impl.indexOf("{"),source:string[]=[],lines:string[]=[],names:string[]=[];
  for(const m of members(impl,open)){
    if(shape(m.row,"pub fn skip_normalization(self)->T{self.value}")){
      names.push("skip_normalization");source.push(...m.row);
      lines.push("    skip_normalization(): T { return this.value }");
      continue;
    }
    const p=shape(m.row,"pub fn @name(value:T)->Unnormalized<I,T>{Unnormalized{value,_tcx:PhantomData}}");
    if(!p)continue;
    names.push(p.name);source.push(...m.row);
    lines.push("    static "+memberName(p.name)+"<I, T>(value: T): Unnormalized<I, T> {",
      "        return new Unnormalized<I,T>({ value, _tcx: PhantomData })","    }");
  }
  need(names.includes(entry)&&names.includes("skip_normalization")&&new Set(names).size===names.length,"marker constructor");
  const rust=["use std::marker::PhantomData;",...row,...impl.slice(0,open+1),...source,"}"].join(" ");
  const ts=`import { PhantomData, Row } from "@rc2ts/host";

export interface Unnormalized<I, T> {
    value: T;
    _tcx: PhantomData<() => I>;
}
export class Unnormalized<I, T> extends Row {
${lines.join("\n")}
}
`;
  return {rust,ts,report:checkSimilarity(owner.id+"::"+entry,rust,ts)};
}
