import {codegen_tile_intrinsic as lower} from "../output/rustc_codegen_gcc/src/intrinsic/amx";
import type {Builder, ExtendedAsm, ToRValue} from "../output/rustc_codegen_gcc/src/intrinsic/amx.api";

export class Value {
    constructor(readonly id:string,readonly ty:string){}
    get_type(){return this.ty;}
    immediate(){return this;}
    to_rvalue(){return this;}
}

// Caller-owned handles. Record creation order, including the assembly boundary.
export class Blocks implements Builder<Value,string,string,string,string>,ExtendedAsm<Value>{
    readonly trace:string[]=[];
    readonly location="位置";
    readonly context=this;
    readonly isize_type="isize";
    constructor(readonly usize_type:string){}
    current_func(){return "kernel";}
    llbb(){return this;}
    backend_type(layout:string){return "type "+layout;}
    new_temp(func:string,loc:string|null,ty:string){
        this.trace.push("temp "+func+" "+loc+" "+ty);
        return new Value("tmp",ty);
    }
    new_cast(loc:string|null,value:Value,ty:string){
        this.trace.push("cast "+loc+" "+value.id+" "+ty);
        return new Value(value.id,ty);
    }
    new_rvalue_zero(ty:string){
        this.trace.push("zero "+ty);
        return new Value("0",ty);
    }
    add_extended_asm(loc:string|null,template:string){
        this.trace.push("asm "+loc+" "+template);
        return this;
    }
    set_volatile_flag(flag:boolean){this.trace.push("volatile "+flag);}
    add_output_operand(name:string|null,constraint:string,dest:ToRValue<Value>){
        this.trace.push("out "+name+" "+constraint+" "+dest.to_rvalue().id);
    }
    add_input_operand(name:string|null,constraint:string,src:Value){
        this.trace.push("in "+name+" "+constraint+" "+src.id+" "+src.get_type());
    }
    add_clobber(victim:string){this.trace.push("clobber "+victim);}
}

export function call(b:Blocks,name:string,count:number){
    const args:Value[]=[];
    for(let i=0;i<count;i++)args.push(new Value("a"+i,"i64"));
    return lower(b,"llvm.x86."+name,args,"simd");
}

export function run(){
    const b=new Blocks("u32");
    for(const name of ["tilezero","tileloadd64","tilestored64","tdpbf16ps","tcvtrowps2phhi","tilemovrow","tilerelease","❓"]){
        const v=call(b,name,name==="tilezero"?1:name==="tilerelease"?0:name==="tcvtrowps2phhi"||name==="tilemovrow"?2:3);
        b.trace.push(v===null?"none":v.id);
    }
    return b.trace.join("\n");
}
if(import.meta.main)console.log(run());
