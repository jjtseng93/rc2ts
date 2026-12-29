import {link,rust_take_both,type Big,type Aligned,type C} from "../output/rustc_codegen_gcc/tests/run/overaligned_byval_abi";

// Model the C caller and callee with a common aligned argument area.
// Offsets here are relative to a suitably aligned base, never JS addresses.
function next(n:number,align:number){return Math.ceil(n/align)*align;}
export class Frame {
    readonly bytes=Buffer.alloc(256);
    second=0;
    third=0;
    fourth=0;
    end=0;
    write(first:Big,second:Aligned,third:Big,fourth:Aligned){
        if(first.align!==8||second.align!==64||third.align!==8||fourth.align!==64)throw Error("wrong repr");
        this.second=next(24,second.align);
        this.third=next(this.second+next(4,second.align),third.align);
        this.fourth=next(this.third+24,fourth.align);
        this.end=this.fourth+next(4,fourth.align);
        this.big(0,first);
        this.bytes.writeInt32LE(second.x,this.second);
        this.big(this.third,third);
        this.bytes.writeInt32LE(fourth.x,this.fourth);
    }
    private big(at:number,value:Big){
        this.bytes.writeBigInt64LE(value.a,at);
        this.bytes.writeBigInt64LE(value.b,at+8);
        this.bytes.writeBigInt64LE(value.c,at+16);
    }
    readBig(at:number):Big{
        return {align:8,a:this.bytes.readBigInt64LE(at),b:this.bytes.readBigInt64LE(at+8),c:this.bytes.readBigInt64LE(at+16)};
    }
    readAligned(at:number):Aligned{
        return {align:64,x:this.bytes.readInt32LE(at)};
    }
    call(){
        return rust_take_both(this.readBig(0),this.readAligned(this.second),this.readBig(this.third),this.readAligned(this.fourth));
    }
}
export class Caller implements C{
    readonly fromRust=new Frame();
    readonly fromC=new Frame();
    c_take_both(first:Big,second:Aligned,third:Big,fourth:Aligned){
        const frame=this.fromRust;
        frame.write(first,second,third,fourth);
        const a=frame.readBig(0),b=frame.readAligned(64),c=frame.readBig(128),d=frame.readAligned(192);
        if(a.a!==1n||a.b!==2n||a.c!==3n)return 1;
        if(b.x!==42)return 2;
        if(c.a!==4n||c.b!==5n||c.c!==6n)return 3;
        if(d.x!==43)return 4;
        return 0;
    }
    c_call_rust(){
        this.fromC.write({align:8,a:1n,b:2n,c:3n},{align:64,x:42},{align:8,a:4n,b:5n,c:6n},{align:64,x:43});
        return this.fromC.call();
    }
}
export function probe(){
    const c=new Caller(),ret=link(c)(0,[]);
    return [ret,c.fromRust.second,c.fromRust.third,c.fromRust.fourth,c.fromRust.end,c.fromC.end].join();
}
if(import.meta.main)console.log(probe());
