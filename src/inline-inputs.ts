import {metadata} from "./walk-types";
import {variants} from "./record-fields";
import {ensure} from "./body-inputs";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {unitAttribute} from "./lint-find";
import {entries,find,same,operation} from "./query-contract";
import {attributes} from "./record-index";
import {decl} from "./receiver-types";
import type {RecordIndex} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {TraitProjections} from "./trait-projections";

// The lint inspects external query results. Verify the definitions at the
// Rust boundary and expose just the readable fields to the generated TS.
export function inlineInputs(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,body=binding(s,a.bodyType,"struct"),mir=body.owner,def=binding(s,a.def,"struct");
  const cx=binding(s,a.cxTy,"struct"),tcx=cx.owner,ty=find(s,a.ty+"::Ty").owner;
  const attr=binding(s,a.attr,"enum"),flags=binding(s,a.flags,"struct"),codegen=flags.owner;
  same(mir,"DefId",def);
  same(mir,"TyCtxt",cx);
  same(codegen,"InlineAttr",attr);
  signature(codegen,"pub inline:InlineAttr,");
  signature(codegen,"pub flags:CodegenFnAttrFlags,");
  signature(mir,"pub source:MirSource<'tcx>,");
  signature(mir,"pub fn def_id(&self)->DefId");
  signature(def.owner,"pub fn is_local(self)->bool");
  const map=tcx.find(["crate","hir","map"])?.owner.child("map");
  signature(map,"pub fn hir_body_owner_kind(self,def_id:impl Into<DefId>)->BodyOwnerKind");
  signature(find(s,"rustc_hir::BodyOwnerKind").owner,"pub fn is_fn_or_closure(self)->bool");
  signature(ty.child("print")?.child("pretty"),"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String");
  signature(tcx,"pub fn intrinsic(self,def_id:impl IntoQueryKey<DefId>)->Option<ty::IntrinsicDef>");
  signature(find(ty,"IntrinsicDef").owner,"pub must_be_overridden:bool,");
  signature(find(tcx,"DiagCtxtHandle").owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  for(const [name,result] of Object.entries({
    codegen_fn_attrs:"&'tcx CodegenFnAttrs",def_span:"Span",
    type_of:"ty::EarlyBinder<'tcx,Ty<'tcx>>",fn_sig:"ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>",
  })){
    const m=tcx.generatedMethod(cx.name,name);
    ensure(m&&shape(m.signature,"(self,key:maybe_into_query_key!(DefId))->"+result),"changed query "+name);
  }
  const diag=find(s,"crate::"+a.diagnostics+"::"+a.diag);
  const d=decl(diag),i=d.row.indexOf("#",d.row.indexOf("attr_span"));
  const label=attributes(d.row,i);
  ensure(i>0&&d.attrs.some(t=>t[0]==="derive"&&t.includes("Diagnostic"))&&
    label.attrs.length===1&&label.attrs[0][0]==="label"&&
    shape([...d.row.slice(d.start,i),...d.row.slice(label.end)],
      "struct @diag{#[primary_span] pub attr_span:Span,pub callee_span:Span,pub callee:String,pub reason:&'static str,}",
      {diag:a.diag}),"invalid inline diagnostic");
  same(diag.owner,"Span",find(mir,"Span"));
  operation(find(s,a.ty+"::Ty"),find(ty,"TyKind").owner,"<'tcx>","fn kind(self)->TyKind<'tcx>");
  operation(cx,tcx,"<'tcx>","fn dcx(self)->DiagCtxtHandle<'tcx>");
  const ir=find(tcx,"rustc_type_ir::TyKind");
  signature(find(ty,"TyKind").owner,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(find(tcx,"rustc_type_ir::Unnormalized").owner,"pub fn skip_norm_wip(self)->T");
  signature(find(tcx,"rustc_type_ir::EarlyBinder").owner,"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(find(ty,"GenericArgs").owner,"pub fn as_closure(self)->ClosureArgs<TyCtxt<'tcx>>");
  signature(find(ty,"ClosureArgs").owner,"pub fn sig(self)->ty::Binder<I,ty::FnSig<I>>");
  signature(ir.owner,"pub fn c_variadic(self)->bool");
  const kinds=entries(ir),term=binding(s,a.term,"enum");
  ensure(kinds.get("Closure")?.tuple?.length===2&&kinds.get("FnDef")?.tuple?.length===2,"wrong type variants");
  same(mir,"TerminatorKind",term);
  const row=decl(term).row,terms=variants(row.slice(row.indexOf("{")+1,-1),metadata);
  ensure(terms.get(a.call)?.fields,"missing terminator");
  const fb=flags.flags;
  ensure(fb?.contains&&fb.values.has(a.flag),"missing flags");
  checkSimilarity(codegen.id+"::"+flags.name,fb.source,fb.ts);
  const flagSpec=ctx.provide(codegen,flags.name+".flags",fb.ts,"flags:"+codegen.id+"::"+flags.name);
  const tag=unitAttribute(s,"find_attr",[a.cx,",",a.id,",",a.key],a.cx,a.id,a.key);
  const root=s.macro(["find_attr"])!.owner,plan=new TraitProjections(ctx);
  const raw=binding(root,"Attribute","enum"),kind=binding(root,"AttributeKind","enum");
  const {spec}=plan.importedEnum(raw,kind,binding(raw.owner,"Span","struct"));
  const force=plan.lookup(attr).model?.members.get(a.force);
  ensure(force?.fields?.join()==="attr_span,reason","invalid force attribute");
  plan.publish();
  const names=(m:Map<string,unknown>)=>[...m.keys()].map(k=>JSON.stringify(k)).join(" | ");
  const inputs=ctx.inputs(s,`import type { ${a.attr} } from "${spec}";
import type { Span } from "types/rustc_span";
import type { find_attr, str } from "@rc2ts/compat";
export interface ${a.def}<L> {
    is_local(): boolean;
    get_attrs(cx:${a.cxTy}<L>): ReturnType<Parameters<typeof find_attr<${a.cxTy}<L>>>[1]["get_attrs"]>;
}
export type ${a.term} = {tag: ${names(terms)}};
export interface ${a.bodyType}<L> {
    source: {def_id(): ${a.def}<L>};
    basic_blocks: {iter(): {any(f:(block:{terminator:{kind:${a.term}}})=>boolean):boolean}};
}
export namespace ${a.ty} {
    interface PolyFnSig {c_variadic():boolean}
    interface EarlyBinder<T> {instantiate_identity():{skip_norm_wip():T}}
    type TyKind = {tag:"Closure"; args:{as_closure():{sig():PolyFnSig}}} |
        {tag:Exclude<${names(kinds)}, "Closure">};
    interface Ty {kind():TyKind}
}
export namespace ${a.diagnostics} {
    interface ${a.diag} {attr_span:Span;callee_span:Span;callee:string;reason:str<'static'>}
}
export interface ${a.cxTy}<L> {
    hir_body_owner_kind(id:${a.def}<L>): {is_fn_or_closure():boolean};
    codegen_fn_attrs(id:${a.def}<L>): {inline:${a.attr};flags:{contains(flag:number):boolean}};
    type_of(id:${a.def}<L>): ${a.ty}.EarlyBinder<${a.ty}.Ty>;
    fn_sig(id:${a.def}<L>): ${a.ty}.EarlyBinder<${a.ty}.PolyFnSig>;
    intrinsic(id:${a.def}<L>): {must_be_overridden:boolean}|null;
    def_span(id:${a.def}<L>): Span;
    def_path_str(id:${a.def}<L>): string;
    dcx(): {emit_err<D extends ${a.diagnostics}.${a.diag}>(error:D):void};
}
`);
  return {inputs,flagSpec,spec,force:force.tag,tag};
}
