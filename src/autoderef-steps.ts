// Pair a mapped list of adjustments with its shifted targets. The iterator
// implementing next() is independent of this projection: callers provide
// an existing snapshot, or construct the empty state through new().
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

function validateInputs(s:RecordScope){
  const iter=s.find(["iter"]),it=s.find(["Itertools"]);
  need(iter?.external==="core::iter"&&it&&(it.external==="itertools::Itertools"||
    it.kind==="trait"&&it.name==="Itertools"&&it.owner.id==="itertools"&&it.owner.registry?.startsWith("itertools-")),"iterator imports");
  if(!it.external)need(it.owner.packageTokens?.().join(" ").includes(rustTokens(
    "fn zip_eq<J>(self,other:J)->ZipEq<Self,J::IntoIter>where J:IntoIterator,Self:Sized,{zip_eq(self,other)}").join(" ")),"zip_eq implementation");
  const owner=definition(s,"Autoderef","struct","rustc_hir_analysis::autoderef");
  definition(s,"AutoderefKind","enum",owner.id);
  const f=definition(s,"FnCtxt","struct","rustc_hir_typeck::fn_ctxt");
  const root=definition(f,"TypeckRootCtxt","struct","rustc_hir_typeck::typeck_root_ctxt");
  const infer=definition(root,"InferCtxt","struct","rustc_infer::infer");
  definition(owner,"InferCtxt","struct",infer.id);
  signature(f,"pub(super) body_def_id:LocalDefId,");
  signature(f,"pub(super) param_env:ty::ParamEnv<'tcx>,");
  signature(f,`impl<'a,'tcx>Deref for FnCtxt<'a,'tcx>{
    type Target=TypeckRootCtxt<'tcx>;fn deref(&self)->&Self::Target{self.root_ctxt}}`);
  signature(root,`impl<'tcx>Deref for TypeckRootCtxt<'tcx>{
    type Target=InferCtxt<'tcx>;fn deref(&self)->&Self::Target{&self.infcx}}`);
  signature(infer,"pub fn deeply_resolve_ignoring_regions<T>(&self,value:T)->T");
  signature(root,`pub(super)fn register_infer_ok_obligations<T>(&self,infer_ok:InferOk<'tcx,T>)->T{
    self.register_predicates(infer_ok.obligations);infer_ok.value}`);
  signature(f.parent?.()?.child("place_op"),`pub(super)fn try_overloaded_place_op(&self,span:Span,
    base_ty:Ty<'tcx>,opt_rhs_ty:Option<Ty<'tcx>>,op:PlaceOp,)->Option<InferOk<'tcx,MethodCallee<'tcx>>>{`);
  signature(definition(s,"MethodCallee","struct","rustc_hir_typeck::method"),"pub sig:ty::FnSig<'tcx>,");
  signature(definition(s,"PlaceOp","enum","rustc_hir_typeck"),"pub enum PlaceOp{Deref,Index,}");
  signature(definition(s,"InferOk","struct",infer.id),"pub struct InferOk<'tcx,T>{pub value:T,pub obligations:PredicateObligations<'tcx>,}");
  const p=definition(s,"PredicateObligations","type","rustc_infer::traits");
  definition(owner,"PredicateObligations","type",p.id);
  signature(p,"pub type PredicateObligations<'tcx>=ThinVec<PredicateObligation<'tcx>>;");
  const thin=p.find(["ThinVec"]);
  need(thin?.external==="thin_vec::ThinVec"||thin?.name==="ThinVec"&&thin.kind==="struct"&&thin.owner.registry?.startsWith("thin-vec-"),"obligation list");
  const adj=definition(s,"Adjust","enum","rustc_middle::ty::adjustment");
  definition(s,"Adjustment","struct",adj.id);
  definition(s,"DerefAdjustKind","enum",adj.id);
  definition(s,"OverloadedDeref","struct",adj.id);
  signature(adj,"pub struct Adjustment<'tcx>{pub kind:Adjust,pub target:Ty<'tcx>,}");
  signature(adj,"pub enum Adjust{NeverToAny,Deref(DerefAdjustKind),Borrow(AutoBorrow),Pointer(PointerCoercion),GenericReborrow(hir::Mutability),}");
  signature(adj,"pub enum DerefAdjustKind{Builtin,Overloaded(OverloadedDeref),Pin,}");
  signature(adj,"pub struct OverloadedDeref{pub mutbl:hir::Mutability,pub span:Span,}");
  signature(definition(adj,"hir::Mutability","enum","rustc_ast_ir"),"pub enum Mutability{Not,Mut,}");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const sty=definition(s,"ty::TyKind","type",ty.id+"::sty");
  const ir=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>{**self.0.0}");
  signature(ir,"pub fn output(self)->I::Ty{self.inputs_and_output.output()}");
  signature(ir,"Ref(Region<I>,I::Ty,Mutability),");
  const ref=s.variant(["ty","Ref"]);
  need(ref?.owner===ir&&ref.name==="TyKind"&&ref.variant==="Ref","reference kind");
  for(const scope of [owner,s]){
    definition(scope,"Span","struct","rustc_span::span_encoding");
    definition(scope,"Ty","struct",ty.id);
    need(scope.prelude("Vec"),"standard vector");
  }
  signature(definition(owner,"LocalDefId","struct","rustc_span::def_id"),"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  const row=ir.source().items.get("TyKind")!.row;
  const tags=parts(row.slice(row.indexOf("{")+1,-1)).map(p=>typeName(p[0])).filter(t=>t!=="Ref");
  return {owner,tags};
}

export function derefState(ctx:RecordIndex){
  const {owner,tags}=validateInputs(ctx.scope);
  const {items,implementations}=owner.source();
  const kind=items.get("AutoderefKind"),snapshot=items.get("AutoderefSnapshot"),state=items.get("Autoderef");
  need(kind&&snapshot&&state,"autoderef records");
  requireShape(kind.row,"#[derive(Copy,Clone,Debug)]pub enum AutoderefKind{Builtin,Overloaded,}",{});
  requireShape(snapshot.row,`struct AutoderefSnapshot<'tcx>{
    at_start:bool,reached_recursion_limit:bool,steps:Vec<(Ty<'tcx>,AutoderefKind)>,
    cur_ty:Ty<'tcx>,obligations:PredicateObligations<'tcx>,}`,{});
  requireShape(state.row,`pub struct Autoderef<'a,'tcx>{infcx:&'a InferCtxt<'tcx>,span:Span,body_def_id:LocalDefId,
    param_env:ty::ParamEnv<'tcx>,state:AutoderefSnapshot<'tcx>,include_raw_pointers:bool,use_receiver_trait:bool,silence_errors:bool,}`,{});
  const list=implementations.filter(i=>shape(i.row.slice(0,i.row.indexOf("{")),"impl<'a,'tcx> Autoderef<'a,'tcx>"));
  need(list.length===1,"state methods");
  const impl=list[0].row,open=impl.indexOf("{");
  const methods=[...members(impl,open)].filter(m=>["new","final_ty","steps","span"].includes(m.row[m.start+1]));
  need(methods.length===4,"state accessors");
  requireShape(methods[0].row,`pub fn new(infcx:&'a InferCtxt<'tcx>,param_env:ty::ParamEnv<'tcx>,body_def_id:LocalDefId,span:Span,
    base_ty:Ty<'tcx>,)->Self{Autoderef{infcx,span,body_def_id,param_env,state:AutoderefSnapshot{steps:vec![],
    cur_ty:infcx.deeply_resolve_ignoring_regions(base_ty),obligations:PredicateObligations::new(),at_start:true,
    reached_recursion_limit:false,},include_raw_pointers:false,use_receiver_trait:false,silence_errors:false,}}`,{});
  requireShape(methods[1].row,"pub fn final_ty(&self)->Ty<'tcx>{self.state.cur_ty}",{});
  requireShape(methods[2].row,"pub fn steps(&self)->&[(Ty<'tcx>,AutoderefKind)]{&self.state.steps}",{});
  requireShape(methods[3].row,"pub fn span(&self)->Span{self.span}",{});
  const rust=["use rustc_infer::infer::InferCtxt;use rustc_infer::traits::PredicateObligations;use rustc_middle::ty::{self,Ty};",
    "use rustc_span::def_id::LocalDefId;use rustc_span::Span;",...kind.row,...snapshot.row,...state.row,
    ...impl.slice(0,open+1),...methods.flatMap(m=>m.row),"}"].join(" ");
  const inputs=ctx.provide(owner,"inputs",`import {ThinVec, PairRows} from "@rc2ts/collections";
export type {bool} from "@rc2ts/collections";
export type Span=bigint;
export type LocalDefId={readonly local_def_index:number};
export namespace ty{export type ParamEnv<I>=object}
export type PredicateObligation<I>=object;
export type PredicateObligations<I>=ThinVec<PredicateObligation<I>>;
export const PredicateObligations={new<I>(){return ThinVec.new<PredicateObligation<I>>()}};
export type Kind={tag:"Ref",mutbl:0|1}|{tag:${tags.map(t=>JSON.stringify(t)).join(" | ")}};
export interface Ty<I>{kind():Kind}
export interface InferCtxt<I>{deeply_resolve_ignoring_regions(t:Ty<I>):Ty<I>}
export {PairRows as Vec};
`);
  const ts=`import { InferCtxt,PredicateObligations,ty,Ty,LocalDefId,Span,bool,Vec } from "./${basename(owner.file,".rs")}.inputs";
export enum AutoderefKind{Builtin,Overloaded}
type AutoderefSnapshot<$tcx>={
    at_start:bool,
    reached_recursion_limit:bool,
    steps:Vec<[Ty<$tcx>,AutoderefKind]>,
    cur_ty:Ty<$tcx>,
    obligations:PredicateObligations<$tcx>,
}
export interface Autoderef<$a,$tcx>{
    infcx:InferCtxt<$tcx>,
    _span:Span,
    body_def_id:LocalDefId,
    param_env:ty.ParamEnv<$tcx>,
    state:AutoderefSnapshot<$tcx>,
    include_raw_pointers:bool,
    use_receiver_trait:bool,
    silence_errors:bool,
    final_ty():Ty<$tcx>;
    steps(): Pick<Vec<[Ty<$tcx>,AutoderefKind]>, "iter" | "is_empty">;
    span():Span;
}
export const Autoderef={
    new<$a,$tcx>(
        infcx:InferCtxt<$tcx>,
        param_env:ty.ParamEnv<$tcx>,
        body_def_id:LocalDefId,
        span:Span,
        base_ty:Ty<$tcx>,
    ):Autoderef<$a,$tcx>{
        return {
            infcx,
            _span:span,
            body_def_id,
            param_env,
            state:{
               steps:new Vec(),
               cur_ty:infcx.deeply_resolve_ignoring_regions(base_ty),
               obligations:PredicateObligations.new(),
               at_start:true,
               reached_recursion_limit:false,
            },
            include_raw_pointers:false,
            use_receiver_trait:false,
            silence_errors:false,
            final_ty(){return this.state.cur_ty},
            steps(){return this.state.steps},
            span(){return this._span}
        }
    }
}
`;
  const report=checkSimilarity(owner.id+"::Autoderef",rust,ts);
  return {rust,ts,report,inputs,spec:ctx.provide(owner,"state",ts)};
}

function bindings(inputs:string,s:RecordScope){
  const place="export enum PlaceOp { Deref, Index }";
  const infer="export class InferOk<$tcx,T> { constructor(public value:T, public obligations:PredicateObligations<$tcx>) {} }";
  for(const [name,ts] of [["PlaceOp",place],["InferOk",infer]]){
    const owner=s.find([name])!.owner;
    checkSimilarity(owner.id+"::"+name,owner.source().items.get(name)!.row.join(" "),ts);
  }
  return `import {ty,PredicateObligations,Ty,InferCtxt,Span,LocalDefId} from "${inputs}";
export {PredicateObligations,type Ty,type Span};
export {Option,None} from "@rc2ts/compat";
export {zip_iter as iter,type Vec} from "@rc2ts/collections";
${place}
${infer}
export interface MethodCallee<I>{sig:{output():Ty<I>}}
export interface FnCtxt<A,I> extends InferCtxt<I>{
    readonly body_def_id:LocalDefId;
    readonly param_env:ty.ParamEnv<I>;
    try_overloaded_place_op(span:Span,base_ty:Ty<I>,rhs:Ty<I>|null,op:PlaceOp):InferOk<I,MethodCallee<I>>|null;
    register_infer_ok_obligations<T>(inferred:InferOk<I,T>):T;
}
type OverloadedDeref={mutbl:0|1,span:Span};
type DerefAdjustKind={tag:0,node:null}|{tag:1,node:OverloadedDeref,overloaded:OverloadedDeref};
export const DerefAdjustKind={
    Builtin:{tag:0 as const,node:null},
    Overloaded(overloaded:OverloadedDeref):DerefAdjustKind{return {tag:1,node:overloaded,overloaded}}
};
export const Adjust={Deref(deref:DerefAdjustKind){return {tag:1 as const,deref}}};
export type Adjustment<I>={kind:ReturnType<typeof Adjust.Deref>;target:Ty<I>};
`;
}

export function autoderefSteps(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["FnCtxt","AutoderefKind","DerefAdjustKind","PredicateObligations","zip_eq","chain"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["impl"]);
  need(plan?.items.length===1,"single step implementation");
  const {notes,groups,items:[item]}=plan,imports=groups.flat();
  const ctx=resolve.recordIndex(),s=ctx.scope,module=basename(s.file,".rs");
  const paths=[
    "std::iter","itertools::Itertools","rustc_hir_analysis::autoderef::Autoderef","rustc_hir_analysis::autoderef::AutoderefKind",
    "rustc_infer::infer::InferOk","rustc_infer::traits::PredicateObligations",
    ...["Adjust","Adjustment","DerefAdjustKind","OverloadedDeref"].map(n=>"rustc_middle::ty::adjustment::"+n),
    "rustc_middle::ty","rustc_middle::ty::Ty","rustc_span::Span","super::method::MethodCallee","super::FnCtxt","super::PlaceOp"
  ];
  need(imports.length===paths.length&&imports.every((u,i)=>!u.glob&&u.local===u.path.at(-1)&&u.path.join("::")===paths[i])&&
    ["Some","None","Option"].every(id=>s.prelude(id)),"step imports");
  const row=item.d.row,open=row.indexOf("{"),a:Capture={};
  requireShape(row.slice(0,open),"impl<'@life,'@tcx> FnCtxt<'@life,'@tcx>",a);
  const fn=[...members(row,open)];
  need(fn.length===4,"complete step methods");
  requireShape(fn[0].row,`pub(crate)fn @init(&'@life self,@span:Span,@base:Ty<'@tcx>)->Autoderef<'@life,'@tcx>{
    Autoderef::new(self,self.param_env,self.body_def_id,@span,@base)}`,a);
  requireShape(fn[1].row,`pub(crate)fn @overload(&self,@span:Span,@base:Ty<'@tcx>,)->Option<InferOk<'@tcx,MethodCallee<'@tcx>>>{
    self.try_overloaded_place_op(@span,@base,None,PlaceOp::Deref)}`,a);
  requireShape(fn[2].row,`pub(crate)fn @adjust(&self,@auto:&Autoderef<'@life,'@tcx>)->Vec<Adjustment<'@tcx>>{
    self.register_infer_ok_obligations(self.@collect(@auto))}`,a);
  requireShape(fn[3].row,`pub(crate)fn @collect(&self,@auto:&Autoderef<'@life,'@tcx>,)->InferOk<'@tcx,Vec<Adjustment<'@tcx>>>{
    let @steps=@auto.steps();
    if @steps.is_empty(){return InferOk{obligations:PredicateObligations::new(),value:vec![]};}
    let mut obligations=PredicateObligations::new();
    let @targets=@steps.iter().skip(1).map(|&(@ty,_)|@ty).chain(iter::once(@auto.final_ty()));
    let @steps:Vec<_>=@steps.iter().map(|&(@source,@kind)|match @kind{
      AutoderefKind::Overloaded=>{
        self.@overload(@auto.span(),@source).and_then(|InferOk{value:@method,obligations:@o}|{
          obligations.extend(@o);
          if let ty::Ref(_,_,mutbl)=@method.sig.output().kind(){
            Some(DerefAdjustKind::Overloaded(OverloadedDeref{mutbl,span:@auto.span(),}))
          }else{None}
        }).unwrap_or(DerefAdjustKind::Builtin)
      }
      AutoderefKind::Builtin=>DerefAdjustKind::Builtin,
    }).zip_eq(@targets).map(|(@deref,target)|Adjustment{kind:Adjust::Deref(@deref),target}).collect();
    InferOk{obligations,value:@steps}}`,a);
  distinct([module]);distinct([a.life,a.tcx]);distinct([a.init,a.overload,a.adjust,a.collect,"self"]);
  distinct([a.span,a.base,a.auto,a.steps,a.targets,a.ty,a.source,a.kind,a.method,a.o,
    "target","obligations","inferred","output","value","iter","Adjust","Autoderef","AutoderefKind","DerefAdjustKind","PlaceOp","PredicateObligations","InferOk","None"]);
  distinct([a.deref,"target","Adjust"]);
  const {spec,inputs}=derefState(ctx);
  ctx.provide(s,"types",bindings(inputs,s));
  const lines=[...notes(item.at+1),'import {Autoderef, AutoderefKind} from "'+spec+'";',
    'import { iter, InferOk, PredicateObligations, Adjust, Adjustment, DerefAdjustKind, Ty, Span, MethodCallee, FnCtxt, PlaceOp, Option, Vec, None } from "./'+module+'.types";',"",
    substitute("export class impl<$@life, $@tcx> {\n    constructor(readonly self: FnCtxt<$@life, $@tcx>) {}",a)];
  let at=item.at+open+1;
  function emit(i:number,template:string){
    lines.push(...notes(at+1).map(t=>"    "+t));
    at+=fn[i].row.length;
    const inner=notes(at);
    if(i!==3)lines.push(...inner);
    lines.push(substitute(template,a).replace("%NOTE%",inner.map(t=>"                        "+t+"\n").join("")),"");
  }
  emit(0,`    @init(@span: Span, @base: Ty<$@tcx>): Autoderef<$@life, $@tcx> {
        return Autoderef.new(this.self, this.self.param_env, this.self.body_def_id, @span, @base)
    }`);
  emit(1,`    @overload(@span: Span, @base: Ty<$@tcx>): Option<InferOk<$@tcx, MethodCallee<$@tcx>>> {
        return this.self.try_overloaded_place_op(@span, @base, None, PlaceOp.Deref)
    }`);
  emit(2,`    @adjust(@auto: Autoderef<$@life, $@tcx>): Vec<Adjustment<$@tcx>> {
        return this.self.register_infer_ok_obligations(this.@collect(@auto))
    }`);
  emit(3,`    @collect(@auto: Autoderef<$@life, $@tcx>): InferOk<$@tcx, Vec<Adjustment<$@tcx>>> {
        let @steps = @auto.steps();
        if (@steps.is_empty()) {
            return new InferOk([], PredicateObligations.new<$@tcx>())
        }

        let obligations = PredicateObligations.new<$@tcx>();
        let @targets = @steps.iter().skip(1).map(({first: @ty}) => @ty).chain(iter.once(@auto.final_ty()));
        let value = @steps.iter().map(({first: @source, second: @kind}) => {
            switch (@kind) {
                case AutoderefKind.Overloaded: {
                    let inferred = this.@overload(@auto.span(), @source);
                    if (inferred) {
                        let {value: @method, obligations: @o} = inferred;
                        obligations.extend(@o);
%NOTE%                        let output = @method.sig.output().kind();
                        if (output.tag === "Ref") {
                            return DerefAdjustKind.Overloaded({mutbl: output.mutbl, span: @auto.span()})
                        }
                    }
                    return DerefAdjustKind.Builtin
                }
                case AutoderefKind.Builtin: return DerefAdjustKind.Builtin
            }
        }).zip_eq(@targets).map((@deref, target) => ({kind: Adjust.Deref(@deref), target})).collect();
        return new InferOk(value, obligations)
    }`);
  lines.pop();
  return [...lines,"}",...notes(Infinity),""].join("\n");
}
