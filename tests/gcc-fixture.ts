// Offline declarations only. Production reads gccjit from the lockfile registry.
export const jitInterface={
    lib:`mod block; mod asm; mod lvalue; mod context; mod function; mod types; mod rvalue;
pub use block::{BinaryOp, ComparisonOp, UnaryOp, Block};
pub use context::Context;
pub use function::Function;
pub use types::Type;
pub use rvalue::{RValue, ToRValue};`,
    types:`pub struct Type<'ctx>(&'ctx ());`,
    context:`pub struct Context<'ctx>(&'ctx ());
impl<'ctx> Context<'ctx>{
    pub fn get_builtin_function<'a,S:AsRef<str>>(&'a self,name:S)->Function<'a> {unimplemented!()}
    pub fn new_rvalue_zero<'a>(&'a self,ty:types::Type<'a>)->RValue<'a> {unimplemented!()}
    pub fn new_cast<'a,T:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,value:T,dest_type:types::Type<'a>,)->RValue<'a> {unimplemented!()}
    pub fn new_binary_op<'a,L:ToRValue<'a>,R:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:BinaryOp,ty:types::Type<'a>,left:L,right:R,)->RValue<'a> {unimplemented!()}
    pub fn new_unary_op<'a,T:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:UnaryOp,ty:types::Type<'a>,target:T,)->RValue<'a> {unimplemented!()}
    pub fn new_comparison<'a,L:ToRValue<'a>,R:ToRValue<'a>>(&'a self,loc:Option<Location<'a>>,op:ComparisonOp,left:L,right:R,)->RValue<'a> {unimplemented!()}
    pub fn new_call<'a>(&'a self,loc:Option<Location<'a>>,func:Function<'a>,args:&[RValue<'a>],)->RValue<'a> {unimplemented!()}
}`,
    function:`pub struct Function<'ctx>(&'ctx ());
impl<'ctx> Function<'ctx>{
    pub fn get_param(&self,idx:i32)->Parameter<'ctx> {unimplemented!()}
    pub fn new_block<S:AsRef<str>>(&self,name:S)->Block<'ctx> {unimplemented!()}
}`,
    rvalue:`pub struct RValue<'ctx>(&'ctx ());
pub trait ToRValue<'ctx>{fn to_rvalue(&self)->RValue<'ctx>;}
impl<'ctx> RValue<'ctx>{
    pub fn get_type(&self)->Type<'ctx> {unimplemented!()}
}`,
    asm:`pub struct ExtendedAsm<'ctx>(&'ctx ());
impl<'ctx> ExtendedAsm<'ctx>{
    pub fn add_output_operand(&self,asm_symbolic_name:Option<&str>,constraint:&str,dest:LValue<'ctx>,){unimplemented!()}
    pub fn add_input_operand(&self,asm_symbolic_name:Option<&str>,constraint:&str,src:RValue<'ctx>,){unimplemented!()}
    pub fn set_volatile_flag(&self,flag:bool){unimplemented!()}
    pub fn add_clobber(&self,victim:&str){unimplemented!()}
}`,
    lvalue:`pub struct LValue<'ctx>(&'ctx ());
impl<'ctx> ToRValue<'ctx> for LValue<'ctx>{fn to_rvalue(&self)->RValue<'ctx>{unimplemented!()}}`,
    block:`pub struct Block<'ctx>(&'ctx ());
pub enum BinaryOp { Plus, Minus, Mult, Divide, Modulo, BitwiseAnd, BitwiseXor, BitwiseOr, LogicalAnd, LogicalOr, LShift, RShift, }
pub enum ComparisonOp { Equals, NotEquals, LessThan, LessThanEquals, GreaterThan, GreaterThanEquals, }
pub enum UnaryOp { Minus, BitwiseNegate, LogicalNegate, Abs, }
impl<'ctx> Block<'ctx>{
    pub fn add_extended_asm(&self,loc:Option<Location<'ctx>>,asm_template:&str,)->ExtendedAsm<'ctx>{unimplemented!()}
    pub fn add_assignment<L:ToLValue<'ctx>,R:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,assign_target:L,value:R,) {unimplemented!()}
    pub fn end_with_jump(&self,loc:Option<Location<'ctx>>,target:Block<'ctx>) {unimplemented!()}
    pub fn end_with_conditional<T:ToRValue<'ctx>>(&self,loc:Option<Location<'ctx>>,cond:T,on_true:Block<'ctx>,on_false:Block<'ctx>,) {unimplemented!()}
}`,
};
