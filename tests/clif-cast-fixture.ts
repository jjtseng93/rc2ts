import {flagSources,implFlagRules} from "./bitflags-fixture";
import {join} from "node:path";
import {appendFileSync} from "node:fs";
import {memoryDeps} from "./clif-memory-fixture";

export async function castDeps(dir:string){
    const deps=await memoryDeps(dir),[,,ir,meta]=deps;
    appendFileSync(join(ir,"src/machinst.rs"),`
        const TRAP_CODE_OFFSET:u16=7;
        impl MachMemFlags{
            pub const fn new()->Self{Self{bits:0}.with_trap_code(Some(TrapCode::HEAP_OUT_OF_BOUNDS))}
            fn with_trap_code(&mut self,bits:u16){self.bits|=bits<<TRAP_CODE_OFFSET;}
        }`);
    appendFileSync(join(ir,"src/ir/memflags.rs"),`
        impl MemFlagsData{pub const fn new()->Self{Self{flags:MachMemFlags::new(),region:no_alias_region(),}}}`);
    appendFileSync(join(ir,"src/ir/dfg.rs"),`
        impl DataFlowGraph{pub fn value_type(&self,v:Value)->Type{unimplemented!()}}`);
    await Bun.write(join(ir,"src/ir/trapcode.rs"),`
        impl TrapCode{
            const RESERVED:u8=5;const RESERVED_START:u8=u8::MAX-Self::RESERVED+1;
            pub const HEAP_OUT_OF_BOUNDS:TrapCode=TrapCode::reserved(2);
        }`);
    await Bun.write(join(ir,"src/ir/condcodes.rs"),`
        pub enum IntCC{Equal,NotEqual,SignedLessThan,SignedGreaterThanOrEqual,SignedGreaterThan,SignedLessThanOrEqual,
            UnsignedLessThan,UnsignedGreaterThanOrEqual,UnsignedGreaterThan,UnsignedLessThanOrEqual,}
        pub enum FloatCC{Ordered,Unordered,Equal,NotEqual,OrderedNotEqual,UnorderedOrEqual,LessThan,LessThanOrEqual,
            GreaterThan,GreaterThanOrEqual,UnorderedOrLessThan,UnorderedOrLessThanOrEqual,
            UnorderedOrGreaterThan,UnorderedOrGreaterThanOrEqual,}`);
    appendFileSync(join(ir,"src/ir/mod.rs"),`
        pub mod condcodes;pub mod trapcode;
        pub use condcodes::{IntCC,FloatCC};
        impl AbiParam{
            pub fn uext(self)->Self{Self{extension:ArgumentExtension::Uext,..self}}
            pub fn sext(self)->Self{Self{extension:ArgumentExtension::Sext,..self}}
        }
        impl Type{
            pub fn is_int(self)->bool{match self{I8|I16|I32|I64|I128=>true,_=>false,}}
            pub fn is_float(self)->bool{match self{F16|F32|F64|F128=>true,_=>false,}}
            pub fn lane_bits(self)->u32{match self.lane_type(){I8=>8,I16|F16=>16,I32|F32=>32,I64|F64=>64,I128|F128=>128,_=>0,}}
            pub fn bits(self)->u32{if self.is_dynamic_vector(){0}else{self.lane_bits()*self.lane_count()}}
            pub fn wider_or_equal(self,other:Self)->bool{self.lane_count()==other.lane_count()&&self.lane_bits()>=other.lane_bits()}
        }`);
    appendFileSync(join(meta,"src/gen_inst.rs"),`
        fn unsigned(){gen_one_imm_inst_builder(inst,fmt,"_imm_u",false,None);}`);
    const ops=["sextend","uextend","ireduce","fcvt_from_sint","fcvt_from_uint","fcvt_to_sint_sat",
        "fcvt_to_uint_sat","fcmp","select","fpromote","fdemote","bitcast","icmp","bxor","isplit","iconcat","fma"];
    appendFileSync(join(meta,"src/shared/instructions.rs"),
        "fn casts(){"+ops.map(op=>'Inst::new("'+op+'","",fmt);').join("\n")+"}");
    const flags=join(dir,"flags");
    const rules=implFlagRules.replace("bits: u8","bits: u16")
        .replace("impl_bits!(u8,i8,);","impl_bits!(u8,i8,);impl_bits!(u16,i16,);");
    for(const [key,s] of Object.entries(flagSources))await Bun.write(join(flags,key),key.endsWith(".rs")?rules:s);
    deps.push(flags);
    return deps;
}
