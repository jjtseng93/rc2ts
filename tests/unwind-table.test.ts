import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {deriveRegistration} from "./derivation";
import {sourceOptions} from "../src/source-options";
import {hostCfg} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {gimliDep} from "./gimli-fixture";
import {Bytes,run} from "./unwind-table-aot";
import {Format,gimli,Writer,WriterError} from "../src/host-gimli";
import {Action,ActionKind,ActionTable,CallSite,CallSiteTable,GccExceptTable,TypeInfoTable}
    from "../output/rustc_codegen_cranelift/src/debuginfo/gcc_except_table";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_cranelift/src/debuginfo/gcc_except_table",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
test("typed length writers, table fields, renamed methods and constants on both targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-tables-"));
    try{
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const [arch,changed] of [["arm64",false],["x64",false],["x64",true]] as const){
            const deps=[await gimliDep(dir,changed)];
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",deps,undefined,undefined,new Map(),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file);
            if(changed){expect(()=>gen(src)).toThrow();continue;}
            const code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const renamed=gen(src.replaceAll("GccExceptTable","例外表").replaceAll("landing_pad","pad")
                .replaceAll("is_multiple_of(4)","is_multiple_of(8)").replace("type_info must be aligned","需要對齊🐈"));
            expect(renamed).toContain("class 例外表");
            expect(renamed).toContain("self.pad");
            expect(renamed).toContain("%8n");
            expect(renamed).toContain("需要對齊🐈");
            for(const [k,v] of [["self.actions.write(w)?","self.type_info.write(w)?"],["self.type_info.iter().rev()","self.type_info.iter()"],
                ["action_offset.0 + 1","action_offset.0 + 2"],["self.0 += bytes.len()","self.0 -= bytes.len()"]]){
                expect(src).toContain(k);
                expect(()=>gen(src.replace(k,v))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

const encoding={version:4,format:Format.Dwarf32,address_size:4};
test("rounding, reverse type table and growing LEB128 length prefixes",()=>{
    const actions=ActionTable.new(),sites=new CallSiteTable([]);
    const types=TypeInfoTable.new(new gimli.DwEhPe(0));
    const table=new GccExceptTable(sites,actions,types);
    const empty=new Bytes();
    table.write(Writer.from(empty),encoding);
    expect([...empty.contents()]).toEqual([255,255,1,0]);

    for(let n=1;n<=40;n++){
        types.add({Constant:BigInt(n)});
        const sink=new Bytes(false);
        sink.write(new Uint8Array(n%4));
        table.write(Writer.from(sink),encoding);
        const data=sink.contents();
        expect(data.length%4).toBe(0);
        expect([...data.slice(n%4,n%4+2)]).toEqual([255,0]);
        let pos=2+n%4,off=data[pos++];
        if(off>=128)off=(off&127)+128*data[pos++];
        expect(pos+off).toBe(data.length);
        expect(data[pos]).toBe(1);
        for(let i=0;i<n;i++){
            expect([...data.slice(data.length-4*(i+1),data.length-4*i)]).toEqual([0,0,0,i+1]);
        }
    }
});

test("signed backwards actions, 64-bit bounds and address encodings",()=>{
    const types=TypeInfoTable.new(new gimli.DwEhPe(4));
    const type=types.add({Constant:0x123456789abcdef0n});
    const actions=ActionTable.new(),kind=ActionKind.Catch(type);
    const a=actions.add(new Action(kind,null));
    const b=actions.add(new Action(kind,a));
    expect([a._0,b._0,actions.encoded_size()]).toEqual([0n,2n,4n]);
    const site=new CallSite(0xffff_ffff_ffff_ffffn,128n,127n,b);
    expect(site.encoded_size()).toBe(14n);
    const data=new Bytes(),w=Writer.from(data);
    actions.write(w);
    expect([...data.contents()]).toEqual([1,0,1,125]);
    types.write(w,encoding);
    expect(Buffer.from(data.contents().subarray(4)).toString("hex")).toBe("f0debc9a78563412");
    w.write_eh_pointer({Constant:8n},new gimli.DwEhPe(0x1a),8);
    expect([...data.contents().slice(-2)]).toEqual([252,255]);
    w.write_eh_pointer({Constant:0xffff_ffff_ffff_ffffn},new gimli.DwEhPe(9),8);
    expect(data.contents().at(-1)).toBe(127);
    w.write_eh_pointer({Constant:0x80n},new gimli.DwEhPe(1),8);
    expect([...data.contents().slice(-2)]).toEqual([128,1]);
    expect(gimli.leb128.write.sleb128_size(-(1n<<63n))).toBe(10n);
    expect(gimli.leb128.write.uleb128_size((1n<<64n)-1n)).toBe(10n);
    expect(()=>w.write_uleb128(1n<<64n)).toThrow("u64");
});

test("WriterError propagation and the dry-run unwrap are distinct",()=>{
    const sink=new Bytes(),w=Writer.from(sink);
    function failure(f:()=>void){
        try{f();}catch(e){return e;}
        throw Error("expected writer failure");
    }
    const types=TypeInfoTable.new(new gimli.DwEhPe(0));
    types.add({Symbol:{symbol:1n,addend:0n}});
    const error=failure(()=>types.write(w,encoding));
    expect(error).toBeInstanceOf(WriterError);
    expect(error).toEqual(new WriterError("InvalidAddress"));
    expect(error instanceof WriterError&&error.message).toBe("InvalidAddress");
    const outer=failure(()=>types.encoded_size(encoding));
    expect(outer).toBeInstanceOf(Error);
    expect(outer instanceof Error&&outer.cause).toBeInstanceOf(WriterError);
    const panic=new RangeError("unrelated");
    expect(failure(()=>gimli.write.unwrap(()=>{throw panic;}))).toBe(panic);
    for(const [tag,size,v,reason] of [[2,4,65536n,"ValueTooLarge"],[0,3,0n,"UnsupportedWordSize"],
        [0x20,4,1n,"UnsupportedPointerEncoding"]] as const){
        const error=failure(()=>w.write_eh_pointer({Constant:v},new gimli.DwEhPe(tag),size));
        expect(error).toEqual(new WriterError(reason));
        expect(error instanceof WriterError&&error.message).toBe(reason);
    }
    expect(sink.len()).toBe(0);
    const marker=new WriterError("downstream failure");
    class Reject extends Bytes{
        write(data:Uint8Array){if(this.len()===1)throw marker;super.write(data);}
    }
    const bad=new Reject();
    const table=new GccExceptTable(new CallSiteTable([]),ActionTable.new(),TypeInfoTable.new(new gimli.DwEhPe(0)));
    expect(failure(()=>table.write(Writer.from(bad),encoding))).toBe(marker);
    expect([...bad.contents()]).toEqual([255]);
});

test("JIT and Native agree on every byte including chain and alignment padding",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-gimli-"));
    try{
        const {causes:n,log:s}=auditProbe(dir,target);
        expect(n,s).toBe(0);
        const entry=join(import.meta.dir,"unwind-table-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        expect(run()).toBe("255,0,21,1,4,1,4,24,3,1,0,2,125,0,0,0,33,0,0,0,17,0,0,0");
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(run());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
