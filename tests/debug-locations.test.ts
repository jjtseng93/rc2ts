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
import {jitInterface} from "./gcc-fixture";
import {Inputs,run} from "./debug-locations-aot";
import {Location,type Lookup} from "../output/rustc_codegen_gcc/src/debuginfo.api";
import {Builder,CodegenCx} from "../output/rustc_codegen_gcc/src/debuginfo";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_gcc/src/debuginfo",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
const handles={
    ...jitInterface,
    lib:jitInterface.lib+"\nmod location; pub use location::Location;",
    context:jitInterface.context+`
impl<'ctx> Context<'ctx>{
    pub fn new_location<'a,S:AsRef<str>>(&'a self,filename:S,line:i32,col:i32,)->Location<'a>{unimplemented!()}
    pub fn set_debug_info(&self,value:bool){unimplemented!()}
}`,
    rvalue:jitInterface.rvalue+"\nimpl<'ctx> RValue<'ctx>{pub fn set_location(&self,loc:Location){unimplemented!()}}",
    location:`pub struct Location<'ctx>{marker:PhantomData<&'ctx Context<'ctx>>,ptr:*mut gccjit_sys::gcc_jit_location}
impl<'ctx> Location<'ctx>{
    pub fn null()->Self{Location{marker:std::marker::PhantomData,ptr:core::ptr::null_mut(),}}
}`,
};

test("resolve both cfg targets, trait signatures and location operations",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-location-"));
    try{
        const gcc=join(dir,"gccjit");
        await Bun.write(join(gcc,"Cargo.toml"),'[package]\nname="gccjit"\nversion="8.0.0"\nedition="2021"');
        for(const [k,v] of Object.entries(handles))await Bun.write(join(gcc,"src",k+".rs"),v);
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",[gcc],undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file),code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const changed=gen(src.replaceAll("lookup_debug_loc","查行號").replaceAll("_dbg_loc:","_位置:").replaceAll("(_dbg_loc);","(_位置);"));
            expect(changed).toContain("this.cx.查行號(pos)");
            expect(changed).toContain("set_location(_位置)");
            expect(()=>gen(src.replace("is_like_msvc","is_like_windows"))).toThrow();
            expect(()=>gen(src.replace("_discriminator: u32","_discriminator: Span"))).toThrow();
            expect(()=>gen(src.replace("Some(loc)","None"))).toThrow();
            expect(()=>gen(src.replace("set_location(","set_debug("))).toThrow();
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("empty inputs, signed ABI casts, debug handle presence and UTF-8 columns",()=>{
    const host=new Inputs(),file=host.file;
    const failed={...host,source_map(){return {lookup_line():Lookup{return {ok:false,error:file};}}}};
    const cx=new CodegenCx(host,()=>failed);
    expect(cx.lookup_debug_loc(500)).toEqual({file,line:0,col:0});
    expect(host.context.lookup_debug_loc(500)).toEqual({file,line:1,col:1});
    const large={
        name:file.name,lines(){return [0];},relative_position(pos:number){return pos;},
    };
    const session={...host,source_map(){return {lookup_line():Lookup{return {ok:true,value:{sf:large,line:0}};}}}};
    const wide=new CodegenCx<string,void>(host,()=>session);
    expect(new Builder(wide,null).dbg_loc(undefined,null,{lo(){return 0x7fffffff;}}).ptr).toEndWith(":-2147483648");
    const b=host.builder,loc=new Location<string>(null);
    b.set_dbg_loc(loc);
    expect(b.location).toBe(loc);
    expect(b.dbg_location_clone_with_discriminator(loc,0)).toBe(loc);
    b.clear_dbg_loc();
    expect(b.location).toBeNull();
    expect(run()).toBe("重對應🦀.rs:2:9/重對應🦀.rs:2:0");
});

test("debug source locations agree in JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-location-native-"));
    try{
        for(const name of [target,join(output,id+".api.ts")]){
            const {causes,log}=auditProbe(dir,name);expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"debug-locations-aot.ts"),expected=run();
        const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
