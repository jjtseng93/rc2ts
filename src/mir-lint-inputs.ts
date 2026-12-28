// Borrowed block views refine every occurrence of Place, not just the top
// level callback. A consumer cannot pass a walk-only place to a layout query.
import {ensure} from "./body-inputs";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {find,same,operation} from "./query-contract";
import {shape,type Capture} from "./record-repetitions";
import type {RecordIndex} from "./record-index";
import {decl} from "./receiver-types";
import {publicField} from "./visitor-body";

export function borrowInputs(ctx:RecordIndex,a:Capture,spec:string){
  const s=ctx.scope,body=binding(s,a.bodyType,"struct"),root=body.owner;
  const tcx=binding(s,a.cxTy,"struct"),life="<'tcx>";
  const bug=binding(s,a.bug,"macro");
  same(s,"rustc_span::span_bug",bug);
  ensure(s.macro([a.bug])?.owner===bug.owner,"shadowed span bug");
  signature(bug.owner,`pub macro span_bug($span:expr,$($arg:tt)+){
    $crate::macros::bug_impl(Some($span),std::format_args!($($arg)+),Location::caller())
  }`);
  const check=find(s,a.util+"::"+a.check),alignment=check.owner;
  ensure(check.kind==="fn"&&ctx.load(alignment)?.includes("export function "+a.check+"<"),"expected a complete alignment query");
  const handle=find(tcx.owner,"DiagCtxtHandle");
  signature(handle.owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  ensure(shape(decl(check).row.slice(decl(check).start,decl(check).row.indexOf("{",decl(check).start)),`
    fn @check<'@life,@local>(@cx:TyCtxt<'@life>,@decls:&@local,@env:ty::TypingEnv<'@life>,@value:Place<'@life>,)
      ->Option<(AdtDef<'@life>,Align)> where @local:HasLocalDecls<'@life>,
  `,{check:a.check}),"wrong alignment query signature");
  same(alignment,a.cxTy,tcx);
  for(const k of ["Place","HasLocalDecls"])same(alignment,k,find(root,k));
  same(s,a.placeTy,find(root,"Place"));same(s,a.location,find(root,"Location"));
  same(root,a.cxTy,tcx);same(s,a.ty+"::"+a.envTy,find(root,"TypingEnv"));
  const blocks=find(root,"BasicBlocks"),source=find(root,"MirSource"),instance=find(root,"InstanceKind");
  const field=(name:string,ty:string)=>ensure(shape(publicField(body,name).type,ty),"wrong body field "+name);
  field(a.blocks,"BasicBlocks<'tcx>");field("source","MirSource<'tcx>");
  ensure(shape(publicField(source,"instance").type,"InstanceKind<'tcx>"),"unexpected MIR source");
  signature(root,"impl<'tcx> HasLocalDecls<'tcx> for Body<'tcx>");
  signature(blocks.owner,"impl<'tcx> std::ops::Deref for BasicBlocks<'tcx>{type Target=IndexSlice<BasicBlock,BasicBlockData<'tcx>>;");
  const slice=find(blocks.owner,"IndexSlice");
  signature(slice.owner,"pub fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(I,&T)>+ExactSizeIterator");
  operation(body,root,life,"fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  operation(body,root,life,"fn source_info(&self,location:Location)->&SourceInfo");
  operation(instance,instance.owner,life,"fn def_id(self)->DefId");
  const ty=find(s,a.ty+"::AdtDef").owner;
  const model=find(s,a.ty+"::Ty").via;
  operation(tcx,model,life,"fn trait_impl_of_assoc(self,def_id:DefId)->Option<DefId>");
  operation(tcx,model,life,"fn is_builtin_derived(self,def_id:DefId)->bool");
  operation(tcx,tcx.owner,life,"fn dcx(self)->DiagCtxtHandle<'tcx>");
  same(model,"DefId",find(instance.owner,"DefId"));
  same(ty,"TyCtxt",tcx);
  const diagnostic=find(s,a.diagnostics+"::"+a.diag),d=decl(diagnostic);
  ensure(d.attrs.some(t=>t[0]==="derive"&&t.includes("Diagnostic"))&&shape(d.row.slice(d.start),
    "struct @diag{#[primary_span]pub span:Span,pub ty_descr:&'static str,pub align:u64,}",{diag:a.diag}),"invalid diagnostic");
  same(diagnostic.owner,"Span",find(root,"Span"));
  const dep=ctx.relative(alignment).replace(/([^/]+)$/,"@$1");
  const ts=`import type * as layout from "${dep}";
import type * as mir from "${spec}";
import type { DefId } from "types/rustc_span/def_id";
export type { Location } from "${spec}";
export type { ty } from "${dep}";
export interface Place<L> extends layout.Place<L>, mir.Place<L> {}
type Places<T,L> = T extends mir.Place<L> ? T & Place<L> :
    T extends number|string|symbol|bigint|boolean ? T :
    T extends (...args:never[])=>unknown ? T :
    T extends object ? { [K in keyof T]: Places<T[K],L> } : T;
export interface Body<L> extends layout.HasLocalDecls<L> {
    typing_env(tcx:TyCtxt<L>): layout.ty.TypingEnv<L>;
    basic_blocks: { iter_enumerated(): Iterable<{v0:mir.BasicBlock;v1:mir.BasicBlockData<L> & Places<mir.BasicBlockData<L>,L>}> };
    source_info(location:mir.Location): mir.SourceInfo & {span:{lo:number}};
    source: { instance: { def_id(): DefId } };
}
export namespace diagnostics {
    interface ${a.diag} {span:mir.Span;ty_descr:string;align:bigint}
}
export interface TyCtxt<L> extends layout.TyCtxt<L> {
    trait_impl_of_assoc(def_id:DefId): DefId|null;
    is_builtin_derived(def_id:DefId): boolean;
    dcx(): {emit_err<D extends diagnostics.${a.diag}>(error:D):void};
}
`;
  return {inputs:ctx.inputs(s,ts),util:ctx.link(alignment)};
}
