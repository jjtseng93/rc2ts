// Borrowed Cranelift data. Only the discriminant and fields inspected by
// the pattern are needed. No conversion of 64-bit immediates to JS Number.
export type Value=number;
type Slot={i:number};
export type ValueDef=
  | {kind:"Result";inst:number;index:number}
  | {kind:"Param";block:number;index:number}
  | {kind:"Union";values:readonly [Value,Value]};

export const ValueDef={
  Result(out:Slot,index:number,value:ValueDef){
    if(value.kind!=="Result"||value.index!==index)return false;
    out.i=value.inst;
    return true;
  },
};

export const Opcode={Icmp:"icmp",Iconst:"iconst"} as const;
export interface Imm64{bits():bigint}
export class Immediate implements Imm64{
  constructor(public value=0n){}
  bits(){return this.value;}
}
export function Imm64(){return new Immediate();}

export type InstructionData=
  | {kind:"IntCompare";opcode:string;cond:number;args:readonly [Value,Value]}
  | {kind:"UnaryImm";opcode:string;imm:Imm64}
  | {kind:"Other";opcode:string};

export const InstructionData={
  IntCompare(p:{opcode:string;cond:number;args:[Slot,Slot]},ins:InstructionData){
    if(ins.kind!=="IntCompare"||ins.opcode!==p.opcode||ins.cond!==p.cond)return false;
    p.args[0].i=ins.args[0];
    p.args[1].i=ins.args[1];
    return true;
  },
  UnaryImm(p:{opcode:string;imm:Immediate},ins:InstructionData){
    if(ins.kind!=="UnaryImm"||ins.opcode!==p.opcode)return false;
    const n=ins.imm.bits();
    if(n< -9223372036854775808n||n>9223372036854775807n)throw RangeError("invalid Imm64");
    p.imm.value=n;
    return true;
  },
};

export interface FunctionBuilder{
  readonly func:{readonly dfg:{
    value_def(v:Value):ValueDef;
    readonly insts:readonly InstructionData[];
  }};
}
