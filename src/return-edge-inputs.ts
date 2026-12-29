import {read} from "./choice-head";
import {find,inputMethod,same} from "./query-contract";
import {stringToken} from "./record-code";
import {decl} from "./receiver-types";
import {signature,variantTags} from "./lint-handler";
import {publishPassGraph} from "./patch-env";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {readVisitor} from "./item-collector-inputs";
import {publishWalkBody} from "./walk-collect";
import {verifyEvent} from "./linked-schema";
import {enumChoices} from "./walk-types";

// Preserve diagnostic attributes as payload metadata. The session still
// owns lint levels, source formatting and rendering the supplied Ty.
function diagnostic(scope:RecordScope,name:string){
  const item=find(scope,name),d=decl(item);
  need(item.name===name&&d.attrs.length===2&&d.attrs[0].join("")==="derive(Diagnostic)","derived lint diagnostic");
  const head=read(d.attrs[1],"diag(@@message)");
  const fields=read(d.row.slice(d.start),`struct @name<'@d,'@t>{
    pub descr:&'@d str,
    #[label(@@label)] pub expr:Span,
    #[label(@@orig)] #[note(@@note)] pub orig:Span,
    pub ty:Ty<'@t>,
  }`,{name:[name]});
  const messages={...head,...fields};
  const text=(field:string)=>{
    const message=stringToken(messages[field][0]);
    need(message!==undefined&&!/[{}]/.test(message.replace(/\{\$(?:ty|descr)\}/g,"")),"unexpected lint text");
    return JSON.stringify(message);
  };
  same(item.owner,"Span",find(scope,"rustc_span::Span"));
  same(item.owner,"Ty",find(scope,"rustc_middle::ty::Ty"));
  return {message:text("message"),label:text("label"),orig:text("orig"),note:text("note")};
}

