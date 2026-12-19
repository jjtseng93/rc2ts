import {Immediate,Layout,type GenericCx} from "./llvm";
import type {Bx} from "./codegen";
import type {ByteSymbol} from "./format-bytes";
import type {SBuilder} from "../output/rustc_codegen_llvm/src/builder.partial";

// LLVM immediates and checked pairs retain their types. A format template
// references the already evaluated arguments by index, including repeats.
export class OperandValue{
  private constructor(readonly first:Immediate|null,readonly second:Immediate|null,
    readonly template:ByteSymbol|null,readonly fields:readonly OperandRef[]){}
  static Immediate(val:Immediate){return new OperandValue(val,null,null,[]);}
  static Pair(val:Immediate,of:Immediate){return new OperandValue(val,of,null,[]);}
  static aggregate(template:ByteSymbol|null,fields:readonly OperandRef[]){
    return new OperandValue(null,null,template,fields);
  }
}

export class OperandRef{
  constructor(readonly val:OperandValue,readonly layout:Layout){}
  static immediate(layout:Layout,text:string){
    return new OperandRef(OperandValue.Immediate(new Immediate(layout.immediate,text)),layout);
  }
  immediate(){
    const v=this.val.first;
    if(!v || this.val.second)throw TypeError("expected scalar operand");
    return v;
  }
  field(index:number,ty:string){
    const v=index===0?this.val.first:index===1?this.val.second:null;
    const layout=new Layout(ty);
    if(!this.val.second || !v || v.ty!==layout.immediate)throw TypeError("invalid MIR field");
    return new OperandRef(OperandValue.Immediate(v),layout);
  }
  store_with_annotation(bx:Bx,dest:PlaceRef){
    const {layout,ptr}=dest;
    if(!ptr || layout.ty!==this.layout.ty)throw TypeError("invalid store of "+this.layout.ty+" to "+layout.ty);
    const value=bx.inner.from_immediate(this.immediate());
    if(value.ty!==layout.memory)throw TypeError("invalid LLVM store");
    bx.inner.store(value,ptr,layout.align);
  }
}

export class OperandRefBuilder{
  private readonly fields:OperandRef[]=[];
  constructor(readonly layout:Layout){}
  static new(layout:Layout){return new OperandRefBuilder(layout);}
  insert_field(bx:Bx,index:number,op:OperandRef){
    if(index!==this.fields.length)throw Error("invalid tuple field");
    this.fields.push(op);
  }
  build(cx:GenericCx){return new OperandRef(OperandValue.aggregate(null,this.fields),this.layout);}
}

export const LocalRef={
  Place:"Place" as const,PendingOperand:"PendingOperand" as const
};

// Scalars have addressable storage so multiple assignments and control-flow
// joins observe the value along the executed path. MIR checked pairs and
// format arguments are defined once and consumed as SSA operands.
export class PlaceRef{
  readonly ptr:Immediate|null;
  readonly tag:"Place"|"PendingOperand";
  operand:OperandRef|null=null;
  constructor(readonly layout:Layout,bx:SBuilder){
    this.ptr=layout.scalar.width || layout.ty==="&str"?bx.alloca_with_ty(layout):null;
    this.tag=this.ptr?LocalRef.Place:LocalRef.PendingOperand;
  }
  private lifetime(bx:Bx,op:string){
    if(!this.ptr)throw Error("missing local");
    const fn="@llvm.lifetime."+op+".p0";
    bx.cx().llmod.declarations.add("declare void "+fn+"(i64 immarg, ptr nocapture)");
    bx.inner.call({result:"void",params:["i64","ptr"]},fn,["-1",this.ptr.text],null);
  }
  storage_live(bx:Bx){this.lifetime(bx,"start");}
  storage_dead(bx:Bx){this.lifetime(bx,"end");}
  load(bx:Bx){
    if(!this.ptr){
      if(!this.operand)throw Error("undefined MIR operand "+this.layout.ty);
      return this.operand;
    }
    const layout=this.layout;
    const value=bx.inner.load(layout.memory,this.ptr,layout.align);
    const imm=bx.inner.to_immediate_scalar(value,layout);
    return new OperandRef(OperandValue.Immediate(imm),layout);
  }
}
