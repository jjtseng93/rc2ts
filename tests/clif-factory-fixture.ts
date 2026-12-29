// Minimal registry declarations, including the builder generator and two
// operand formats. Mutations here exercise the same checks as the lockfile.
import {join} from "node:path";
export async function clifDeps(dir:string,changed=false){
    async function crate(name:string,body:string,deps=""){
        const folder=join(dir,name);
        await Bun.write(join(folder,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="0.138.0"\nedition="2024"\n'+deps+'\n');
        await Bun.write(join(folder,"src/lib.rs"),body);
        return folder;
    }
    const fe=await crate("cranelift-frontend",`
        pub struct FunctionBuilder<'a>{ pub func:&'a mut Function, }
        pub struct FunctionBuilderContext;
        impl FunctionBuilderContext{pub fn new()->Self{Self}}
        impl<'a> FunctionBuilder<'a>{
            pub fn new(func:&'a mut Function,func_ctx:&'a mut FunctionBuilderContext)->Self{unimplemented!()}
            pub fn create_block(&mut self)->Block{unimplemented!()}
            pub fn switch_to_block(&mut self,block:Block){}
            pub fn ins<'short>(&'short mut self)->FuncInstBuilder<'short,'a>{unimplemented!()}
            pub fn inst_results(&self,inst:Inst)->&[Value]{unimplemented!()}
            pub fn seal_all_blocks(&mut self){}
            pub fn finalize(mut self,frontend_config:TargetFrontendConfig){}
        }`);
    const mod=await crate("cranelift-module",`
        pub type ModuleResult<T> = Result<T,ModuleError>;
        pub struct FuncId(u32);
        pub enum Linkage{Import,Local,Preemptible,Hidden,Export,}
        pub trait Module {
            fn target_config(&self)->isa::TargetFrontendConfig;
            fn declare_function(&mut self,name:&str,linkage:Linkage,signature:&ir::Signature,)->ModuleResult<FuncId>;
            fn declare_func_in_func(&mut self,func_id:FuncId,func:&mut ir::Function)->ir::FuncRef;
            fn define_function(&mut self,func:FuncId,ctx:&mut Context)->ModuleResult<()>;
        }`);
    const ir=await crate("cranelift-codegen",`pub mod ir;pub mod isa;
        pub struct Context{pub func:Function,}
        impl Context {pub fn new()->Self{unimplemented!()}}`,
        '[build-dependencies]\ncranelift-codegen-meta="0.138.0"');
    await Bun.write(join(ir,"src/isa.rs"),`
        pub enum CallConv{Fast,Tail,SystemV,WindowsFastcall,AppleAarch64,Probestack,Winch,PreserveAll,}
        pub struct TargetFrontendConfig{pub default_call_conv:CallConv,}
        impl TargetFrontendConfig{pub fn pointer_type(self)->ir::Type{unimplemented!()}}`);
    await Bun.write(join(ir,"src/ir/mod.rs"),`pub mod dfg;pub mod function;
        pub struct Signature{pub params:Vec<AbiParam>,pub returns:Vec<AbiParam>,pub call_conv:CallConv,}
        pub struct AbiParam{pub value_type:Type,pub purpose:ArgumentPurpose,pub extension:ArgumentExtension,}
        impl AbiParam{
            pub fn new(vt:Type)->Self{Self{value_type:vt,extension:ArgumentExtension::None,purpose:ArgumentPurpose::Normal,}}
        }
        pub struct Type(u16);
        pub struct Block(u32);pub struct Inst(u32);pub struct Value(u32);pub struct FuncRef(u32);
        pub trait InstBuilder{}
        include!(concat!(env!("OUT_DIR"),"/inst_builder.rs"));`);
    await Bun.write(join(ir,"src/ir/function.rs"),`
        pub struct Function{pub stencil:FunctionStencil,}
        impl core::ops::Deref for Function{type Target=FunctionStencil;fn deref(&self)->&Self::Target{&self.stencil}}
        pub struct FunctionStencil{pub signature:Signature,pub dfg:DataFlowGraph,}`);
    await Bun.write(join(ir,"src/ir/dfg.rs"),`
        pub struct DataFlowGraph;
        impl DataFlowGraph{pub fn append_block_param(&mut self,block:Block,ty:Type)->Value{unimplemented!()}}`);
    await Bun.write(join(ir,"build.rs"),"use cranelift_codegen_meta as meta;fn main(){meta::generate(&isas,&out_dir,&isle_dir);}");
    const meta=await crate("cranelift-codegen-meta",`mod gen_inst;mod shared;mod cdsl;
        fn generate(){gen_inst::generate(&shared_defs.all_formats,&shared_defs.all_instructions,"opcodes.rs","inst_builder.rs",out_dir,)?;}`);
    await Bun.write(join(meta,"src/gen_inst.rs"),`fn run(){
        fmt.add_block("pub trait InstBuilder<'f>: InstBuilderBase<'f>",|fmt|{gen_inst_builder(inst,&inst.format,fmt);});
    }`);
    await Bun.write(join(meta,"src/cdsl/mod.rs"),"mod instructions;");
    await Bun.write(join(meta,"src/cdsl/instructions.rs"),'fn snake_name(&self)->&str{if &self.name=="return"{"return_"}else{&self.name}}');
    await Bun.write(join(meta,"src/shared/mod.rs"),"mod formats;mod instructions;");
    await Bun.write(join(meta,"src/shared/formats.rs"),`fn formats(){ Formats{
        multiary:Builder::new("MultiAry").varargs().build(),
        call:Builder::new("Call").imm(&entities.func_ref).varargs().build(),
    }}`);
    await Bun.write(join(meta,"src/shared/instructions.rs"),`fn instructions(){
        Inst::new("return","description",&formats.multiary,).operands_in(&[Operand::new("rvals",&entities.varargs)]);
        Inst::new("call","description",&formats.${changed?"multiary":"call"},)
            .operands_in(&[Operand::new("FN",&entities.func_ref),Operand::new("args",&entities.varargs),])
            .operands_out(&[Operand::new("rvals",&entities.varargs)]);
    }`);
    return [mod,fe,ir,meta];
}