export function returnEdgeInputs(ctx:RecordIndex,d:Directives,key:string,diag:string,id:string){
  const s=ctx.scope,root=s.parent?.();
  const names=new Set(["rustc_hir::def::DefKind","rustc_lint_defs::builtin::"+key,"rustc_middle::mir",
    "rustc_middle::ty::TyCtxt","crate::PassPolicy","crate::diagnostics::"+diag]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&names.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"call edge use "+path);
  }
  need(root&&!names.size&&!d.modules.length&&s.prelude("matches")&&s.prelude("vec"),"missing call imports");
  verifyEvent(s,"tracing::debug",["?",id]);
  const pass=find(s,"crate::MirPass").owner;
  need(pass.parent?.()===root,"pass manager");
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  const mir=find(s,"Body").owner,op=mir.child("statement"),ty=find(s,"rustc_middle::ty::Ty").owner;
  const lint=find(s,key),tcx=find(s,"TyCtxt").owner,hir=ty.parent?.()?.child("hir");
  need(mir.id==="rustc_middle::mir"&&op&&hir,"MIR context");
  need(lint.owner.id==="rustc_lint_defs::builtin"&&ctx.recordExport?.(lint.owner,lint.name,"export const "+key+" = new Lint("),"builtin lint");
  same(mir,"TyCtxt",find(s,"TyCtxt"));
  for(const name of ["BasicBlock","StatementKind","TerminatorKind","SourceInfo","Rvalue","Operand"])same(mir,name,find(s,name));
  const blocks=find(mir,"BasicBlocks").owner,span=find(mir,"Span").owner.parent?.();
  inputMethod(ctx,blocks,"impl<'tcx> BasicBlocks<'tcx>","fn as_mut(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>");
  inputMethod(ctx,blocks,"impl<'tcx> BasicBlocks<'tcx>","fn predecessors(&self)->&Predecessors");
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  inputMethod(ctx,mir,"impl<'tcx> MirSource<'tcx>","fn def_id(&self)->DefId");
  inputMethod(ctx,find(mir,"DefId").owner,"impl DefId","fn expect_local(self)->LocalDefId");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn as_local(&self)->Option<Local>");
  inputMethod(ctx,op,"impl<'tcx> ConstOperand<'tcx>","fn ty(&self)->Ty<'tcx>");
  const sty=ty.child("sty"),inhabited=ty.child("inhabitedness");
  need(sty&&inhabited,"type-level operations");
  for(const name of ["is_unit","is_never"])inputMethod(ctx,sty,"impl<'tcx> Ty<'tcx>","fn "+name+"(self)->bool");
  inputMethod(ctx,inhabited,"impl<'tcx> Ty<'tcx>","fn is_inhabited_from(self,tcx:TyCtxt<'tcx>,module:LocalModId,typing_env:ty::TypingEnv<'tcx>,)->bool");
  signature(hir,"pub fn parent_module_from_def_id(self,mut id:LocalDefId)->LocalModId");
  signature(ty.parent?.()?.child("queries"),"query def_kind(def_id:DefId)->DefKind");
  const def=find(s,"DefKind"),tags=variantTags(def.owner,def.name);
  for(const name of ["Fn","AssocFn"]){
    const choice=enumChoices(def).get(name);
    need(choice&&!choice.tuple&&!choice.fields,"function definition kind");
  }
  signature(span,"pub fn in_external_macro(self,sm:&SourceMap)->bool");
  signature(find(tcx,"Session").owner,"pub fn source_map(&self)->&SourceMap");
  signature(tcx,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a>Diagnostic<'a>,)");
  signature(mir,"pub local_data:ClearCrossCrate<SourceScopeLocalData>,");
  signature(mir,"pub struct SourceScopeLocalData{pub lint_root:HirId,}");
  signature(mir,"pub fn as_ref(&self)->ClearCrossCrate<&T>");
  signature(mir,"pub fn unwrap_crate_local(self)->T");
  const msg=diagnostic(s,diag);
  const module=ctx.typeImport(s,["rustc_span","def_id","LocalModId"],true);
  const env=ctx.typeImport(s,["rustc_middle","ty","TypingEnv"],true);
  const hirId=ctx.typeImport(s,["rustc_hir","HirId"],true);
  const map=ctx.typeImport(s,["rustc_span","source_map","SourceMap"],true);
  publishPassGraph(ctx,root);
  const {spec}=publishWalkBody(readVisitor(ctx,["visit_terminator","visit_statement"],"visit::Visitor"));
  const mgr="./@"+pass.id.split("::").at(-1);
  ctx.provide(s,"api",`import type * as m from "${spec}";
export type {BasicBlock} from "${spec}";
export {RETURN_PLACE} from "${spec}";
export {debug} from "@rc2ts/host";
import {${key}} from "${ctx.link(lint.owner)}";
export {${key}};
import type {TyCtxt as Base} from "${mgr}";
import type {DefId,LocalDefId} from "types/rustc_span/def_id";
import type {LocalModId} from "${module}";
import type {TypingEnv} from "${env}";
import type {HirId} from "${hirId}";
import type {SourceMap} from "${map}";
${tags}
export const StatementKind={Assign:"Assign",StorageLive:"StorageLive",StorageDead:"StorageDead",BackwardIncompatibleDropHint:"BackwardIncompatibleDropHint",FakeRead:"FakeRead"} as const;
export const TerminatorKind={Call:"Call",Goto:"Goto",Drop:"Drop",Return:"Return"} as const;
export type SourceInfo=m.SourceInfo&{span:m.Span&{in_external_macro(sm:SourceMap):boolean}};
export type Ty<L>=m.Ty<L>&{
    is_inhabited_from(tcx:TyCtxt<L>,module:LocalModId,env:TypingEnv<L>):boolean;
    is_never():boolean;
    is_unit():boolean;
};
export type DiagnosticFields<L>={expr:m.Span,orig:m.Span,descr:string,ty:Ty<L>};
export class ${diag}<L> {
    constructor(readonly fields:DiagnosticFields<L>){}
    readonly message=${msg.message};
    readonly label=${msg.label};
    readonly orig=${msg.orig};
    readonly note=${msg.note};
}
export type TyCtxt<L>={
    parent_module_from_def_id(id:LocalDefId):LocalModId;
    def_kind(id:LocalDefId):{tag:DefKind};
    readonly sess:{source_map():SourceMap};
    emit_node_span_lint(key:typeof ${key},id:HirId,span:m.Span,diag:${diag}<L>):void;
}&Base<L>;
type Decl<L>={ty:Ty<L>};
type Op<L>=Exclude<m.Operand<L>,{tag:"Constant"}>|{tag:"Constant",payload:m.ConstOperand<L>&{ty():Ty<L>}};
type Value<L>=Exclude<m.Rvalue<L>,{kind:"Use"}>|{kind:"Use",Use:[Op<L>,Extract<m.Rvalue<L>,{kind:"Use"}>["Use"][1]]};
type Kind<L>=Exclude<m.StatementKind<L>,{kind:"Assign"}>|{kind:"Assign",Assign:{lhs:m.Place<L>&{as_local():m.Local|null},rvalue:Value<L>}};
export type Term<L>=Exclude<m.TerminatorKind<L>,{tag:"Call"}>|Extract<m.TerminatorKind<L>,{tag:"Call"}>&{
    destination:{ty(locals:readonly Decl<L>[],tcx:TyCtxt<L>):{ty:Ty<L>}};
};
export type Block<L>={
    statements:readonly {kind:Kind<L>;source_info:SourceInfo}[];
    terminator:{kind:Term<L>;source_info:SourceInfo};
};
export interface Body<L>{
    source:{def_id():DefId&{expect_local():LocalDefId}};
    typing_env(tcx:TyCtxt<L>):TypingEnv<L>;
    local_decls:readonly Decl<L>[];
    source_scopes:{at(index:m.SourceScope):{local_data:{as_ref():{unwrap_crate_local():{lint_root:HirId}}}}};
    basic_blocks:{
        at(i:m.BasicBlock):Block<L>;
        as_mut():Iterable<Block<L>>;
        predecessors():{at(i:m.BasicBlock):readonly m.BasicBlock[]};
    };
}
`);
  return ctx.relative(s,"api");
}
