// Resolve a generic instance against a borrowed query context. The check
// visits each substitution before invoking the raw compiler query.
import {basename} from "node:path";
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {parts} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {decl,members} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {typeVisitor} from "./type-visitation";
import {substitute} from "./visitor-walker";
import {checkSimilarity} from "./similarity";

function constraints(def:RecordScope,c:MethodSyntax){
  const {row}=decl(binding(def,"DefKind","enum"));
  const variants=parts(row.slice(row.indexOf("{")+1,-1),true);
  const checks:string[]=[];
  do{
    c.need("DefKind","::");
    const name=c.take(),variant=variants.find(v=>v[0]===name);
    need(variant,"declared def kind");
    let check="tag === DefKind."+name;
    if(c.accept("(")){
      requireShape(variant,"@name(CtorOf,CtorKind)",{name:"Ctor"});
      c.need("_",",","CtorKind","::");
      const kind=c.take();
      need(def.variant(["CtorKind",kind])?.owner===def,"constructor kind");
      c.need(")");
      check+=" && kind.ctor === CtorKind."+kind;
    }else if(c.accept("{")){
      c.need("..","}");
      need(variant[1]==="{","struct variant");
    }else need(variant.length===1,"unit def kind");
    checks.push(check);
  }while(c.accept("|"));
  c.need(",");
  const msg=stringToken(c.take());
  c.done();
  need(msg&&!/[{}]/.test(msg),"static assertion message");
  return checks.join("\n          || ")+",\n        "+JSON.stringify(msg);
}

