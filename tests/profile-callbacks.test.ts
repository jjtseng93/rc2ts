import {test,expect} from "bun:test";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {Recorder,Symbols,bytes,run} from "./profile-callbacks-aot";
import {LlvmSelfProfiler,selfprofile_before_pass_callback as start,selfprofile_after_pass_callback as end} from "../output/rustc_codegen_llvm/src/back/profiling";

const root=resolve(import.meta.dir,".."),file="rustc_codegen_llvm/src/back/profiling",interval="rustc_data_structures/src/profiling";
const read=(file:string)=>readFileSync(join(root,file),"utf8");

// Source-only dependency declarations for the isolated resolver. Runtime
// checks below exercise the ABI against a recorder, not these Rust snippets.
async function packages(dir:string){
    const pkg=async(name:string,version:string,lib:string)=>{
        const p=join(dir,name+"-"+version);
        await Bun.write(join(p,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"\n');
        await Bun.write(join(p,"src/lib.rs"),lib);
        return p;
    };
    const measure=await pkg("measureme","12.0.3",`
        pub mod event_id;
        pub use event_id::EventId;
        pub struct StringId(u64);
        pub enum StringComponent<'s>{Value(&'s str),Ref(StringId),}
        pub struct Profiler;
        pub struct TimingGuard<'a>(&'a Profiler);
        impl<'a> Drop for TimingGuard<'a>{fn drop(&mut self){}}
        impl Profiler {
            pub fn start_recording_interval_event<'a>(&'a self,event_kind:StringId,event_id:EventId,thread_id:u32,)->TimingGuard<'a>{TimingGuard(self)}
        }
    `);
    await Bun.write(join(measure,"src/event_id.rs"),String.raw`
        use crate::StringId;
        pub const SEPARATOR_BYTE:&str="\x1E";
        pub struct EventId(StringId);
        impl EventId{pub fn from_label(label:StringId)->Self{EventId(label)}}
    `);
    const demangle=await pkg("rustc-demangle","0.1.28",`
        use std::fmt;
        pub struct Demangle<'a>(&'a str);
        pub fn demangle(mut s:&str)->Demangle{Demangle(s)}
        impl<'a> fmt::Display for Demangle<'a>{fn fmt(&self,f:&mut fmt::Formatter)->fmt::Result{f.write_str(self.0)}}
    `);
    return [measure,demangle];
}

test("extern callbacks validate guard, stack order, symbol conversion and C pointers",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"ffi-events-"));
    try{
        await verifyPass({file:file+".rs"},(source,gen)=>{
            const code=gen(source.replaceAll("llvm_args_to_string_id","建立標籤").replaceAll("LLVM Pass","分析🦀").replaceAll("stack","事件"));
            expect(code).toContain("建立標籤(this.profiler");
            expect(code).toContain("this.事件.push(");
            expect(code).toContain("分析🦀");
            for(const [before,after] of [
                ["StringComponent::Ref(pass_name)","StringComponent::Ref(ir_name)"],
                ["TimingGuard::start","TimingGuard::none"],["push(TimingGuard","insert(TimingGuard"],
                ["pop()","remove(0)"],["*const c_char","*mut c_char"],["*mut c_void","*const c_void"],
                ["to_str()","to_string_lossy()"],[".as_slice()",".iter()"],["::demangle(","::try_demangle("],
                ["before_pass_callback(pass_name, ir_name)","before_pass_callback(ir_name, pass_name)"],
            ])expect(()=>gen(source.replace(before,after)),before).toThrow();
        },resolve(root,"../rust/library"),await packages(dir));
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("interval constructor and thread accessor count imports and cleanup",()=>{
    const src=read("compiler/"+interval+".rs");
    const imports=src.split("\n").filter(line=>line.includes("use measureme::")&&/EventId/.test(line)).join("\n");
    const a=src.indexOf("pub struct TimingGuard<"),b=src.indexOf("fn get_thread_id()");
    const selected=imports+src.slice(a,src.indexOf("\n    }",a)+6)+"}\n"+src.slice(b,src.indexOf("\n}",b)+2);
    expect(similarity(selected,read("output/"+interval+".interval.ts"))).toBeGreaterThanOrEqual(.60);
});

test("nested callbacks, scalar-safe splitting and panic before event allocation",()=>{
    const recorder=new Recorder(),symbols=new Symbols();
    using state=new LlvmSelfProfiler(recorder,symbols);
    const pass=bytes("內聯"),invalid=Uint8Array.of(0xff,0);
    expect(()=>start(state,invalid,pass)).toThrow("valid UTF-8");
    expect(()=>start(state,pass,invalid)).toThrow("valid UTF-8");
    expect(()=>start(state,pass,Uint8Array.of(97))).toThrow("unterminated C string");
    expect(recorder.events).toEqual([]);
    start(state,pass,bytes("((🦀, , _ZN3foo3barE)))"));
    start(state,pass,bytes("\uFEFF尾"));
    expect(symbols.names).toEqual(["🦀","","_ZN3foo3barE","\uFEFF尾"]);
    end(state);
    end(state);
    end(state);
    const first="內聯\x1e🦀\x1e\x1efoo::bar",second="內聯\x1e\uFEFF尾";
    expect(recorder.events).toEqual(["+"+first,"+"+second,"-"+second,"-"+first]);
    expect(recorder.tids[0]).toBeGreaterThan(0);
    expect(recorder.tids[0]).toBe(recorder.tids[1]);
});

test("profiling callbacks run under JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"profile-callbacks-"));
    try{
        for(const path of [file+".ts",file+".api.ts",interval+".interval.ts",interval+".intervals.ts"]){
            const {causes,log}=auditProbe(dir,join(root,"output",path));
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"profile-callbacks-aot.ts"),expected=run();
        const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);
