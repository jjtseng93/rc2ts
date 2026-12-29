import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {abiIntegerFragment} from "../src/abi-integer-fragment";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";
import {run,Kind,Layout,Session} from "./enum-tags-aot";
import {wants_c_like_enum_debuginfo,tag_base_type} from "../output/rustc_codegen_ssa/src/debuginfo/mod";
import {ty,Variants,TagEncoding,IntegerExt} from "../output/rustc_codegen_ssa/src/debuginfo/mod.api";
import {Integer,Primitive,Float,Signedness,Size} from "../output/rustc_abi/src/lib.scalars";
import {IntegerImpl} from "../output/rustc_abi/src/lib.partial";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_ssa/src/debuginfo/mod",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");

test("retain public module path, target queries and tag conversions on both hosts",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-tags-"));
    try{
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",[],undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            const resolver=db.resolver(file,target,dep=>existsSync(db.target(dep))?read(db.target(dep)):undefined,true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file),code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const changed=gen(src.replaceAll("tag_base_type_opt","判斷").replaceAll("adt_def","adt"));
            expect(changed).toContain("判斷(tcx,");
            expect(changed).toContain("adt.is_enum()");
            expect(()=>gen(src.replace("pub mod","mod"))).toThrow();
            expect(()=>gen(src.replace("Signedness::Unsigned","Signedness::Signed"))).toThrow();
            expect(()=>gen(src.replace("Integer::I8","Integer::I16"))).toThrow();
            expect(()=>gen(src.replace("variants().len()","variants().count()"))).toThrow();
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("integer size rules come from ordered result arms and preserve the input error",async()=>{
    const a=await abiIntegerFragment();
    expect(a.ts).toBe(read(a.target));
    const src=read(join(compiler,"rustc_abi/src/lib.rs"));
    expect((await abiIntegerFragment(src.replace("8 => Ok(Integer::I8)","8 => Ok(Integer::I16)"))).ts).toContain("8n? Ok(Integer.I16)");
    for(const [index,n] of [8,16,32,64,128].entries()){
        expect(IntegerImpl.from_size(Size.from_bits(BigInt(n)))).toEqual({ok:true,value:index});
    }
    expect(IntegerImpl.from_size(Size.from_bits(80n))).toEqual({ok:false,error:"rust does not support integers with 80 bits"});
    const tcx=new Session();
    for(const [kind,uns,sig] of [
        [Integer.I8,tcx.types.u8,tcx.types.i8],[Integer.I16,tcx.types.u16,tcx.types.i16],
        [Integer.I32,tcx.types.u32,tcx.types.i32],[Integer.I64,tcx.types.u64,tcx.types.i64],
        [Integer.I128,tcx.types.u128,tcx.types.i128],
    ] as const){
        expect(IntegerExt(kind).to_ty(tcx,Signedness.Unsigned)).toBe(uns);
        expect(IntegerExt(kind).to_ty(tcx,Signedness.Signed)).toBe(sig);
    }
});

test("direct tags preserve signs and niche tags reinterpret the bits",()=>{
    const cx=new Session(),l=new Layout(),wants=()=>wants_c_like_enum_debuginfo(cx,l),base=()=>tag_base_type(cx,l);
    expect(wants()).toBe(true);
    l.ty.adt.enumeration=false;
    expect(wants()).toBe(false);expect(base).toThrow();
    l.ty.adt.enumeration=true;l.ty.adt.fields=1;
    expect(wants()).toBe(false);
    l.ty.adt.fields=0;l.ty.adt.countVariants=0;l.which=Variants.Empty;
    expect(wants()).toBe(false);expect(base).toThrow("🦀型別");
    l.ty.adt.countVariants=1;l.which=Variants.Single;
    expect(wants()).toBe(true);expect(base).toThrow("🦀型別");
    l.size=Size.ZERO;
    expect(wants()).toBe(false);
    l.which=Variants.Multiple;l.ty=new Kind(32,ty.Coroutine);
    expect(wants()).toBe(false);
    l.tag.set(Primitive.Int(Integer.I32,Signedness.Signed));
    expect(base()).toBe(cx.types.u32);
    l.encoding=TagEncoding.Direct;
    expect(base()).toBe(cx.types.i32);
    l.encoding=TagEncoding.Niche;l.tag.set(Primitive.Float(Float.X87F80));
    expect(base).toThrow("Result::unwrap");
    expect(run()).toBe("tags/2");
});

test("integer, layout and enum providers work together under JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-tags-native-"));
    try{
        for(const name of [id,id+".api","rustc_middle/src/ty/layout.tags","rustc_middle/src/ty/layout.integer","rustc_abi/src/lib.partial"]){
            const {causes,log}=auditProbe(dir,join(output,name+".ts"));expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"enum-tags-aot.ts"),expected=run();
        const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);
