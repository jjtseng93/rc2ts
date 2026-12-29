import {join} from "node:path";
import {appendFileSync} from "node:fs";
import {clifDeps} from "./clif-factory-fixture";

export async function memoryDeps(dir:string){
    const deps=await clifDeps(dir),[module,,ir,meta]=deps;
    appendFileSync(join(ir,"src/ir/mod.rs"),`
        pub struct StackSlot(u32);
        pub mod memflags; pub use memflags::MemFlagsData;
        pub mod immediates;`);
    await Bun.write(join(ir,"src/ir/immediates.rs"),`
            pub struct Offset32(i32);
            impl Offset32 {
                pub fn new(x:i32)->Self{Self(x)}
                pub fn try_add_i64(self,x:i64)->Option<Self>{
                    let x=i32::try_from(x).ok()?;
                    let ret=self.0.checked_add(x)?;
                    Some(Self::new(ret))
                }
            }
            impl From<Offset32> for i64{fn from(val:Offset32)->i64{i64::from(val.0)}}
        `);
    appendFileSync(join(meta,"src/gen_inst.rs"),`
        fn displacements(){
            gen_one_imm_inst_builder(inst,fmt,"_imm_s",true,None);
            fmt.line("fn stack_load<T1: Into<ir::immediates::Offset32>>(mut self, pointer_type: crate::ir::Type, Mem: crate::ir::Type, SS: ir::StackSlot, Offset: T1) -> Value");
            fmt.line("fn stack_store<T1: Into<ir::immediates::Offset32>>(mut self, pointer_type: crate::ir::Type, x: ir::Value, SS: ir::StackSlot, Offset: T1) -> Inst");
        }`);
    appendFileSync(join(meta,"src/shared/instructions.rs"),`
        fn memory(){
            Inst::new("iadd","add",&formats.binary,).operands_in(&[Operand::new("x",Int),Operand::new("y",Int)]);
            Inst::new("iconst","integer",&formats.unary_imm,).operands_in(&[Operand::new("N",&imm.imm64)]);
            Inst::new("stack_addr","stack address",&formats.stack_addr,).operands_in(&[
                Operand::new("SS",&entities.stack_slot),Operand::new("Offset",&imm.offset32),
            ]);
            Inst::new("load","read",&formats.load,).operands_in(&[
                Operand::new("MemFlags",&imm.memflags),Operand::new("p",iAddr),Operand::new("Offset",&imm.offset32),
            ]);
            Inst::new("store","write",&formats.store,).operands_in(&[
                Operand::new("MemFlags",&imm.memflags),Operand::new("x",Mem),Operand::new("p",iAddr),Operand::new("Offset",&imm.offset32),
            ]);
        }`);
    appendFileSync(join(ir,"src/lib.rs"),"pub mod machinst;");
    await Bun.write(join(ir,"src/machinst.rs"),`
        const BIT_ALIGNED:u16=1<<0;
        const BIT_READONLY:u16=1<<1;
        impl MachMemFlags {
            pub const fn with_aligned(self,enabled:bool)->Self{self.with_bit(BIT_ALIGNED,enabled)}
            pub const fn with_readonly(self,enabled:bool)->Self{self.with_bit(BIT_READONLY,enabled)}
        }`);
    await Bun.write(join(ir,"src/ir/memflags.rs"),`
        pub struct MemFlagsData{flags:MachMemFlags,region:PackedOption<AliasRegion>,}
        impl MemFlagsData {
            pub const fn trusted()->Self{Self::new().with_notrap().with_aligned(true)}
            pub fn set_readonly(&mut self,enabled:bool){*self=self.with_readonly(enabled);}
            pub const fn with_readonly(mut self,enabled:bool)->Self{self.flags=self.flags.with_readonly(enabled);self}
        }`);
    appendFileSync(join(meta,"src/shared/instructions.rs"),`
        fn globals(){
            Inst::new("symbol_value","symbol",&formats.unary_global_value,)
                .operands_in(&[Operand::new("GV",&entities.global_value)]);
        }`);
    const src=join(module,"src/lib.rs");
    await Bun.write(src,(await Bun.file(src).text()).replace("pub trait Module {",`
        pub struct DataId(u32);
        pub trait Module {
            fn declare_anonymous_data(&mut self,writable:bool,tls:bool)->ModuleResult<DataId>;
            fn declare_data_in_func(&self,data:DataId,func:&mut ir::Function)->ir::GlobalValue;
    `));
    return deps;
}
