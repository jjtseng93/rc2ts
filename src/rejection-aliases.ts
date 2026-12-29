import {read} from "./choice-head";
import {distinct,definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {variants} from "./record-fields";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

// A Rust alias imports the type and still permits the constructors of
// the original enum. TS's local aliases shadow both namespaces in export *.
// Rebind the values from the same module, retaining a single class identity.
export function rejectionAliases(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["DeepRejectCtxt","SimplifiedType","TyCtxt","*","const"].every(t=>tokens.includes(t)))return;
  const t=tokens.filter(k=>!k.startsWith("//"));
  if(t[0]!=="use"||!t.includes("fast_reject")||t.includes("fn"))return;
  const a=read(t,`
    use rustc_hir::def_id::DefId;
    pub use rustc_type_ir::fast_reject::*;
    use super::TyCtxt;
    pub type DeepRejectCtxt<'tcx,const @lhs:bool,const @rhs:bool,> =rustc_type_ir::fast_reject::DeepRejectCtxt<TyCtxt<'tcx>,@lhs,@rhs,>;
    pub type SimplifiedType=rustc_type_ir::fast_reject::SimplifiedType<DefId>;
  `);
  const ctx=resolve.recordIndex(),s=ctx.scope;
  const lhs=a.lhs[0],rhs=a.rhs[0];
  distinct([lhs,rhs,"DefId","TyCtxt","DeepRejectCtxt","SimplifiedType","ir"]);
  const ids=definition(s,"DefId","struct","rustc_span::def_id");
  signature(ids,"pub struct DefId{pub index:DefIndex,pub krate:CrateNum,}");
  need(ids.find(["DefIndex"])?.indexType&&ids.find(["CrateNum"])?.indexType&&s.primitive("bool"),"canonical definition key");
  const context=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const impl=context.child("impl_interner");
  need(impl&&impl.find(["DefId"])?.owner.id===ids.id&&impl.find(["Interner"])?.owner.id==="rustc_type_ir::interner","interner bindings");
  signature(impl,"impl<'tcx> Interner for TyCtxt<'tcx>{");
  for(const alias of ["DefId","TraitId","ForeignId","FunctionId","ClosureId","CoroutineClosureId","CoroutineId","AdtId","ImplId"]){
    signature(impl,"type "+alias+"=DefId;");
  }
  signature(impl,"type GenericArgs=ty::GenericArgs<'tcx>;");
  signature(impl,"type GenericArg=ty::GenericArg<'tcx>;");
  signature(impl,"type Ty=Ty<'tcx>;");
  const path="rustc_type_ir::fast_reject";
  const data=definition(s,path+"::SimplifiedType","enum",path);
  definition(s,path+"::DeepRejectCtxt","struct",path);
  const output=ctx.load(data);
  need(output?.includes("export class DeepRejectCtxt<I extends Interner<I>,const INSTANTIATE_LHS_WITH_INFER extends bool,const INSTANTIATE_RHS_WITH_INFER extends bool>")&&
    output.includes("export type SimplifiedType<DefId>=ty.Variant<{")&&output.includes("export const SimplifiedType=ty.SimplifiedType;"),"translated type constructors");
  const source=JSON.stringify(ctx.link(data));
  ctx.provide(s,"api",`import * as ir from ${source};
import type {Interner} from ${JSON.stringify(ctx.relative(data,"api"))};
import type {DefId} from "@rc2ts/collections";
export {ir,type DefId};
export interface TyCtxt extends Interner<TyCtxt>{
    readonly DefId:DefId;
    readonly ImplId:DefId;
}
${tagKeys(data).code}`);
  const comments=tokens.filter(k=>k.startsWith("//")).map(k=>k+"\n").join("");
  return comments+`import {DefId,TyCtxt,ir} from ${JSON.stringify(ctx.relative(s,"api"))};
export * from ${source};
export const {DeepRejectCtxt,SimplifiedType}=ir;
export type DeepRejectCtxt<
    ${lhs} extends boolean,
    ${rhs} extends boolean,
> = import(${source}).DeepRejectCtxt<
    TyCtxt,
    ${lhs},
    ${rhs}
>;
export type SimplifiedType=import(${source}).SimplifiedType<DefId>;
`;
}

// One structural encoding for the IndexMap key and actual enum inputs.
// DefId's crate and index are independent u32 values; never pack them into
// a JS number or compare independently allocated records by identity.
export function tagKeys(source:RecordScope){
  const d=source.source().items.get("SimplifiedType")!;
  const keys:Row=[],cases:Row=[];
  for(const [name,v] of variants(d.row.slice(d.row.indexOf("{",d.start)+1,-1))){
    need(!v.fields,"simplified tuple");
    const tag=JSON.stringify(name);
    if(!v.tuple){keys.push(tag);cases.push("        case "+tag+":return "+tag+";");continue;}
    const type=v.tuple[0]?.join("");
    need(v.tuple.length===1&&["ty::IntTy","ty::UintTy","ty::FloatTy","Mutability","DefId","usize"].includes(type),"simplified key");
    keys.push("\`"+name+":"+(type==="DefId"?"\${number}:":"")+"\${number}\`");
    const key=type==="DefId"?"\${v.a.krate}:\${v.a.index}":"\${v.value}";
    cases.push("        case "+tag+":return \`"+name+":"+key+"\`;");
  }
  const type=keys.join("|");
  return {type,code:`export type SimplifiedKey=${type};
export function key(v:ir.SimplifiedType<DefId>):SimplifiedKey{
    switch(v.tag){
${cases.join("\n")}
    }
}
`};
}
