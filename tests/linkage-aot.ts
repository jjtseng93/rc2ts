import {link as pointers,type C as Imports} from "../output/rustc_codegen_gcc/tests/run/import_linkage";
import {link as data,C as Statics} from "../output/rustc_codegen_gcc/tests/run/static_linkage";
import {link as funcs,C as Functions} from "../output/rustc_codegen_gcc/tests/run/weak_function_linkage";

// Typed bindings for the three tests/c translation units. The test checks
// these exports and the C callers against their vendored sources.
export function bytes(n:number){
    const b=Buffer.alloc(4);b.writeInt32LE(n,0);return b;
}
export class Pointers implements Imports{
    readonly available_externally_value=bytes(2);
    readonly linkonce_value=bytes(3);
    readonly linkonce_odr_value=bytes(4);
    readonly weak_value=bytes(5);
    readonly weak_odr_value=bytes(6);
    readonly extern_weak_value=bytes(8);
}
export class Values extends Statics{
    override readonly weak_static=1;
    override readonly weak_odr_static=2;
    override readonly linkonce_static=3;
    override readonly linkonce_odr_static=4;
    override readonly available_externally_static=7;
    c_read_all(){
        if(this.weak_static!==1)return 11;
        if(this.weak_odr_static!==2)return 12;
        if(this.linkonce_static!==3)return 13;
        if(this.linkonce_odr_static!==4)return 14;
        return 0;
    }
}
export class Calls extends Functions{
    override weak_function(){return 1;}
    override weak_odr_function(){return 2;}
    override linkonce_function(){return 3;}
    override linkonce_odr_function(){return 4;}
    override weak_inline_function(){return 8;}
    override available_externally_function(){return 7;}
    c_call_all(){
        if(this.weak_function()!==1)return 11;
        if(this.weak_odr_function()!==2)return 12;
        if(this.linkonce_function()!==3)return 13;
        if(this.linkonce_odr_function()!==4)return 14;
        return 0;
    }
}
export function runLinks(){
    const values=new Values(),calls=new Calls();
    const p=pointers(new Pointers()),v=data(values),f=funcs(calls);
    return [p(0,[]),v(0,[]),f(0,[]),values.only_weak_static,calls.only_weak_function()].join();
}
if(import.meta.main)console.log(runLinks());
