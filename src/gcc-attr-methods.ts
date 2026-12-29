// Select provider contracts from the resolved imports, then bind local
// names, method identities and feature converters at their use sites.
import {read} from "./choice-head";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import type {RecordIndex,RecordScope} from "./record-index";
import type {Directives} from "./use";
import type {Row} from "./item-syntax";
import {same} from "./query-contract";
import {attrInputs,calleeInputs} from "./gcc-attr-inputs";

function imports(s:RecordScope,d:Directives,paths:string[]){
  const expected=new Set(paths);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.glob&&u.local===u.path.at(-1)&&expected.delete(path),"backend attribute import "+path);
    if(["crate::base","crate::attributes","rustc_middle::ty"].includes(path))continue;
    const b=s.find(u.path);need(b&&b.name===u.local,"unresolved "+path);same(s,u.local,b);
  }
  need(!expected.size,"incomplete attribute inputs");
}

export function backendAttributes(tokens:Row,get:()=>RecordIndex,master:boolean){
  if(!master||!["const_fn_def","is_mir_available","CodegenFnAttrFlags","FnAttribute"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
fn @recursively_inline < 'gcc, 'tcx > (cx: & CodegenCx < 'gcc, 'tcx >, @instance: ty::Instance < 'tcx >,) -> bool {if ! cx.tcx.is_mir_available (@instance.def_id ()) {return true;}
let @body = cx.tcx.optimized_mir (@instance.def_id ());
for @block in @body.basic_blocks.iter () {let TerminatorKind::Call {ref func,..}
= @block.terminator.kind else {continue};
let Some ((def, _args)) = func.const_fn_def () else {continue};
if matches ! (cx.tcx.codegen_fn_attrs (def).inline, InlineAttr::Always | InlineAttr::Force {..}) {return true;}}
false}
#[inline] fn @inline_attr < 'gcc, 'tcx > (cx: & CodegenCx < 'gcc, 'tcx >, inline: InlineAttr, @instance: ty::Instance < 'tcx >,) -> Option < FnAttribute < 'gcc > > {match inline {InlineAttr::Always => {if @recursively_inline (cx, @instance) {Some (FnAttribute::Inline)}
else {Some (FnAttribute::AlwaysInline)}}
InlineAttr::Hint => Some (FnAttribute::Inline), InlineAttr::Force {..}
=> Some (FnAttribute::AlwaysInline), InlineAttr::Never => {if cx.sess ().target.arch != Arch::AmdGpu {Some (FnAttribute::NoInline)}
else {None}}
InlineAttr::None => None,}}
fn @is_x86_interrupt < 'tcx > (@fn_abi: Option < & FnAbi < 'tcx, ty::Ty < 'tcx > > >) -> bool {matches ! (@fn_abi, Some (@fn_abi) if matches ! (@fn_abi.conv, CanonAbi::Interrupt (InterruptKind::X86)))}
pub fn @from_fn_attrs < 'gcc, 'tcx > (cx: & CodegenCx < 'gcc, 'tcx >, #[cfg_attr (not (feature = "master"), expect (unused_variables))] func: Function < 'gcc >, @instance: ty::Instance < 'tcx >, #[cfg_attr (not (feature = "master"), expect (unused_variables))] @fn_abi: Option < & FnAbi < 'tcx, ty::Ty < 'tcx > >, >,) {let @codegen_fn_attrs = cx.tcx.codegen_instance_attrs (@instance.def);
{let inline = if @codegen_fn_attrs.flags.contains (CodegenFnAttrFlags::NAKED) {InlineAttr::Never}
else if @codegen_fn_attrs.inline == InlineAttr::None && @instance.def.requires_inline (cx.tcx) {InlineAttr::Hint}
else {@codegen_fn_attrs.inline};
let inline = match inline {InlineAttr::Always | InlineAttr::Hint | InlineAttr::Force {..}
if @codegen_fn_attrs.linkage.is_some_and (base::@linkage_needs_weak_attribute) => {InlineAttr::None}
inline => inline,};
if let Some (@attr) = @inline_attr (cx, inline, @instance) {if let FnAttribute::AlwaysInline = @attr {func.add_attribute (FnAttribute::Inline);}
func.add_attribute (@attr);}
if @codegen_fn_attrs.flags.contains (CodegenFnAttrFlags::COLD) {func.add_attribute (FnAttribute::Cold);}
if @codegen_fn_attrs.flags.contains (CodegenFnAttrFlags::FFI_PURE) {func.add_attribute (FnAttribute::Pure);}
if @codegen_fn_attrs.flags.contains (CodegenFnAttrFlags::FFI_CONST) {func.add_attribute (FnAttribute::Const);}}
if cx.sess ().target.arch == Arch::AArch64 {let @extensions = @codegen_fn_attrs.target_features.iter ().filter_map (| feature | @to_gcc_aarch64_extension (feature.name.as_str ())).map (| extension | format ! ("+{extension}")).collect::< Vec < _ > > ().join (",");
if ! @extensions.is_empty () {func.add_attribute (FnAttribute::Target (& @extensions));}
return;}
let @x86_interrupt = @is_x86_interrupt (@fn_abi);
let mut @function_features: Vec < & str > = cx.tcx.sess.backend_target_features.iter ().map (| s | s.as_str ()).collect ();
@function_features.extend (@codegen_fn_attrs.target_features.iter ().map (| features | features.name.as_str ()).flat_map (| feat | @to_gcc_features (& cx.tcx.sess.target, feat).into_iter ()).chain (@codegen_fn_attrs.instruction_set.iter ().map (| x | match * x {InstructionSetAttr::ArmA32 => "-thumb-mode", InstructionSetAttr::ArmT32 => "thumb-mode",})),);
if @x86_interrupt {@function_features.push ("general-regs-only");}
let @target_features = @function_features.iter ().filter_map (| feature | @to_gcc_target_attribute_feature (feature)).collect::< Vec < _ > > ().join (",");
if ! @target_features.is_empty () {#[cfg (feature = "master")] match cx.sess ().target.arch {Arch::X86 | Arch::X86_64 | Arch::PowerPC => {func.add_attribute (FnAttribute::Target (& @target_features))}
_ => (),}}}
`)}));
  const ctx=get();
  const keys=[a.to_gcc_features[0],a.to_gcc_aarch64_extension[0],a.to_gcc_target_attribute_feature[0]];
  imports(ctx.scope,d,[
    "gccjit::FnAttribute",
    "gccjit::Function",
    "rustc_abi::CanonAbi",
    "rustc_abi::InterruptKind",
    "rustc_attr_ir::InlineAttr",
    "rustc_attr_ir::InstructionSetAttr",
    "rustc_middle::middle::codegen_fn_attrs::CodegenFnAttrFlags",
    "rustc_middle::mir::TerminatorKind",
    "rustc_middle::ty",
    "rustc_target::callconv::FnAbi",
    "rustc_target::spec::Arch",
    "crate::base",
    "crate::context::CodegenCx",
    ...keys.map(k=>"crate::gcc_util::"+k)
  ]);
  const {target,fn,abi,api,features,base,interrupt}=attrInputs(ctx,keys,"base::"+a.linkage_needs_weak_attribute[0]);
  return emit`import {FnAttribute, type Function} from "${fn}";
