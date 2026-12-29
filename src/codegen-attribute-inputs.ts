import {TraitProjections} from "./trait-projections";
import {basename} from "node:path";
import {cowRuntime} from "./attribute-cows";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {flagDebug,flagIterator} from "./payload-set-source";
import {inputMethod,find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function codegenAttributeInputs(ctx:RecordIndex,d:Directives,keys:string[],bits:[string,number][]){
  const s=ctx.scope;
  const attrs=binding(s,"InlineAttr","enum").owner;
  const inst=binding(s,"InstanceKind","enum").owner;
  const ty=binding(s,"TyCtxt","struct").owner.parent?.();
  need(attrs.id==="rustc_attr_ir::data_structures"&&inst.id==="rustc_middle::ty::instance"&&
    binding(s,"ShimKind","enum").owner===inst&&ty?.id==="rustc_middle::ty","codegen query types");
  signature(inst,`pub enum InstanceKind<'tcx> {
    Item(DefId),
    Intrinsic(DefId),
    LlvmIntrinsic(DefId),
    Virtual(DefId, usize),

    Shim(ShimKind<'tcx>),
}`);
  signature(inst,`pub enum ShimKind<'tcx> {
    VTable(DefId),
    Reify(DefId, Option<ReifyReason>),
    FnPtr(DefId, Ty<'tcx>),
    ClosureOnce { call_once: DefId, closure: DefId, track_caller: bool },
    ConstructCoroutineInClosure {
        coroutine_closure_def_id: DefId,
        receiver_by_ref: bool,
    },
    ThreadLocal(DefId),
    FutureDropPoll(DefId, Ty<'tcx>, Ty<'tcx>),
    DropGlue(DefId, Option<Ty<'tcx>>),
    Clone(DefId, Ty<'tcx>),
    FnAddrAsPtr(DefId, Ty<'tcx>),
    FnPtrFromPtr(DefId, Ty<'tcx>),
    FnStaticInstance(DefId, Ty<'tcx>),
    FnStaticAsPtr(DefId, Ty<'tcx>),
    AsyncDropGlueCtor(DefId, Ty<'tcx>),
    AsyncDropGlue(DefId, Ty<'tcx>),
}`);
  same(inst,"DefId",binding(s,"DefId","struct"));
  inputMethod(ctx,inst,"impl<'tcx> InstanceKind<'tcx>","fn def_id(self)->DefId");
  signature(ty.parent?.()?.child("queries"),"query codegen_fn_attrs(def_id:DefId)->&'tcx CodegenFnAttrs");
  signature(attrs,"pub enum InlineAttr{None,Hint,Always,Never,Force{attr_span:Span,reason:Option<Symbol>,},}");
  signature(attrs,"pub enum RtsanSetting{Nonblocking,Blocking,#[default] Caller,}");
  need(s.find(["Cow"])?.owner.id==="alloc::borrow","borrowed attributes");
  const sanitizers=binding(s,"SanitizerSet","struct").owner;
  need(sanitizers.id==="rustc_structures::sanitizer_set"&&ctx.load(sanitizers)?.includes("export class SanitizerSet extends FlagSet16<SanitizerSet>"),
    "translated sanitizer storage");
  const flags=binding(s,"CodegenFnAttrFlags","struct").flags;
  need(flags?.contains&&flags.iterable&&flags.values.size===bits.length&&bits.every(([k,b])=>flags.values.get(k)==="1 << "+b),
    "verified flag constants and contains");
  const path=["bitflags","bitflags"],pkg=flagIterator(s,path);
  flagDebug(s,["rustc_data_structures","external_bitflags_debug"],"CodegenFnAttrFlags",pkg);
  const traits=s.macro(path)?.owner.child("traits")?.packageTokens?.();
  for(const body of [
    "fn remove(&mut self,other:Self) where Self:Sized,{*self=Self::from_bits_retain(self.bits()).difference(other);}",
    "fn difference(self,other:Self)->Self{Self::from_bits_retain(self.bits()&!other.bits())}",
  ]){
    const tokens=rustTokens(body);
    need(traits?.some((word,i)=>word===tokens[0]&&tokens.every((t,j)=>traits[i+j]===t)),"flag removal");
  }
  const plan=new TraitProjections(ctx),raw=find(s,"rustc_attr_ir::Attribute"),kind=find(s,"rustc_attr_ir::AttributeKind");
  const {spec}=plan.importedEnum(raw,kind,binding(raw.owner,"Span","struct"));
  const force=plan.lookup(binding(s,"InlineAttr","enum")).model?.members.get("Force");
  need(force?.fields?.join()==="attr_span,reason","inline attribute representation");
  plan.publish();
  const imports=new Map(d.uses.map(u=>[u.local,u.path]));
  const type=(k:string,unit=false)=>JSON.stringify(ctx.typeImport(s,imports.get(k)??k.split("::"),!unit));
  ctx.provide(s,"api",`import type {CodegenFnAttrs} from "./${basename(s.file,'.rs')}"
import {Linkage} from ${type("Linkage",true)}
import {OptimizeAttr} from ${type("OptimizeAttr",true)}
import {RtsanSetting} from ${type("RtsanSetting",true)}
import {SanitizerSet} from "${ctx.relative(sanitizers)}"
import type {DefId} from ${type("DefId")}
import type {Symbol} from ${type("Symbol")}
import {InlineAttr} from "${spec}"
export {InlineAttr}
import type {Align} from ${type("Align")}
import type {Visibility} from ${type("Visibility")}
import type {InstrumentFnAttr} from ${type("InstrumentFnAttr",true)}
import type {InstructionSetAttr} from ${type("InstructionSetAttr",true)}
import type {Ty} from ${type("crate::ty::Ty")}
import type {ReifyReason} from ${type("crate::ty::ReifyReason",true)}
import {type fmt,Ok} from "@rc2ts/compat"
export {Linkage,OptimizeAttr,RtsanSetting,SanitizerSet,type DefId,type Symbol,type Align,type Visibility,type InstrumentFnAttr,type InstructionSetAttr}
${cowRuntime(keys,bits.map(([k,i])=>[2**i,k]))}`);
  return ctx.relative(s,"api");
}
