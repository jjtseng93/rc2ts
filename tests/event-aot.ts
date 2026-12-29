import {main} from "../output/rustc_codegen_gcc/build_system/src/unwinding_difftest/program/main";
import {D,P,step,cond,log,NOT_CAUGHT,CAUGHT,type Named,type E,type Fields} from "../output/rustc_codegen_gcc/build_system/src/unwinding_difftest/program/prelude";
import {panic as raise,panic_api as panic,AssertUnwindSafe} from "../src/host-events";

// Consumer of the two fragments. The upstream generator inserts a
// different body and helpers between them for each differential test.
function body(){
    using d=new D(5);
    const named:Named=d;
    const caught=panic.catch_unwind(AssertUnwindSafe(()=>{
        using p=new P(1);
        step(2);
    }));
    log(caught.is_err()?CAUGHT:NOT_CAUGHT,3);
    if(cond(named.name()===5))step(4);
}
function owned(){
    const fields:Fields={first:new D(6),middle:new P(7),last:new D(8)};
    const item:E=["B",new D(9),new D(10)];
    // Reverse resource declaration gives Rust's field declaration order.
    using last=fields.last,middle=fields.middle,first=fields.first;
    using second=item[2],left=item[1];
}
function nested(){
    using p=new P(1);
    raise("outer");
}
function overflow(){
    for(let i=0;i<4097;i++)log(CAUGHT,i);
}
function select(){
    for(const arg of Array.from(Bun.argv,String)){
        if(arg==="owned")return owned();
        if(arg==="nested")return nested();
        if(arg==="overflow")return overflow();
    }
    body();
}
if(import.meta.main)main(select);