import {CanonAbi, InterruptKind} from "${abi}";
import {InlineAttr, InstructionSetAttr, CodegenFnAttrFlags, TerminatorKind, type Instance, type FnAbi, type CodegenCx} from "${api}";
import {Arch} from "${target}";
import * as base from "${base}";
import {@to_gcc_aarch64_extension,@to_gcc_features,@to_gcc_target_attribute_feature} from "${features}";

${notes(0,"fn","recursively_inline")}function @recursively_inline<gcc,tcx>(cx:CodegenCx<gcc,tcx>, @instance:Instance<tcx>):boolean {
${notes(4,"if","!","cx")}    if (!cx.tcx.is_mir_available(@instance.def_id())) {
        return true;
    }
${notes(4,"let","body")}    let @body = cx.tcx.optimized_mir(@instance.def_id());
    for (let @block of @body.basic_blocks.iter()) {
${notes(8,"let","TerminatorKind")}        let kind=@block.terminator.kind;
        if (kind.tag !== TerminatorKind.Call) continue;
        let pair=kind.func.const_fn_def();
        if (pair===null) continue;
        let [def,_args]=pair;
${notes(8,"if","matches")}        let @attr=cx.tcx.codegen_fn_attrs(def).inline;
        if (@attr===InlineAttr.Always || typeof @attr==="object") {
            return true;
        }
    }
    return false;
}

${notes(0,"fn","inline_attr")}function @inline_attr<gcc,tcx>(cx:CodegenCx<gcc,tcx>, inline:InlineAttr, @instance:Instance<tcx>):FnAttribute<gcc>|null{
    switch (inline) {
        case InlineAttr.Always:
${notes(12,"if","recursively_inline")}            if (@recursively_inline(cx,@instance)) return FnAttribute.Inline;
            return FnAttribute.AlwaysInline;
        case InlineAttr.Hint:return FnAttribute.Inline;
        case InlineAttr.Never:
            if (cx.sess().target.arch!==Arch.AmdGpu) return FnAttribute.NoInline;
            return null;
        case InlineAttr.None:return null;
        default:return FnAttribute.AlwaysInline;
    }
}

