import {inside,read} from "./choice-head";
import {codegenAttributeInputs} from "./codegen-attribute-inputs";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {recordFields,variants,memberName} from "./record-fields";
import {declaration} from "./record-index";
import {resolutionData} from "./resolution-data";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

const header=`use std::borrow::Cow;
use rustc_abi::Align;
use rustc_attr_ir::{
    InlineAttr, InstructionSetAttr, InstrumentFnAttr, Linkage, OptimizeAttr, RtsanSetting,
};
use rustc_hir::def_id::DefId;
use rustc_macros::{StableHash, TyDecodable, TyEncodable};
use rustc_span::Symbol;
use rustc_target::spec::SanitizerSet;
use crate::mono::Visibility;
use crate::ty::{InstanceKind, ShimKind, TyCtxt};`;

function grammar(t:Row){
  const a=read(t,`impl<'tcx> TyCtxt<'tcx> {
    pub fn codegen_instance_attrs(
        self,
        @instance_kind: InstanceKind<'_>,
    ) -> Cow<'tcx, CodegenFnAttrs> {
        let mut @attrs = Cow::Borrowed(self.codegen_fn_attrs(@instance_kind.def_id()));
        if !matches!(@instance_kind, InstanceKind::Item(_)) {
            if @attrs.flags.contains(CodegenFnAttrFlags::NAKED) {
                @attrs.to_mut().flags.remove(CodegenFnAttrFlags::NAKED);
            }
        }
        if let InstanceKind::Shim(ShimKind::Reify(_, _)) = @instance_kind
            && @attrs.flags.contains(CodegenFnAttrFlags::TRACK_CALLER)
        {
            if @attrs.flags.contains(CodegenFnAttrFlags::RUSTC_STD_INTERNAL_SYMBOL) {
                @attrs.to_mut().flags.remove(CodegenFnAttrFlags::RUSTC_STD_INTERNAL_SYMBOL);
            }
            if @attrs.flags.contains(CodegenFnAttrFlags::EXTERNALLY_IMPLEMENTABLE_ITEM) {
                @attrs.to_mut().flags.remove(CodegenFnAttrFlags::EXTERNALLY_IMPLEMENTABLE_ITEM);
            }
            if @attrs.symbol_name.is_some() {
                @attrs.to_mut().symbol_name = None;
            }
        }
        if let InstanceKind::Shim(ShimKind::ClosureOnce {
            call_once: _,
            closure,
            track_caller: _,
        }) = @instance_kind
        {
            let @closure_attrs = self.codegen_fn_attrs(closure);
            @attrs.to_mut().optimize = @closure_attrs.optimize;
        }
        @attrs
    }
}
#[derive(Clone, TyEncodable, TyDecodable, StableHash, Debug)]
pub struct CodegenFnAttrs @@fields
#[derive(Copy, Clone, Debug, TyEncodable, TyDecodable, StableHash, PartialEq, Eq)]
pub enum TargetFeatureKind @@choices
#[derive(Copy, Clone, Debug, Eq, PartialEq, TyEncodable, TyDecodable, StableHash)]
pub struct TargetFeature {
    pub name: Symbol,
    pub kind: TargetFeatureKind,
}
#[derive(Copy, Clone, Debug, TyEncodable, TyDecodable, StableHash)]
pub struct PatchableFunctionEntry {
    prefix: Option<u8>,
    entry: Option<u8>,
    section: Option<Symbol>,
}
impl PatchableFunctionEntry {
    pub fn from_prefix_entry_and_section(
        prefix: Option<u8>,
        entry: Option<u8>,
        section: Option<Symbol>,
    ) -> Self {
        Self { prefix, entry, section }
    }
    pub fn from_prefix_and_entry(prefix: u8, entry: u8) -> Self {
        Self { prefix: Some(prefix), entry: Some(entry), section: None }
    }
    pub fn prefix(&self) -> Option<u8> {
        self.prefix
    }
    pub fn entry(&self) -> Option<u8> {
        self.entry
    }
    pub fn section(&self) -> Option<Symbol> {
        self.section
    }
}
#[derive(Clone, Copy, PartialEq, Eq, TyEncodable, TyDecodable, StableHash)]
pub struct CodegenFnAttrFlags(u32);
bitflags::bitflags! {
    impl CodegenFnAttrFlags: u32 @@bits
}
rustc_data_structures::external_bitflags_debug! { CodegenFnAttrFlags }
impl CodegenFnAttrs {
    pub const EMPTY: &'static Self = &Self::new();
    pub const fn new() -> CodegenFnAttrs {
        CodegenFnAttrs {
            flags: CodegenFnAttrFlags::empty(),
            inline: InlineAttr::None,
            optimize: OptimizeAttr::Default,
            symbol_name: None,
            link_ordinal: None,
            target_features: vec![],
            foreign_item_symbol_alias: None,
            safe_target_features: false,
            linkage: None,
            import_linkage: None,
            link_section: None,
            sanitizers: SanitizerFnAttrs::default(),
            instruction_set: None,
            alignment: None,
            patchable_function_entry: None,
            objc_class: None,
            objc_selector: None,
            instrument_fn: None,
        }
    }
    pub fn contains_extern_indicator(&self) -> bool {
        if self.flags.contains(CodegenFnAttrFlags::FOREIGN_ITEM) {
            return false;
        }
        self.flags.contains(CodegenFnAttrFlags::RUSTC_STD_INTERNAL_SYMBOL)
            || self.flags.contains(CodegenFnAttrFlags::EXTERNALLY_IMPLEMENTABLE_ITEM)
            || self.flags.contains(CodegenFnAttrFlags::OFFLOAD_KERNEL)
            || self.symbol_name.is_some()
            || match self.linkage {
                None | Some(Linkage::Internal) => false,
                Some(_) => true,
            }
    }
    pub fn body_determines_unwinding(&self) -> bool {
        if self.flags.contains(CodegenFnAttrFlags::EXTERNALLY_IMPLEMENTABLE_ITEM) {
            return false;
        }
        if self.flags.contains(CodegenFnAttrFlags::NAKED) {
            return false;
        }
        match self.linkage {
            None | Some(Linkage::Internal) => true,
            _ => false,
        }
    }
}
#[derive(Clone, Copy, Debug, StableHash, TyEncodable, TyDecodable, Eq, PartialEq)]
pub struct SanitizerFnAttrs {
    pub disabled: SanitizerSet,
    pub rtsan_setting: RtsanSetting,
}
const impl Default for SanitizerFnAttrs {
    fn default() -> Self {
        Self { disabled: SanitizerSet::empty(), rtsan_setting: RtsanSetting::default() }
    }
}`);
  const bits:[string,number][]=[];
  const flags=inside(a.bits);
  for(let i=0;i<flags.length;){
    const end=flags.indexOf(";",i);
    need(end>i,"terminated bitflag");
    const {name,shift}=read(flags.slice(i,end),"const @name=1 << @@shift");
    need(/^(?:0|[1-9]\d?)$/.test(shift[0])&&Number(shift[0])<32&&/^[A-Z][A-Z0-9_]*$/.test(name[0]),"u32 bit flag");
    bits.push([name[0],Number(shift[0])]);
    i=end+1;
  }
  const names=bits.map(([k])=>k);
  distinct(names);need(new Set(bits.map(([,v])=>v)).size===bits.length,"unique flag positions");
  for(const k of ["NAKED","TRACK_CALLER","RUSTC_STD_INTERNAL_SYMBOL","EXTERNALLY_IMPLEMENTABLE_ITEM","FOREIGN_ITEM","OFFLOAD_KERNEL"])
    need(names.includes(k),"missing referenced bitflag "+k);
  distinct([a.attrs[0],a.instance_kind[0],a.closure_attrs[0],"closure","self","Cow","InstanceKind","ShimKind","CodegenFnAttrFlags","None"]);
  // Verify Clone's mutable members before generating the value-copy adapter.
  read(a.fields,`{
    pub flags: CodegenFnAttrFlags,
    pub inline: InlineAttr,
    pub optimize: OptimizeAttr,
    pub symbol_name: Option<Symbol>,
    pub foreign_item_symbol_alias: Option<(DefId, Linkage, Visibility)>,
    pub link_ordinal: Option<u16>,
    pub target_features: Vec<TargetFeature>,
    pub safe_target_features: bool,
    pub linkage: Option<Linkage>,
    pub import_linkage: Option<Linkage>,
    pub link_section: Option<Symbol>,
    pub sanitizers: SanitizerFnAttrs,
    pub instruction_set: Option<InstructionSetAttr>,
    pub alignment: Option<Align>,
    pub patchable_function_entry: Option<PatchableFunctionEntry>,
    pub objc_class: Option<Symbol>,
    pub objc_selector: Option<Symbol>,
    pub instrument_fn: Option<InstrumentFnAttr>,
}`);
  const keys=[...recordFields(inside(a.fields)).keys()];
  const choices=[...variants(inside(a.choices)).values()].map(v=>{
    need(!v.tuple&&!v.fields,"unit feature source");
    return "    "+memberName(v.name);
  });
  return {a,bits,keys,choices};
}

