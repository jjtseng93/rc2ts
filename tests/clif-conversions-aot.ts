import {clif_int_or_float_cast as cast} from "../output/rustc_codegen_cranelift/src/cast";
import {BinOp,FloatCC,IntCC,Arch,AbiParam,Signedness,types,Type,
    type FunctionCx,type Instructions,type Value,type MemFlagsData} from "../output/rustc_codegen_cranelift/src/cast.api";
import {codegen_f128_binop,fcmp,fma_f16,fmax_f128,fmin_f128,maybe_with_f16_to_f32,maybe_with_f16_to_f32_pair,
    neg_f16,neg_f128} from "../output/rustc_codegen_cranelift/src/codegen_f16_f128";
import {lib_call_arg_param} from "../output/rustc_codegen_cranelift/src/abi/mod.param";
import {CMP_RESULT_TY} from "../output/rustc_codegen_cranelift/src/compiler_builtins";

// Collect the typed instruction graph. Only the external IR builder and
// ABI call boundary are supplied; the translated modules select all ops.
export class Graph implements Instructions {
    private nextId=0;
    readonly #lanes=new Map<number,Type>();
    readonly ops:string[]=[];
    readonly arguments:Value[][]=[];
    readonly immediates:bigint[]=[];
    readonly flags:number[]=[];
    readonly ext:number[]=[];
    readonly func={dfg:{value_type:(v:Value)=>this.lane(v)}};
    ins(){return this;}
    lane(v:Value){const t=this.#lanes.get(v);if(!(t instanceof Type))throw Error("invalid value");return t;}
    add(op:string,t:Type,values:Value[]){
        for(let i=0;i<values.length;i++)this.lane(values[i]);
        this.ops.push(op);
        this.arguments.push(values);
        const id=this.nextId++;
        this.#lanes.set(id,t);
        return id;
    }
    input(t:Type){return this.add("input",t,[]);}
    sextend(t:Type,x:Value){return this.add("sextend",t,[x]);}
    uextend(t:Type,x:Value){return this.add("uextend",t,[x]);}
    ireduce(t:Type,x:Value){return this.add("ireduce",t,[x]);}
    fcvt_from_sint(t:Type,x:Value){return this.add("fcvt_from_sint",t,[x]);}
    fcvt_from_uint(t:Type,x:Value){return this.add("fcvt_from_uint",t,[x]);}
    fcvt_to_sint_sat(t:Type,x:Value){return this.add("fcvt_to_sint_sat",t,[x]);}
    fcvt_to_uint_sat(t:Type,x:Value){return this.add("fcvt_to_uint_sat",t,[x]);}
    fpromote(t:Type,x:Value){return this.add("fpromote",t,[x]);}
    fdemote(t:Type,x:Value){return this.add("fdemote",t,[x]);}
    fcmp(cc:FloatCC,a:Value,b:Value){return this.add("fcmp."+cc,types.I8,[a,b]);}
    icmp(cc:IntCC,a:Value,b:Value){return this.add("icmp."+cc,types.I8,[a,b]);}
    iconst(t:Type,n:bigint){this.immediates.push(n);return this.add("iconst",t,[]);}
    icmp_imm_s(cc:IntCC,a:Value,n:bigint){this.immediates.push(n);return this.add("icmp_s."+cc,types.I8,[a]);}
    icmp_imm_u(cc:IntCC,a:Value,n:bigint){this.immediates.push(n);return this.add("icmp_u."+cc,types.I8,[a]);}
    select(cond:Value,a:Value,b:Value){
        if(!this.lane(a).eq(this.lane(b)))throw Error("selection type mismatch");
        return this.add("select",this.lane(a),[cond,a,b]);
    }
    bitcast(t:Type,flags:MemFlagsData,a:Value){
        if(t.bits()!==this.lane(a).bits())throw Error("invalid bitcast");
        this.flags.push(flags.flags.bits);
        return this.add("bitcast",t,[a]);
    }
    isplit(a:Value):[Value,Value]{return [this.add("low",types.I64,[a]),this.add("high",types.I64,[a])];}
    iconcat(a:Value,b:Value){return this.add("iconcat",types.I128,[a,b]);}
    bxor_imm_u(a:Value,n:bigint){this.immediates.push(n);return this.add("bxor",this.lane(a),[a]);}
    fma(x:Value,y:Value,z:Value){return this.add("fma",this.lane(x),[x,y,z]);}
}

class Target {arch:Arch=Arch.AArch64;is_like_darwin=false;}
export class Engine implements FunctionCx{
    readonly bcx=new Graph();
    readonly tcx={
        sess:{target:new Target()},
        data_layout:{pointer_size(){return {bits(){return 64n;}};}},
    };
    lib_call(name:string,params:AbiParam[],returns:AbiParam[],args:Value[]){
        if(params.length!==args.length||returns.length!==1)throw Error("invalid call");
        params.forEach((param,i)=>{
            if(!(param instanceof AbiParam)||!this.bcx.lane(args[i]).eq(new Type(param.lane)))throw Error("argument type mismatch");
            this.bcx.ext.push(param.extension);
        });
        const ret=returns.pop();
        if(!(ret instanceof AbiParam))throw Error("missing return");
        const v=this.bcx.add(name,new Type(ret.lane),args.slice());return [v];
    }
}

export function run(){
    const fx=new Engine(),g=fx.bcx,s=Signedness.Signed,u=Signedness.Unsigned;
    const all=[types.I8,types.I16,types.I32,types.I64,types.I128,types.F16,types.F32,types.F64,types.F128];
    let n=0;
    for(const a of all)for(const b of all){
        if((a===types.F16||a===types.F128)&&a===b)continue;
        for(const sign of [s,u]){
            const x=cast(fx,g.input(a),sign,b,sign);
            if(!g.lane(x).eq(b))throw Error("wrong cast type");
            n++;
        }
    }
    const h=g.input(types.F16),q=g.input(types.F128);
    const a=neg_f16(fx,h),b=neg_f128(fx,q);
    const c=fma_f16(fx,h,a,h);
    const d=fmax_f128(fx,q,fmin_f128(fx,q,b));
    const e=codegen_f128_binop(fx,BinOp.Div,q,d);
    let calls=0;
    maybe_with_f16_to_f32(fx,h,(_fx,x)=>{calls++;return x;});
    maybe_with_f16_to_f32_pair(fx,q,e,(_fx,_a,b)=>{calls++;return b;});
    const compare=fcmp(fx,FloatCC.LessThan,q,d);
    const ret=g.arguments.at(compare)?.at(0);
    if(ret===undefined)throw Error("missing comparison argument");
    if(!g.lane(ret).eq(CMP_RESULT_TY))throw Error("comparison ABI");
    const target=fx.tcx.sess.target;
    for(const arch of [Arch.AArch64,Arch.X86_64,Arch.RiscV64,Arch.S390x]){
        target.arch=arch;
        lib_call_arg_param(fx.tcx,types.I16,u);
    }
    target.arch=Arch.X86_64;
    target.is_like_darwin=true;
    const v=cast(fx,c,s,types.F32,u);
    if(!g.lane(v).eq(types.F32)||calls!==2||!g.ops.includes("__divtf3"))throw Error("mixed conversions");
    return n;
}
if(import.meta.main)console.log(run());
