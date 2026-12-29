import {Writer as Sink,Format} from "../src/host-gimli";
import {ActionTable,Action,ActionKind,GccExceptTable,CallSiteTable,CallSite,TypeInfoTable} from "../output/rustc_codegen_cranelift/src/debuginfo/gcc_except_table";

import {Product} from "./relocation-aot";
import {gimli} from "../src/host-dwarf";
import {FuncId,DataId,SectionId} from "../output/rustc_codegen_cranelift/src/debuginfo/object.api";
import {type DebugContext,type Sections,type RangeList} from "../output/rustc_codegen_cranelift/src/debuginfo/emit.api";
import {emit,address_for_func,address_for_data,WriterRelocate} from "../output/rustc_codegen_cranelift/src/debuginfo/emit";
class List implements RangeList{
    clone(){return new List();}
}
export class Unit{
    ranges=this;
    unit=this;
    history:number[]=[];
    add(list:RangeList){this.history.push(1);return 13;}
    root(){return 19;}
    get_mut(root:number){this.history.push(root);return this;}
    set(attr:number,value:{RangeListRef:number}){this.history.push(attr,value.RangeListRef);}
    write(sections:Sections){
        const info=sections.get_mut(SectionId.DebugInfo)!;
        const str=sections.get_mut(SectionId.DebugStr)!;
        str.write(new Uint8Array([0x61,0]));
        info.write_offset(1n,SectionId.DebugStr,4);
        info.write_address(address_for_func(FuncId.from_u32(12)),8);
        info.write_eh_pointer(address_for_data(DataId.from_u32(5)),new gimli.DwEhPe(27),8);
        return this;
    }
    unwrap(){this.history.push(4);}
}
export class Context implements DebugContext{
    unit_range_list=new List();
    endian=true;
    dwarf=new Unit();
}
export class Module{
    get_address(name:{User:{namespace:number,index:number}}){
        return BigInt(name.User.namespace+1)*256n+BigInt(name.User.index);
    }
}
export function runException(){
    const types=TypeInfoTable.new(new gimli.DwEhPe(3));
    const catchType=types.add({Constant:0n}),actions=ActionTable.new();
    const entry=actions.add(new Action(ActionKind.Catch(catchType),null));
    const sites=new CallSiteTable([new CallSite(4n,1n,64n,entry)]);
    const writer=WriterRelocate.new(true);
    const table=new GccExceptTable(sites,actions,types);
    table.write(Sink.relocating(writer),{address_size:8,version:1,format:Format.Dwarf32});
    return writer.writer.into_vec().join();
}
export function runDebug(){
    let product=new Product(),ctx=new Context();
    emit(ctx,product);
    let w=WriterRelocate.new(false);
    w.write_address(address_for_data(DataId.from_u32(10)),4);
    w.write_address(address_for_func(FuncId.from_u32(8)),4);
    w.write_eh_pointer({Constant:7n},new gimli.DwEhPe(0x1b),8);
    return ctx.dwarf.history.join()+" "+product.log.join()+" "+product.writes.length+" "+w.relocate_for_jit(new Module()).join();
}
if(import.meta.main)console.log(runDebug(),runException());