export function instanceResolution(ctx:RecordIndex,owner:RecordScope){
  const tcx=definition(owner,"TyCtxt","struct","rustc_middle::ty::context");
  const def=definition(owner,"DefKind","enum","rustc_hir::def");
  definition(owner,"CtorKind","enum",def.id);
  definition(owner,"Ty","struct","rustc_middle::ty");
  definition(owner,"DefId","struct","rustc_span::def_id");
  definition(owner,"GenericArgs","struct","rustc_middle::ty::generic_args");
  definition(owner,"ty::Const","type","rustc_middle::ty::consts");
  definition(owner,"ty::TypingEnv","struct","rustc_middle::ty");
  definition(owner,"ErrorGuaranteed","struct","rustc_span");
  const visit=definition(owner,"TypeVisitor","trait","rustc_type_ir::visit");
  for(const name of ["TypeSuperVisitable","TypeVisitable"])definition(owner,name,"trait",visit.id);
  const map=owner.find(["FxHashMap"]),assertion=owner.find(["assert_matches"]);
  need((assertion?.external==="std::assert_matches"||assertion?.external==="core::macros::assert_matches")&&
    (map?.external==="rustc_hash::FxHashMap"||map?.owner.id==="rustc_hash"&&map.name==="FxHashMap"&&map.kind==="type"),
    "compiler map and assertion");
  const ty=tcx.parent?.();
  signature(ty,"pub fn as_query_input<T>(self,value:T)->PseudoCanonicalInput<'tcx,T>");
  signature(ty?.child("erase_regions"),"pub fn erase_and_anonymize_regions<T>(self,value:T)->T");
  const queries=tcx.find(["crate","queries"])?.owner.child("queries");
  signature(queries,"query def_kind(def_id:DefId)->DefKind");
  signature(queries,"query resolve_instance_raw(key:ty::PseudoCanonicalInput<'tcx,(DefId,GenericArgs<'tcx>)>)->Result<Option<ty::Instance<'tcx>>,ErrorGuaranteed>");
  signature(tcx,"pub fn type_length_limit(self)->Limit");
  signature(tcx.find(["Limit"])?.owner,"pub fn value_within_limit(&self,value:usize)->bool{value<=self.0}");
  const {row}=decl(binding(owner,"type_length","fn")),a:Capture={};

  const threshold=row[row.indexOf(">",row.indexOf("if",row.indexOf("if")+1))+1];
  need(/^(?:0|[1-9]\d*)$/.test(threshold)&&BigInt(threshold)<1n<<64n,"cache threshold");
  requireShape(row,`fn type_length<'tcx>(@item:impl TypeVisitable<TyCtxt<'tcx>>)->usize{
    struct @visitorTy<'tcx>{type_length:usize,cache:FxHashMap<Ty<'tcx>,usize>,}
    impl<'tcx> TypeVisitor<TyCtxt<'tcx>> for @visitorTy<'tcx>{
      fn visit_ty(&mut self,@t:Ty<'tcx>){
        if let Some(&@value)=self.cache.get(&@t){ self.type_length+=@value;return;}
        let @prev=self.type_length;
        self.type_length+=1;
        @t.super_visit_with(self);
        if self.type_length>${threshold}{self.cache.insert(@t,self.type_length-@prev);}
      }
      fn visit_const(&mut self,@ct:ty::Const<'tcx>){
        self.type_length+=1;@ct.super_visit_with(self);
      }
    }
    let mut @visitor=@visitorTy{type_length:0,cache:Default::default()};
    @item.visit_with(&mut @visitor);
    @visitor.type_length
  }`,a);
  const methods=owner.source().implementations.flatMap(d=>{
    const open=d.row.indexOf("{");
    if(!shape(d.row.slice(0,open),"impl<'tcx> Instance<'tcx>"))return [];
    return [...members(d.row,open)].filter(m=>m.row[m.start]==="fn"&&m.row[m.start+1]==="try_resolve");
  });
  need(methods.length===1,"instance method");
  const method=methods[0];
  const source=()=>"impl<'tcx> Instance<'tcx> { "+method.row.join(" ")+" }";
  const q=method.row.indexOf("{");
  requireShape(method.row.slice(0,q),`#[instrument(level="debug",skip(tcx),ret)] pub fn try_resolve(@tcx:TyCtxt<'tcx>,@env:ty::TypingEnv<'tcx>,
    @id:DefId,@args:GenericArgs<'tcx>,)->Result<Option<Instance<'tcx>>,ErrorGuaranteed>`,a);
  const body=new MethodSyntax(method.row.slice(q+1));
  body.need("assert_matches","!");
  const check=new MethodSyntax(body.group("("));
  check.need(a.tcx,".","def_kind","(",a.id,")",",");
  const tests=constraints(def,check);
  requireShape(body.rest(),`;if @tcx.sess.opts.unstable_opts.enforce_type_length_limit
    && !@tcx.type_length_limit().value_within_limit(type_length(@args)){return Ok(None);}
    @tcx.resolve_instance_raw(@tcx.erase_and_anonymize_regions(@env.as_query_input((@id,@args))),)
  }`,a);
  distinct([...Object.values(a),"kind","tag","TypeVisitor","FxHashMap","DefKind","CtorKind","Ok","None","assert_matches","type_length"]);
  const rust=["use std::assert_matches;use rustc_data_structures::fx::FxHashMap;use rustc_errors::ErrorGuaranteed;",
    "use rustc_hir::def::{CtorKind,DefKind};use rustc_hir::def_id::DefId;",
    "use crate::ty::{self,GenericArgs,Ty,TyCtxt,TypeSuperVisitable,TypeVisitable,TypeVisitor};",...row,source()].join(" ");
  const ts=`import { assert_matches, FxHashMap, ErrorGuaranteed, CtorKind, DefKind, DefId,
    GenericArgs, Ty, TyCtxt, TypeVisitable, TypeVisitor, Const, TypingEnv, Result, Option, Instance, Ok, None
} from "./${basename(owner.file,".rs")}.resolve.inputs";

`+substitute(`export function type_length<$tcx>(@item: TypeVisitable<TyCtxt<$tcx>>): bigint {
    class @visitorTy extends TypeVisitor<TyCtxt<$tcx>> {
        type_length = 0n;
        cache = new FxHashMap<Ty<$tcx>, bigint>();
        visit_ty(@t: Ty<$tcx>) {
            let @value = this.cache.get(@t);
            if (@value != null) {
                this.type_length += @value;
                return;
            }
            let @prev = this.type_length;
            this.type_length += 1n;
            @t.super_visit_with(this);
            if (this.type_length > ${threshold}n) {
                this.cache.set(@t, this.type_length - @prev);
            }
        }
        visit_const(@ct: Const<$tcx>) {
            this.type_length += 1n;
            @ct.super_visit_with(this);
        }
    }
    let @visitor = new @visitorTy();
    @item.visit_with(@visitor);
    return @visitor.type_length
}
export function try_resolve<$tcx>(
    @tcx: TyCtxt<$tcx>,
    @env: TypingEnv<$tcx>,
    @id: DefId,
    @args: GenericArgs<$tcx>,
): Result<Option<Instance<$tcx>>, ErrorGuaranteed> {
    let kind = @tcx.def_kind(@id);
    const tag = kind.tag;
    assert_matches(
        %TESTS%
    );
    if (@tcx.sess.opts.unstable_opts.enforce_type_length_limit
        && !@tcx.type_length_limit().value_within_limit(type_length(@args))) {
        return Ok(None)
    }
    return @tcx.resolve_instance_raw(
        @tcx.erase_and_anonymize_regions(@env.as_query_input([@id, @args])),
    )
}
`,a).replace("%TESTS%",()=>tests);
  const report=checkSimilarity(owner.id+"::try_resolve",rust,ts),visitor=typeVisitor(ctx,visit);
  const inputs=ctx.provide(owner,"resolve.inputs",`import type { TypeVisitable, TypeSuperVisitable } from "${visitor.spec}";
export { TypeVisitor, type TypeVisitable } from "${visitor.spec}";
import type { Option, Result } from "@rc2ts/compat";
export { Ok, None, assert as assert_matches, type Option, type Result } from "@rc2ts/compat";
export const FxHashMap = Map;
${variantTags(def,"DefKind")}
${variantTags(def,"CtorKind")}
export type DefId = {};
export type ErrorGuaranteed = {};
export type Ty<T> = TypeSuperVisitable<TyCtxt<T>>;
export type Const<T> = TypeSuperVisitable<TyCtxt<T>>;
export type GenericArgs<T> = TypeVisitable<TyCtxt<T>>;
export interface Instance<T> { def_id(): DefId }
export interface TypingEnv<T> { as_query_input(pair: [DefId, GenericArgs<T>]): unknown }
export interface TyCtxt<T> {
    readonly Ty: Ty<T>;
    readonly Clauses: TypeSuperVisitable<TyCtxt<T>>;
    readonly ErrorGuaranteed: ErrorGuaranteed;
    sess:{opts:{unstable_opts:{enforce_type_length_limit:boolean}}};
    def_kind(id:DefId): {tag:DefKind.Ctor;ctor:CtorKind}|{tag:Exclude<DefKind,DefKind.Ctor>};
    type_length_limit(): {value_within_limit(n:bigint):boolean};
    erase_and_anonymize_regions(input:unknown):unknown;
    resolve_instance_raw(input:unknown):Result<Option<Instance<T>>, ErrorGuaranteed>;
}`);
  return {rust,ts,report,visitor,inputs,spec:ctx.provide(owner,"resolve",ts)};
}
