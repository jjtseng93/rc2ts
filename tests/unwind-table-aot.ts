import {Writer,Sink,gimli,Format} from "../src/host-gimli";
import {ActionTable,Action,ActionKind,GccExceptTable,CallSiteTable,CallSite,TypeInfoTable} from "../output/rustc_codegen_cranelift/src/debuginfo/gcc_except_table";

export class Bytes implements Sink{
    readonly #data=new Uint8Array(8192);
    private used=0;
    contents(){return this.#data.subarray(0,this.used);}
    constructor(readonly little=true){}
    endian(){return this.little;}
    len(){return this.used;}
    write(bytes:Uint8Array){this.#data.set(bytes,this.used);this.used+=bytes.length;}
    write_at(offset:number,bytes:Uint8Array){
        if(offset<0||offset+bytes.length>this.len())throw Error("invalid offset");
        for(let i=0;i<bytes.length;i++)this.#data[offset+i]=bytes[i];
    }
}
export function run(){
    const types=TypeInfoTable.new(new gimli.DwEhPe(0));
    const a=types.add({Constant:17n}),b=types.add({Constant:33n});
    const actions=ActionTable.new();
    const first=actions.add(new Action(ActionKind.Catch(a),null));
    const last=actions.add(new Action(ActionKind.Catch(b),first));
    const sites=new CallSiteTable([new CallSite(1n,4n,24n,last)]);
    const table=new GccExceptTable(sites,actions,types);
    const sink=new Bytes();
    table.write(Writer.from(sink),{address_size:4,version:4,format:Format.Dwarf32});
    return sink.contents().join();
}
if(import.meta.main)console.log(run());
