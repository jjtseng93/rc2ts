import {Pointer} from "../output/rustc_codegen_cranelift/src/pointer";
import {Offset32,type InstBuilder,type MemFlagsData,type FunctionCx} from "../output/rustc_codegen_cranelift/src/pointer.api";

export const flags={flags:{bits:17},region:2};

export class Alignment{constructor(private readonly size:bigint){} bytes(){return this.size;}}
export class Memory implements InstBuilder,FunctionCx{
    readonly pointer_type=64;
    get bcx(){return this;}
    ins(){return this;}
    readonly code:string[]=[];
    iadd_imm_s(x:number,y:bigint){return this.code.push("imm "+String(x)+" "+String(y));}
    stack_addr(pointer:number,slot:number,n:Offset32|number){
        const offset=typeof n==="number"?BigInt(n):n.into();
        return this.code.push("stack "+String(pointer)+" "+String(slot)+" "+String(offset));
    }
    iconst(ty:number,n:bigint){return this.code.push("const "+String(ty)+" "+String(n));}
    iadd(x:number,y:number){return this.code.push("add "+String(x)+" "+String(y));}
    load(ty:number,f:MemFlagsData,p:number,n:Offset32){
        if(f!==flags)throw Error("invalid load flags");
        return this.code.push("load "+String(ty)+" "+String(p)+" "+n.into());
    }
    stack_load(pointer:number,ty:number,slot:number,n:Offset32){
        return this.code.push("read "+String(pointer)+" "+String(ty)+" "+String(slot)+" "+n.into());
    }
    store(f:MemFlagsData,x:number,p:number,n:Offset32){
        if(f!==flags)throw Error("invalid store flags");
        return this.code.push("store "+String(x)+" "+String(p)+" "+n.into());
    }
    stack_store(pointer:number,x:number,slot:number,n:Offset32){
        return this.code.push("write "+String(pointer)+" "+String(x)+" "+String(slot)+" "+n.into());
    }
}

export function run(){
    const fx=new Memory();
    const p=Pointer.new(0),s=Pointer.stack_slot(17),d=Pointer.dangling(new Alignment(16n));
    if(p.get_addr(fx)!==0)throw Error("zero value id");
    const m=p.offset(fx,Offset32.new(-5)),n=s.offset_i64(fx,7n),u=d.offset_i64(fx,3n);
    if(m.get_addr(fx)!==1||n.get_addr(fx)!==2||u.get_addr(fx)!==3)throw Error("address");
    m.store(fx,n.load(fx,8,flags),flags);
    n.store(fx,m.load(fx,32,flags),flags);
    m.offset_value(fx,19).get_addr(fx);
    n.offset_value(fx,20).get_addr(fx);
    u.offset_value(fx,21).get_addr(fx);
    m.offset_i64(fx,2147483648n).get_addr(fx);
    n.offset_i64(fx,2147483647n).get_addr(fx);
    u.offset_i64(fx,-9223372036854775808n).get_addr(fx);
    if(m.debug_base_and_offset()[1].into()!==-5n||p.get_addr(fx)!==0)throw Error("copy");
    return fx.code.join(";");
}
if(import.meta.main)console.log(run());
