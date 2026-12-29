import {clifInstructions} from "./clif-inputs";
import {requireCode,source} from "./jit-lanes";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {groupEnd,identifierToken} from "./rust";
import type {RecordScope} from "./record-index";
import type {Row} from "./item-syntax";
import {checkSimilarity} from "./similarity";

function conditionCodes(row:Row,name:string){
    const i=requireCode(row,"pub enum "+name+"{");
    const end=groupEnd(row,i-1);
    const variants=row.slice(i,end-1);
    need(variants.length%2===0&&variants.every((token,j)=>j%2?token===",":identifierToken(token)),name+" variants");
    const ts="export enum "+name+" {\n    "+variants.filter((_,j)=>!(j%2)).join(",\n    ")+",\n}\n";
    checkSimilarity(name,row.slice(i-4,end).join(" "),ts);
    return ts;
}

export function castBindings(s:RecordScope,opcodes:Set<string>,{target,architectures}:{target:string;architectures:Set<string>}){
    const ir=(name:string,kind="struct")=>{
        const found=s.find([name]);
        need(found?.kind===kind&&found.name===name&&found.owner.registry==="cranelift-codegen-0.138.0","scalar IR input "+name);
        return found.owner;
    };
    const lane=ir("Type"),types=source(lane),value=ir("Value"),module=value.id==="cranelift_codegen::ir"?value:value.parent?.();
    requireCode(source(value),"pub struct Value(u32);");
    requireCode(source(module?.child("dfg")),"pub fn value_type(&self,v:Value)->Type{");
    requireCode(types,"pub struct Type(u16);");
    for(const item of [
        "pub fn is_int(self)->bool{match self{I8|I16|I32|I64|I128=>true,_=>false,}}",
        "pub fn is_float(self)->bool{match self{F16|F32|F64|F128=>true,_=>false,}}",
        "pub fn lane_bits(self)->u32{match self.lane_type(){I8=>8,I16|F16=>16,I32|F32=>32,I64|F64=>64,I128|F128=>128,_=>0,}}",
        "pub fn bits(self)->u32{if self.is_dynamic_vector(){0}else{self.lane_bits()*self.lane_count()}}",
        "pub fn wider_or_equal(self,other:Self)->bool{self.lane_count()==other.lane_count()&&self.lane_bits()>=other.lane_bits()}",
    ])requireCode(types,item);
    const flags=ir("MemFlagsData");
    requireCode(source(flags),"pub const fn new()->Self{Self{flags:MachMemFlags::new(),region:no_alias_region(),}}");
    const mach=source(module?.parent?.()?.child("machinst"));
    requireCode(mach,"pub const fn new()->Self{Self{bits:0}.with_trap_code(Some(TrapCode::HEAP_OUT_OF_BOUNDS))}");
    requireCode(mach,"const TRAP_CODE_OFFSET:u16=7;");
    requireCode(mach,"self.bits|=bits<<TRAP_CODE_OFFSET;");
    const trap=source(module?.child("trapcode"));
    requireCode(trap,"const RESERVED:u8=5;const RESERVED_START:u8=u8::MAX-Self::RESERVED+1;");
    requireCode(trap,"pub const HEAP_OUT_OF_BOUNDS:TrapCode=TrapCode::reserved(2);");
    const param=source(ir("AbiParam"));
    requireCode(param,`pub fn new(vt:Type)->Self{
        Self{value_type:vt,extension:ArgumentExtension::None,purpose:ArgumentPurpose::Normal,}}`);
    for(const ext of ["Sext","Uext"])requireCode(param,"Self{extension:ArgumentExtension::"+ext+",..self}");
    const builder=ir("InstBuilder","trait"),{instructions,gen}=clifInstructions(builder);
    requireCode(source(builder),'include!(concat!(env!("OUT_DIR"),"/inst_builder.rs"));');
    for(const [kind,isSigned] of [["s","true"],["u","false"]]){
        requireCode(gen,'gen_one_imm_inst_builder(inst,fmt,"_imm_'+kind+'",'+isSigned+',None);');
    }
    for(const op of opcodes)requireCode(instructions,'Inst::new("'+op.replace(/_imm_[su]$/,"")+'",');
    const codes=source(ir("IntCC","enum"));
    need(ir("FloatCC","enum")===ir("IntCC","enum"),"incompatible conditions");
    const start=requireCode(codes,"pub enum FloatCC {");
    const labels=codes.slice(start,groupEnd(codes,start-1)-1).filter((_,i)=>!(i%2));
    const sign=definition(s,"Signedness","enum","rustc_abi");
    signature(sign,"pub enum Signedness{Unsigned,Signed,}");
    signature(sign,"pub fn is_signed(self)->bool{match self{Self::Signed=>true,Self::Unsigned=>false,}}");
    const mir=definition(s,"BinOp","enum","rustc_middle::mir::syntax");
    for(const op of ["Add","Sub","Mul","Div"])signature(mir,op+",");
    return `import {Type,types} from "cranelift_codegen/ir";
import {Arch} from "${target}";
import {MemFlagsData} from "@rc2ts/ffi";
import type {Value} from "@rc2ts/host";
export {Type,types,Arch,MemFlagsData,type Value};
export {BinOp} from "@rc2ts/mir";
export {Signedness} from "@/rustc_abi/scalars";
export const u64={from(n:number){return BigInt(n);}};
${conditionCodes(codes,"IntCC")}${conditionCodes(codes,"FloatCC")}
export enum ArgumentExtension {None,Uext,Sext}
export class AbiParam {
    readonly purpose="Normal";
    readonly lane:number;
    get value_type(){return new Type(this.lane);}
    private constructor(vt:Type,readonly extension:ArgumentExtension){this.lane=vt.code;}
    static new(vt:Type){return new AbiParam(vt,ArgumentExtension.None);}
    sext(){return new AbiParam(this.value_type,ArgumentExtension.Sext);}
    uext(){return new AbiParam(this.value_type,ArgumentExtension.Uext);}
}
export interface Instructions {
    sextend(t:Type,v:Value):Value;
    uextend(t:Type,v:Value):Value;
    ireduce(t:Type,v:Value):Value;
    fcvt_from_sint(t:Type,v:Value):Value;
    fcvt_from_uint(t:Type,v:Value):Value;
    fcvt_to_sint_sat(t:Type,v:Value):Value;
    fcvt_to_uint_sat(t:Type,v:Value):Value;
    fpromote(t:Type,v:Value):Value;
    fdemote(t:Type,v:Value):Value;
    fcmp(cc:FloatCC,a:Value,b:Value):Value;
    icmp(cc:IntCC,a:Value,b:Value):Value;
    select(cond:Value,a:Value,b:Value):Value;
    bitcast(t:Type,flags:MemFlagsData,v:Value):Value;
    iconst(t:Type,imm:bigint):Value;
    bxor_imm_u(a:Value,imm:bigint):Value;
    isplit(a:Value):[Value,Value];
    iconcat(a:Value,b:Value):Value;
    icmp_imm_s(cc:IntCC,a:Value,imm:bigint):Value;
    icmp_imm_u(cc:IntCC,a:Value,imm:bigint):Value;
    fma(a:Value,b:Value,c:Value):Value;
}
export interface FunctionBuilder {
    readonly func:{dfg:{value_type(v:Value):Type}};
    ins():Instructions;
}
export interface TyCtxt {
    readonly sess:{target:{arch:Arch;is_like_darwin:boolean}};
    readonly data_layout:{pointer_size():{bits():bigint}};
}
export interface FunctionCx {
    readonly bcx:FunctionBuilder;
    readonly tcx:TyCtxt;
    lib_call(name:string,params:AbiParam[],returns:AbiParam[],args:Value[]):readonly Value[];
}
export const _=null;
type Atom=Type|Arch|number|boolean;
class Choices{
    constructor(readonly lanes: Type[]){}
    accepts(actual:number){
        for(let i=0;i<this.lanes.length;i++)if(this.lanes[i].code===actual)return true;
        return false;
    }
}
export function anyOf(...lanes: Type[]){return new Choices(lanes);}
type Test<T>=T|Choices|null;
function code(t:Atom):number{
    if(t instanceof Type)return t.code;
    if(typeof t==="number")return t;
    if(typeof t==="boolean")return Number(t);
    return t.tag;
}
function accepts(actual:number,test:Test<Atom>){
    if(test===null)return true;
    if(test instanceof Choices)return test.accepts(actual);
    return actual===code(test);
}
export function match<A extends Atom,B extends Atom>(a:A,b:B){
    const x=code(a),y=code(b);
    return {first:a,is(l:Test<A>,r:Test<B>){return accepts(x,l)&&accepts(y,r);}};
}
function debug(t:Type){
    if(t.is_int()||t.is_float())return (t.is_int()?"types::I":"types::F")+t.bits();
    return t.code===0?"types::INVALID":"Type(0x"+t.code.toString(16)+")";
}
export function unreachable(msg:string,a?:Type|FloatCC,b?:Type):never{
    const text=a instanceof Type?debug(a):a===undefined?"":${JSON.stringify(labels)}.at(a)??"";
    throw Error("internal error: entered unreachable code: "+msg.replace("{:?}",text).replace("{:?}",b?debug(b):""));
}
export function unimplemented(msg:string,arch:Arch):never{
    const name=typeof arch==="number"?${JSON.stringify([...architectures].filter(t=>/^[A-Z]/.test(t)&&t!=="Other"))}.at(arch):"Other("+JSON.stringify(arch.v0)+")";
    throw Error("not implemented: "+msg.replace("{:?}",name??String(arch)));
}
`;
}