export function codegenAttributeSyntax(tokens:Row){
  const {d,notes,emit,a,bits,keys,choices}=visitorSource(tokens,grammar);
  const expected=visitorSource(rustTokens(header),()=>({a:{}})).d;
  need(!d.modules.length&&d.uses.length===expected.uses.length&&d.uses.every(u=>
    !u.vis&&!u.extern&&!u.glob&&expected.uses.some(v=>v.local===u.local&&v.path.join("::")===u.path.join("::"))),
    "codegen attribute imports");
  distinct(d.uses.map(u=>u.local));
  const known=new Set([...d.uses.map(u=>u.local),"Option","Vec","bool","u16","u8","CodegenFnAttrFlags","PatchableFunctionEntry","TargetFeature","SanitizerFnAttrs"]);
  return {d,bits,keys,render(api:string){
    const fields=resolutionData(declaration(["pub","struct","CodegenFnAttrs",...a.fields]),known);
    const record=()=>{
      const lines=fields.split("\n");
      return notes(0,"struct","CodegenFnAttrs")+[lines[0],...keys.map((k,i)=>notes(4,"pub",k)+lines[i+1]),"}"].join("\n");
    };
    const constants=()=>bits.map(([k,i])=>notes(4,"const",k)+"    static get "+k+"(){return "+(i===31?"(1 << 31)>>>0":"1 << "+i)+"}").join("\n");
    return emit`import {Cow,Align,InlineAttr,InstructionSetAttr,InstrumentFnAttr,Linkage,OptimizeAttr,RtsanSetting,DefId,Symbol,SanitizerSet,Visibility,InstanceKind,ShimKind,TyCtxt as Context,Option,Vec,bool,u8,u16,None,Some,Fields,Flags} from ${JSON.stringify(api)}
${notes(0,"impl","<")}export const TyCtxt={
codegen_instance_attrs(self:Context,@instance_kind:InstanceKind):Cow<CodegenFnAttrs>{
${notes(4,"let","mut")}    let @attrs=Cow.Borrowed(self.codegen_fn_attrs(@instance_kind.def_id()))
${notes(4,"if","!")}    if(@instance_kind.tag!==InstanceKind.Item){
        if(@attrs.flags.contains(CodegenFnAttrFlags.NAKED)){
            @attrs.to_mut().flags.remove(CodegenFnAttrFlags.NAKED)
        }
    }
${notes(4,"if","let")}    if(@instance_kind.tag===InstanceKind.Shim&&"shim" in @instance_kind&&@instance_kind.shim.tag===ShimKind.Reify
        &&@attrs.flags.contains(CodegenFnAttrFlags.TRACK_CALLER)){
        if(@attrs.flags.contains(CodegenFnAttrFlags.RUSTC_STD_INTERNAL_SYMBOL)){
            @attrs.to_mut().flags.remove(CodegenFnAttrFlags.RUSTC_STD_INTERNAL_SYMBOL)
        }
        if(@attrs.flags.contains(CodegenFnAttrFlags.EXTERNALLY_IMPLEMENTABLE_ITEM)){
            @attrs.to_mut().flags.remove(CodegenFnAttrFlags.EXTERNALLY_IMPLEMENTABLE_ITEM)
        }
        if(@attrs.symbol_name!==None){
            @attrs.to_mut().symbol_name=None
        }
    }
${notes(4,"if","let")}    if(@instance_kind.tag===InstanceKind.Shim&&"shim" in @instance_kind&&@instance_kind.shim.tag===ShimKind.ClosureOnce&&"closure" in @instance_kind.shim){
        const closure=@instance_kind.shim.closure
        const @closure_attrs=self.codegen_fn_attrs(closure)
        @attrs.to_mut().optimize=@closure_attrs.optimize
    }
    return @attrs
}}
${record()}
${notes(0,"enum","TargetFeatureKind")}export enum TargetFeatureKind{
${choices.join(",\n")}
}
${notes(0,"struct","TargetFeature")}export interface TargetFeature{
    name:Symbol
    kind:TargetFeatureKind
}
${notes(0,"struct","PatchableFunctionEntry")}export class PatchableFunctionEntry{
    constructor(private readonly _prefix:Option<u8>,private readonly _entry:Option<u8>,private readonly _section:Option<Symbol>){}
    static from_prefix_entry_and_section(prefix:Option<u8>,entry:Option<u8>,section:Option<Symbol>){
        return new PatchableFunctionEntry(prefix,entry,section)
    }
    static from_prefix_and_entry(prefix:u8,entry:u8){
        return new PatchableFunctionEntry(Some(prefix),Some(entry),None)
    }
    prefix():Option<u8>{return this._prefix}
    entry():Option<u8>{return this._entry}
    section():Option<Symbol>{return this._section}
}
${notes(0,"struct","CodegenFnAttrFlags")}export class CodegenFnAttrFlags extends Flags{
${constants()}
    clone(){return new CodegenFnAttrFlags(this.bits())}
    static empty(){return new CodegenFnAttrFlags(0)}
}
${notes(0,"impl","CodegenFnAttrs")}export class CodegenFnAttrs extends Fields{
    clone(){return new CodegenFnAttrs(this.cloned())}
    static get EMPTY(){return CodegenFnAttrs.new()}
    static new():CodegenFnAttrs{
        return new CodegenFnAttrs({
            flags:CodegenFnAttrFlags.empty(),
            inline:InlineAttr.None,
            optimize:OptimizeAttr.Default,
            symbol_name:None,
            link_ordinal:None,
            target_features:[],
            foreign_item_symbol_alias:None,
            safe_target_features:false,
            linkage:None,
            import_linkage:None,
            link_section:None,
            sanitizers:SanitizerFnAttrs.default(),
            instruction_set:None,
            alignment:None,
            patchable_function_entry:None,
            objc_class:None,
            objc_selector:None,
            instrument_fn:None,
        })
    }
${notes(4,"fn","contains_extern_indicator")}    contains_extern_indicator():bool{
        if(this.flags.contains(CodegenFnAttrFlags.FOREIGN_ITEM)){
            return false
        }
        return this.flags.contains(CodegenFnAttrFlags.RUSTC_STD_INTERNAL_SYMBOL)
            ||this.flags.contains(CodegenFnAttrFlags.EXTERNALLY_IMPLEMENTABLE_ITEM)
${notes(12,"OFFLOAD_KERNEL")}            ||this.flags.contains(CodegenFnAttrFlags.OFFLOAD_KERNEL)
            ||this.symbol_name!==None
${notes(12,"None","|")}            ||this.linkage!==None&&this.linkage!==Linkage.Internal
    }
${notes(4,"fn","body_determines_unwinding")}    body_determines_unwinding():bool{
${notes(8,"if")}        if(this.flags.contains(CodegenFnAttrFlags.EXTERNALLY_IMPLEMENTABLE_ITEM)){
            return false
        }
${notes(8,"if")}        if(this.flags.contains(CodegenFnAttrFlags.NAKED)){
            return false
        }
${notes(8,"match")}        return this.linkage===None||this.linkage===Linkage.Internal
    }
}
${notes(0,"struct","SanitizerFnAttrs")}export class SanitizerFnAttrs{
    constructor(public disabled:SanitizerSet,public rtsan_setting:RtsanSetting){}
    clone(){return new SanitizerFnAttrs(this.disabled,this.rtsan_setting)}
    static default(){
        return new SanitizerFnAttrs(SanitizerSet.empty(),RtsanSetting.Caller)
    }
}
${notes(0)}`;
  }};
}

export function codegenAttributes(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["codegen_instance_attrs","bitflags","body_determines_unwinding","from_prefix_and_entry","external_bitflags_debug"].every(k=>tokens.includes(k)))return;
  const {d,keys,bits,render}=codegenAttributeSyntax(tokens);
  return render(codegenAttributeInputs(resolve.recordIndex(),d,keys,bits));
}
