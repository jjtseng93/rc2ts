import type {RecordIndex,RecordScope} from "./record-index";
import {find,same,entries} from "./query-contract";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {variants} from "./record-fields";
import {metadata} from "./walk-types";
import {decl} from "./receiver-types";
import {featureNames,linkageCondition} from "./gcc-feature-projections";
import {backendTarget} from "./backend-target";
import {requireCode,source} from "./jit-lanes";

function instance(s:RecordScope){
  const ty=find(s,"ty::TyCtxt").owner,queries=ty.parent?.()?.parent?.()?.child("queries");
  const inst=find(s,"ty::Instance").owner;
  signature(inst,"pub fn def_id(self)->DefId");
  signature(inst,"pub struct Instance<'tcx>{pub def:InstanceKind<'tcx>,pub args:GenericArgs<'tcx>,}");
  signature(inst,"pub fn requires_inline(&self,tcx:TyCtxt<'tcx>)->bool");
  const code=find(s,"CodegenFnAttrFlags").owner;
  signature(code,"pub fn codegen_instance_attrs(self,instance_kind:InstanceKind<'_>,)->Cow<'tcx,CodegenFnAttrs>");
  signature(queries,"query optimized_mir(key:DefId)->&'tcx mir::Body<'tcx>");
  signature(queries,"query codegen_fn_attrs(def_id:DefId)->&'tcx CodegenFnAttrs");
  signature(queries,"query is_mir_available(key:DefId)->bool");
  const term=find(s,"TerminatorKind"),mir=term.owner.parent?.(),{row,start}=decl(term);
  signature(mir,"pub basic_blocks:BasicBlocks<'tcx>,");
  signature(mir,"pub terminator:Terminator<'tcx>,");
  signature(mir?.child("terminator"),"pub kind:TerminatorKind<'tcx>,");
  signature(mir?.child("statement"),"pub fn const_fn_def(&self)->Option<(DefId,GenericArgs<'tcx>)>");
  const kinds=variants(row.slice(row.indexOf("{",start)+1,-1),metadata);
  need(kinds.get("Call")?.fields?.has("func"),"call operand");
  return [...kinds.keys()].map((k,id)=>k+":"+id).join(",");
}

function attrs(s:RecordScope){
  const b=find(s,"CodegenFnAttrFlags"),f=b.owner;
  signature(f,"pub struct CodegenFnAttrFlags(u32);");
  for(const field of ["inline:InlineAttr","target_features:Vec<TargetFeature>","linkage:Option<Linkage>",
    "instruction_set:Option<InstructionSetAttr>","flags:CodegenFnAttrFlags","name:Symbol"])signature(f,"pub "+field+",");
  same(f,"InlineAttr",find(s,"InlineAttr"));same(f,"InstructionSetAttr",find(s,"InstructionSetAttr"));
  signature(find(s,"InlineAttr").owner,"pub enum InlineAttr{None,Hint,Always,Never,Force{attr_span:Span,reason:Option<Symbol>,},}");
  const values=b.flags?.values;
  need(values&&b.flags?.contains,"code generation flags");
  const fields=["COLD","NAKED","FFI_PURE","FFI_CONST"].map(name=>{
    const value=values.get(name);need(value!==undefined,"missing flag "+name);return name+":"+value;
  });
  signature(find(s,"FnAbi").owner,"pub conv:CanonAbi,");
  const interrupt=find(s,"InterruptKind");
  same(find(s,"CanonAbi").owner,"InterruptKind",interrupt);
  const cases=entries(find(s,"CanonAbi"));
  need(cases.get("Interrupt")?.tuple?.length===1&&entries(interrupt).has("X86"),"interrupt convention");
  return {fields:fields.join(","),interrupt:[...cases.keys()].indexOf("Interrupt").toString()};
}

function imports(ctx:RecordIndex,s:RecordScope){
  const d=s.parent?.()?.child("declare"),c=find(s,"CodegenCx").owner;
  need(d?.local,"missing declarations");
  same(d,"CodegenCx",find(s,"CodegenCx"));
  signature(d,"pub fn declare_fn(&self,name:&str,fn_abi:&FnAbi<'tcx,Ty<'tcx>>)->Function<'gcc>");
  const gcc=d.find(["Function"])?.owner;
  need(gcc&&s.find(["Function"])?.owner===gcc,"function handles");
  requireCode(source(gcc),"fn add_attribute<'a>(&self,attribute:FnAttribute<'a>)");
  signature(c,"pub fn sess(&self)->&'tcx Session");
  const session=find(c,"Session").owner;
  signature(session,"pub backend_target_features:Vec<String>,");
  ctx.link(d);
  return {fn:ctx.relative(d,"api"),cx:ctx.relative(d)};
}