${notes(0,"fn","is_x86_interrupt")}function @is_x86_interrupt<gcc,tcx>(@fn_abi:FnAbi<gcc,tcx>|null):boolean{
    if(@fn_abi===null)return false;
    const conv=@fn_abi.conv;
    if(typeof conv==="number")return false;
    return conv.tag===${interrupt} && conv.v0===InterruptKind.X86;
}

${notes(0,"pub","fn")}export function @from_fn_attrs<gcc,tcx>(cx:CodegenCx<gcc,tcx>,func:Function<gcc>,@instance:Instance<tcx>,@fn_abi:FnAbi<gcc,tcx>|null){
    let @codegen_fn_attrs=cx.tcx.codegen_instance_attrs(@instance.def);
    {
        let inline=@codegen_fn_attrs.flags.contains(CodegenFnAttrFlags.NAKED) ? InlineAttr.Never :
            @codegen_fn_attrs.inline===InlineAttr.None && @instance.def.requires_inline(cx.tcx) ? InlineAttr.Hint : @codegen_fn_attrs.inline;
${notes(8,"let","inline","=","match")}        if ((inline===InlineAttr.Always || inline===InlineAttr.Hint || typeof inline==="object") &&
            @codegen_fn_attrs.linkage!==null && base.@linkage_needs_weak_attribute(@codegen_fn_attrs.linkage)) {
            inline=InlineAttr.None;
        }
        let @attr=@inline_attr(cx,inline,@instance);
        if(@attr!==null){
            if(@attr.tag==="AlwaysInline")func.add_attribute(FnAttribute.Inline);
            func.add_attribute(@attr);
        }
        if(@codegen_fn_attrs.flags.contains(CodegenFnAttrFlags.COLD))func.add_attribute(FnAttribute.Cold);
        if(@codegen_fn_attrs.flags.contains(CodegenFnAttrFlags.FFI_PURE))func.add_attribute(FnAttribute.Pure);
        if(@codegen_fn_attrs.flags.contains(CodegenFnAttrFlags.FFI_CONST))func.add_attribute(FnAttribute.Const);
    }
    if(cx.sess().target.arch===Arch.AArch64){
        let @extensions=@codegen_fn_attrs.target_features.flatMap(feature=>{
            let extension=@to_gcc_aarch64_extension(feature.name.as_str());
            return extension===null?[]:["+"+extension];
        }).join(",");
        if(@extensions.length!==0)func.add_attribute(FnAttribute.Target(@extensions));
        return;
    }
    let @x86_interrupt=@is_x86_interrupt(@fn_abi);
    let @function_features=cx.tcx.sess.backend_target_features.slice();
    for(let features of @codegen_fn_attrs.target_features){
        let feat=features.name.as_str();
        for(let f of @to_gcc_features(cx.tcx.sess.target,feat)) @function_features.push(f);
    }
    let instruction=@codegen_fn_attrs.instruction_set;
${notes(4,"InstructionSetAttr","::","ArmT32")}    if(instruction!==null)@function_features.push(instruction===InstructionSetAttr.ArmA32?"-thumb-mode":"thumb-mode");
${notes(4,"function_features",".","push")}    if(@x86_interrupt)@function_features.push("general-regs-only");
    let @target_features=@function_features.flatMap(feature=>@to_gcc_target_attribute_feature(feature)??[]).join(",");
    if(@target_features.length!==0){
        switch(cx.sess().target.arch){
            case Arch.X86:case Arch.X86_64:case Arch.PowerPC:
                func.add_attribute(FnAttribute.Target(@target_features));
        }
    }
}
`+notes(0);
}

export function backendCallee(tokens:Row,get:()=>RecordIndex,master:boolean,compat:string){
  if(!master||!["non_erasable_generics","has_infer","function_instances","share_generics","fn_abi_of_instance"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
pub fn @get_fn < 'gcc, 'tcx > (cx: & CodegenCx < 'gcc, 'tcx >, @instance: Instance < 'tcx >) -> Function < 'gcc > {assert ! (! @instance.args.has_infer ());
assert ! (! @instance.args.has_escaping_bound_vars ());
let @sym = cx.symbol_name (@instance);
if let Some (& @func) = cx.function_instances.borrow ().get (& @instance) {return @func;}
let @fn_abi = cx.fn_abi_of_instance (@instance, ty::List::empty ());
let @func = if let Some (_func) = cx.get_declared_value (@sym) {unreachable ! ();}
else {cx.linkage.set (FunctionType::Extern);
let @func = cx.declare_fn (@sym, @fn_abi);
attributes::@from_fn_attrs (cx, @func, @instance, Some (@fn_abi));
{let @instance_def_id = @instance.def_id ();
let @is_generic = @instance.args.non_erasable_generics ().next ().is_some ();
let @is_hidden = if @is_generic {if ! (cx.tcx.sess.opts.share_generics () || cx.tcx.codegen_instance_attrs (@instance.def).inline == rustc_attr_ir::InlineAttr::Never) {true}
else if let Some (@instance_def_id) = @instance_def_id.as_local () {cx.tcx.is_unreachable_local_definition (@instance_def_id) || ! cx.tcx.local_crate_exports_generics ()}
else {@instance.upstream_monomorphization (cx.tcx).is_none () && ! cx.tcx.local_crate_exports_generics ()}}
else {cx.tcx.is_codegened_item (@instance_def_id) && (! @instance_def_id.is_local () || ! cx.tcx.is_reachable_non_generic (@instance_def_id))};
if @is_hidden {@func.add_attribute (FnAttribute::Visibility (Visibility::Hidden));}}
@func};
cx.function_instances.borrow_mut ().insert (@instance, @func);
@func}
`)}));
  const ctx=get();
  imports(ctx.scope,d,["gccjit::FnAttribute","gccjit::Visibility","gccjit::Function","gccjit::FunctionType",
    "rustc_middle::ty::layout::FnAbiOf","rustc_middle::ty","rustc_middle::ty::Instance","rustc_middle::ty::TypeVisitableExt",
    "crate::attributes","crate::context::CodegenCx"]);
  const {fn,api,attrs}=calleeInputs(ctx,a.from_fn_attrs[0]);
  return emit`import {FnAttribute,Visibility,type Function,FunctionType} from "${fn}";
import {InlineAttr, type Instance, type CodegenCx, List} from "${api}";
import * as attributes from "${attrs}";
import {assert,unreachable} from "${compat}";

${notes(0,"pub","fn")}export function @get_fn<gcc,tcx>(cx:CodegenCx<gcc,tcx>,@instance: Instance<tcx>):Function<gcc>{
    assert(!@instance.args.has_infer());
    assert(!@instance.args.has_escaping_bound_vars());
    let @sym=cx.symbol_name(@instance);
    let cached=cx.function_instances.borrow().get(@instance);
    if(cached!==undefined)return cached;
    let @fn_abi=cx.fn_abi_of_instance(@instance,List.empty());
${notes(4,"unreachable","!")}    if(cx.get_declared_value(@sym)!==null)unreachable();
${notes(4,"cx",".","linkage")}    cx.linkage.set(FunctionType.Extern);
    let @func=cx.declare_fn(@sym,@fn_abi);
    attributes.@from_fn_attrs(cx,@func,@instance,@fn_abi);
    {
        let @instance_def_id=@instance.def_id();
${notes(8,"let","is_generic")}        let @is_generic=@instance.args.non_erasable_generics().next()!==null;
        let @is_hidden:boolean;
        if(@is_generic){
${notes(12,"if","!")}            if(!(cx.tcx.sess.opts.share_generics() || cx.tcx.codegen_instance_attrs(@instance.def).inline===InlineAttr.Never)){
${notes(16,"true")}                @is_hidden=true;
            }else{
                let local=@instance_def_id.as_local();
                if(local!==null){
${notes(20,"cx",".","tcx",".","is_unreachable_local_definition")}                    @is_hidden=cx.tcx.is_unreachable_local_definition(local) || !cx.tcx.local_crate_exports_generics();
                }else{
${notes(20,"instance",".","upstream_monomorphization")}                    @is_hidden=@instance.upstream_monomorphization(cx.tcx)===null && !cx.tcx.local_crate_exports_generics();
                }
            }
        }else{
${notes(12,"cx",".","tcx",".","is_codegened_item")}            @is_hidden=cx.tcx.is_codegened_item(@instance_def_id) &&
                (!@instance_def_id.is_local() || !cx.tcx.is_reachable_non_generic(@instance_def_id));
        }
        if(@is_hidden)@func.add_attribute(FnAttribute.Visibility(Visibility.Hidden));
    }
    cx.function_instances.borrow_mut().insert(@instance,@func);
    return @func;
}
`+notes(0);
}
