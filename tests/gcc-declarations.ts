import {jitInterface} from "./gcc-fixture";
export const declarations={
    ...jitInterface,
    lib:jitInterface.lib+`
mod parameter;
pub use context::GlobalKind;
pub use function::{FunctionType,FnAttribute};
pub use lvalue::{VarAttribute,LValue,Visibility};`,
    parameter:`pub struct Parameter<'ctx>(&'ctx ());
impl<'ctx> ToRValue<'ctx> for Parameter<'ctx>{fn to_rvalue(&self)->RValue<'ctx>{unimplemented!()}}`,
    function:jitInterface.function+`
pub enum FunctionType { Exported, Internal, Extern, AlwaysInline, }
pub enum FnAttribute<'a> { Alias(&'a str), AlwaysInline, Inline, NoInline, Target(&'a str), Used, Visibility(Visibility), Cold, ReturnsTwice, Pure, Const, Weak, NonNull(Vec<std::ffi::c_int>), Section(&'a str), Retain, ArmCmseNonsecureCall, ArmCmseNonsecureEntry, ArmPcs(&'a str), AvrInterrupt, AvrNoblock, AvrSignal, GcnAmdGpuHsaKernel, Msp430Interrupt, NvptxKernel, RiscvInterrupt(&'a str), X86FastCall, X86Interrupt, X86MsAbi, X86Stdcall, X86SysvAbi, X86ThisCall, }
impl<'ctx> Function<'ctx>{
    pub fn new_local<S:AsRef<str>>(&self,loc:Option<Location<'ctx>>,ty:Type<'ctx>,name:S,)->LValue<'ctx> {unimplemented!()}
    pub fn set_indirect_return(&self) {unimplemented!()}
    pub fn set_named_return_value(&self,local:LValue<'ctx>) {unimplemented!()}
    pub fn add_attribute<'a>(&self,attribute:FnAttribute<'a>) {unimplemented!()}
}`,
    context:jitInterface.context+`
pub enum GlobalKind { Exported, Internal, Imported, }
impl<'ctx> Context<'ctx>{
    pub fn new_global<'a,S:AsRef<str>>(&self,loc:Option<Location<'a>>,kind:GlobalKind,ty:Type<'a>,name:S,)->LValue<'a> {unimplemented!()}
    pub fn new_type<'a,T:types::Typeable>(&'a self)->types::Type<'a> {unimplemented!()}
    pub fn new_function<'a,S:AsRef<str>>(&'a self,loc:Option<Location<'a>>,kind:FunctionType,return_ty:types::Type<'a>,params:&[Parameter<'a>],name:S,is_variadic:bool,)->Function<'a> {unimplemented!()}
    pub fn new_parameter<'a,S:AsRef<str>>(&'a self,loc:Option<Location<'a>>,ty:types::Type<'a>,name:S,)->Parameter<'a> {unimplemented!()}
}`,
    types:"#[derive(Copy,Clone,Eq,Hash,PartialEq)]"+jitInterface.types+`
impl<'ctx> Type<'ctx>{
    pub fn make_pointer(self)->Type<'ctx> {unimplemented!()}
}`,
    block:jitInterface.block+`
impl<'ctx> Block<'ctx>{
    pub fn add_eval<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,value:T) {unimplemented!()}
    pub fn end_with_void_return(&self,loc:Option<Location<'ctx>>) {unimplemented!()}
    pub fn end_with_return<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,ret:T) {unimplemented!()}
}`,
    lvalue:jitInterface.lvalue+`
pub enum VarAttribute<'a> { Alias(&'a str), Common, Retain, Section(&'a str), Used, Visibility(Visibility), Weak, }
pub enum Visibility { Default, Hidden, Internal, Protected, }
pub enum TlsModel { GlobalDynamic, LocalDynamic, InitialExec, LocalExec, None, }
impl<'ctx> LValue<'ctx>{
    pub fn set_tls_model(&self,model:TlsModel) {unimplemented!()}
    pub fn add_attribute(&self,attribute:VarAttribute) {unimplemented!()}
    pub fn get_address(&self,loc:Option<Location<'ctx>>)->RValue<'ctx> {unimplemented!()}
}`,
};
