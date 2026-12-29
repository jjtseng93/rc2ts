import {Ty} from "../output/rustc_public/src/ty/tys.index_impl";
import {Layout,setup} from "./machine-aot";
import {verify} from "./index-serialization-aot";
import {TLV} from "../output/rustc_public/src/compiler_interface.TLV";
import {Endian,MachineInfo} from "../output/rustc_public/src/target";
import {GlobalAlloc,AllocId,read_target_uint,read_target_int} from "../output/rustc_public/src/mir/alloc";
import {Read} from "../src/public-read";

function check(order:Endian){
    const r=new Layout(order,64n);
    const ty=Ty.to_val(0);
    const trait={value:{def_id:{},generic_args:{}},bound_vars:[]};
    r.vtables.set(0n,new Map([[null,0],[trait,2]]));
    r.globals.push(new GlobalAlloc({kind:"VTable",fields:[ty,null]}),
        new GlobalAlloc({kind:"TypeId",fields:{ty}}),new GlobalAlloc({kind:"VTable",fields:[ty,trait]}));
    TLV.set(setup(r),()=>{
        if(GlobalAlloc.from(AllocId.to_val(1)).vtable_allocation()!==null)throw Error("non-vtable");
        for(let i=0;i<r.globals.length;i++){
            const a=GlobalAlloc.from(AllocId.to_val(i));
            if(!(a instanceof GlobalAlloc))throw Error("bridge did not preserve the translated class");
            const n=a.vtable_allocation();
            if(a!==r.globals[i]||(i===1?n!==null:!n||AllocId.to_index(n)!==i))throw Error("bad alloc");
        }
        const bytes=new Read(new Uint8Array([0xff,0xee]));
        const u=read_target_uint(bytes),i=read_target_int(bytes);
        if(!u.ok||u.value!==(order===Endian.Little?0xeeffn:0xffeen)||!i.ok||i.value!==u.value)
            throw Error("short read");
        const negative=read_target_int(new Read(new Uint8Array(16).fill(255)));
        if(!negative.ok||negative.value!==-1n)throw Error("signed read");
        if(MachineInfo.target().pointer_width.bytes()!==8n||MachineInfo.target_pointer_width().bits()!==64n)
            throw Error("layout query");
    });
}
verify();
check(Endian.Little);
check(Endian.Big);
