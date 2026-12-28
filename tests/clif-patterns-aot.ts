import {maybe_unwrap_bool_not,maybe_known_branch_taken} from "../output/rustc_codegen_cranelift/src/optimize/peephole";
import {IntCC} from "../output/rustc_codegen_cranelift/src/optimize/peephole.condcodes";
import {Opcode,Immediate,type ValueDef,type InstructionData,type FunctionBuilder} from "../src/host-clif";

export class Graph {
  lookups=0;
  readonly results:ValueDef[];
  readonly insts:InstructionData[];
  constructor(cond=IntCC.Equal,right=1,index=0){
    this.results=[
      {kind:"Result",inst:index===0?0:99,index},{kind:"Result",inst:1,index:0},
      {kind:"Param",block:0,index:0},{kind:"Union",values:[1,2]},{kind:"Result",inst:2,index:0}
    ];
    this.insts=[
      {kind:"IntCompare",opcode:Opcode.Icmp,cond,args:[2,right]},
      {kind:"UnaryImm",opcode:Opcode.Iconst,imm:new Immediate(0n)},
      {kind:"UnaryImm",opcode:Opcode.Iconst,imm:new Immediate(-9223372036854775808n)},
    ];
  }
  value_def(value:number){
    this.lookups++;
    const d=this.results.at(value);
    if(!d)throw RangeError("invalid value");
    return d;
  }
}

export function verify(){
  const dfg=new Graph(),cx:FunctionBuilder={func:{dfg}};
  const [v,found]=maybe_unwrap_bool_not(cx,0);
  if(!found||v!==2||dfg.lookups!==2)throw Error("not recognized");
  if(maybe_known_branch_taken(cx,1,true)!==true||maybe_known_branch_taken(cx,4,true)!==false||
    maybe_known_branch_taken(cx,4,false)!==true||maybe_known_branch_taken(cx,1,false)!==false)
    throw Error("incorrect branch direction");
  if(maybe_known_branch_taken(cx,2,true)!==null||maybe_known_branch_taken(cx,0,false)!==null)
    throw Error("unknown branch taken");
  const neq=new Graph(IntCC.NotEqual,99);
  if(maybe_unwrap_bool_not({func:{dfg:neq}},0)[1])throw Error("mismatched condition");
  const nonzero=new Graph(IntCC.Equal,4);
  if(maybe_unwrap_bool_not({func:{dfg:nonzero}},0)[1])throw Error("nonzero immediate");
  const indexed={func:{dfg:new Graph(IntCC.Equal,1,1)}};
  const [original,changed]=maybe_unwrap_bool_not(indexed,0);
  if(changed||original!==0||maybe_known_branch_taken(indexed,0,true)!==null)throw Error("ignored result index");
  return "value="+v+" lookups="+dfg.lookups;
}
if(import.meta.main)console.log(verify());