export function attrInputs(ctx:RecordIndex,keys:string[],weak:string){
  const s=ctx.scope;
  const {fields,interrupt}=attrs(s),terms=instance(s),{fn,cx}=imports(ctx,s);
  const {target}=backendTarget(ctx,find(s,"Arch")),abi=ctx.link(find(s,"CanonAbi").owner);
  const features=featureNames(ctx,s,keys),{base,spec}=linkageCondition(ctx,s,weak);
  const instruction=find(s,"InstructionSetAttr"),set=ctx.typeImport(s,["InstructionSetAttr"]);
  need(entries(instruction).size===2&&entries(instruction).has("ArmA32")&&entries(instruction).has("ArmT32"),"instruction set");
  const api=ctx.provide(s,"api",`import type {CodegenCx as Unit} from "${cx}";
import type {Function,FnAbi as Abi,TyCtxt as Queries,Symbol,Table,RefCell} from "${fn}";
import type {CanonAbi} from "${abi}";
import type {Linkage} from "${spec}";
import {InstructionSetAttr} from "${set}";
export {InstructionSetAttr};
export const TerminatorKind={${terms}} as const;
export const CodegenFnAttrFlags={${fields}} as const;
export const InlineAttr={None:0,Hint:1,Always:2,Never:3} as const;
export type InlineAttr=typeof InlineAttr[keyof typeof InlineAttr]|{tag:4;v0:{attr_span:unknown;reason:unknown}};
interface CodegenFnAttrs{
    flags:{contains(n:number):boolean};
    inline:InlineAttr;
    linkage:Linkage|null;
    instruction_set:InstructionSetAttr|null;
    target_features:readonly {name:Symbol}[];
}
export interface DefId<tcx>{as_local():tcx|null;is_local():boolean}
export interface InstanceKind<tcx>{
    requires_inline(tcx:TyCtxt<tcx>):boolean;
}
export interface Instance<tcx>{
    def:InstanceKind<tcx>;
    def_id():DefId<tcx>;
    args:{has_infer():boolean;has_escaping_bound_vars():boolean;non_erasable_generics():{next():object|null}};
    upstream_monomorphization(tcx:TyCtxt<tcx>):number|null;
}
type Kind<tcx>={tag:typeof TerminatorKind.Call;func:{const_fn_def():[DefId<tcx>,object]|null}}|
    {tag:Exclude<typeof TerminatorKind[keyof typeof TerminatorKind],typeof TerminatorKind.Call>};
interface Body<tcx>{
    basic_blocks:{iter():Iterable<{terminator:{kind:Kind<tcx>}}>};
}
type Session<tcx>=Queries<Instance<tcx>>["sess"]&{opts:{share_generics():boolean};backend_target_features:readonly string[]};
export interface TyCtxt<tcx> extends Queries<Instance<tcx>>{
    readonly sess:Session<tcx>;
    is_mir_available(id:DefId<tcx>):boolean;
    optimized_mir(id:DefId<tcx>):Body<tcx>;
    codegen_fn_attrs(id:DefId<tcx>):CodegenFnAttrs;
    codegen_instance_attrs(kind:InstanceKind<tcx>):CodegenFnAttrs;
    is_unreachable_local_definition(id:tcx):boolean;
    local_crate_exports_generics():boolean;
    is_codegened_item(id:DefId<tcx>):boolean;
    is_reachable_non_generic(id:DefId<tcx>):boolean;
}
export interface FnAbi<gcc,tcx> extends Abi<gcc,Instance<tcx>>{conv:CanonAbi}
export interface CodegenCx<gcc,tcx> extends Unit<gcc,Instance<tcx>>{
    readonly tcx:TyCtxt<tcx>;
    sess():Session<tcx>;
    readonly function_instances:RefCell<Pick<Table<Instance<tcx>,Function<gcc>>,"get"|"insert">>;
    fn_abi_of_instance(instance:Instance<tcx>,extra:readonly never[]):FnAbi<gcc,tcx>;
}
const EMPTY:readonly never[]=Object.freeze([]);
export const List={empty(){return EMPTY}};
`);
  return {target,fn,abi,api,features,base,interrupt};
}

export function calleeInputs(ctx:RecordIndex,op:string){
  const s=ctx.scope,ty=find(s,"ty::TyCtxt").owner,cx=find(s,"CodegenCx").owner,inst=find(s,"Instance").owner;
  const queries=ty.parent?.()?.parent?.()?.child("queries");
  signature(queries,"query is_reachable_non_generic(def_id:DefId)->bool");
  signature(queries,"query is_unreachable_local_definition(def_id:LocalDefId)->bool");
  signature(queries,"query is_codegened_item(def_id:DefId)->bool");
  signature(ty,"pub fn local_crate_exports_generics(self)->bool");
  signature(inst,"pub fn upstream_monomorphization(&self,tcx:TyCtxt<'tcx>)->Option<CrateNum>");
  signature(inst,"pub fn def_id(self)->DefId");
  const did=find(inst,"DefId").owner;
  signature(did,"pub fn is_local(self)->bool");
  signature(did,"pub fn as_local(self)->Option<LocalDefId>");
  signature(find(s,"TypeVisitableExt").owner,"fn has_infer(&self)->bool");
  signature(find(s,"TypeVisitableExt").owner,"fn has_escaping_bound_vars(&self)->bool");
  signature(find(s,"ty::GenericArgs").owner,"pub fn non_erasable_generics(&self)->impl DoubleEndedIterator<Item=GenericArgKind<'tcx>>");
  signature(cx,"pub function_instances:RefCell<FxHashMap<Instance<'tcx>,Function<'gcc>>>,");
  signature(find(cx,"Session").owner.parent?.()?.child("config"),"pub fn share_generics(&self)->bool");
  signature(find(s,"FnAbiOf").owner,"fn fn_abi_of_instance(&self,instance:ty::Instance<'tcx>,extra_args:&'tcx ty::List<Ty<'tcx>>,)->Self::FnAbiOfResult");
  const list=find(s,"ty::List").owner;
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"impl_list_empty!((),());");
  signature(list,"pub fn empty<'a>()->&'a RawList<$header_ty,T>");
  signature(list,"ListSkeleton{header:$header_init,len:0,data:[]}");
  const a=find(s,"attributes::"+op).owner;
  need(a===s.parent?.()?.child("attributes"),"attribute handler");
  same(a,"CodegenCx",find(s,"CodegenCx"));same(a,"InlineAttr",find(s,"rustc_attr_ir::InlineAttr"));
  const {fn}=imports(ctx,s);
  return {fn,api:ctx.relative(a,"api"),attrs:ctx.link(a)};
}
