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
import {captureDebug} from "../src/linked";
import {SessionGlobals,SESSION_GLOBALS} from "../src/text-symbol";
import {MaybeRelSourceLoc,Text,Component,Path} from "../src/host-debug-lines";
import {State,Tcx,Pos,Code,Input,locations,lines} from "./debug-lines-aot";
import {HygieneData,session,walk_chain_collapsed} from "../output/rustc_span/src/hygiene.locations";
import {FileName,FuncId,SourceFileHashAlgorithm} from "../output/rustc_codegen_cranelift/src/debuginfo/line_info.api";
import {get_span_loc,add_source_file,add_dbg_loc,create_debug_lines} from "../output/rustc_codegen_cranelift/src/debuginfo/line_info";

const root=resolve(import.meta.dir,".."),id="rustc_codegen_cranelift/src/debuginfo/line_info",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");
const hygiene=join(output,"rustc_span/src/hygiene.locations.ts");

async function inputs(dir:string,drift:boolean){
    async function dep(name:string,version:string,source:string){
        const path=join(dir,name);
        await Bun.write(join(path,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"');
        await Bun.write(join(path,"src/lib.rs"),source);
        return path;
    }
    const module=await dep("cranelift-module","0.138.0","pub struct FuncId(u32);");
    const codegen=await dep("cranelift-codegen","0.138.0",`pub mod ir;pub mod binemit;pub struct Context;
        impl Context{pub fn compiled_code(&self)->Option<&CompiledCode>{unimplemented!()}}
        pub struct MachSrcLoc{pub start:CodeOffset,pub end:CodeOffset,pub loc:MaybeRelSourceLoc,}
        impl Buffer{
            pub fn get_srclocs_sorted(&self)->&[MachSrcLoc]{unimplemented!()}
            pub fn total_size(&self)->CodeOffset{unimplemented!()}
        }`);
    await Bun.write(join(codegen,"src/binemit.rs"),"pub type CodeOffset=u32;");
    await Bun.write(join(codegen,"src/ir.rs"),`pub struct SourceLoc(u32);
        impl SourceLoc{
            pub fn new(bits:u32)->Self{Self(bits)}
            pub fn bits(self)->u32{self.0}
        }
        impl Default for SourceLoc{fn default()->Self{Self(0x7fff_ffff)}}
        impl MaybeRelSourceLoc{
            const REL_BIT:u32=0x8000_0000;
            pub fn is_abs(&self)->bool{self.0&Self::REL_BIT==0}
            pub fn as_abs(&self)->SourceLoc{assert!(self.is_abs());SourceLoc(self.0)}
        }`);
    const gimli=await dep("gimli","0.33.0","pub mod write;");
    await Bun.write(join(gimli,"src/write.rs"),`
        pub struct FileInfo{pub timestamp:u64,pub size:u64,pub md5:[u8;16],pub source:Option<LineString>,}
        pub struct FileId(usize);pub struct LineProgram;pub struct LineStringTable;pub enum LineString{}
        impl LineProgram{
            pub fn encoding(&self)->Encoding{unimplemented!()}
            pub fn default_directory(&self)->DirectoryId{unimplemented!()}
            pub fn add_directory(&mut self,directory:LineString)->DirectoryId{unimplemented!()}
            pub fn add_file(&mut self,file:LineString,directory:DirectoryId,info:Option<FileInfo>,)->FileId{unimplemented!()}
            pub fn begin_sequence(&mut self,address:Option<Address>){}
            pub fn end_sequence(&mut self,address_offset:u64){}
            pub fn row(&mut self)->&mut LineRow{unimplemented!()}
            pub fn generate_row(&mut self){}
        }
        impl LineString{
            pub fn new(v:V)->Self{if encoding.version<=${drift?3:4}{LineString::String(val)}else{LineString::LineStringRef(line_strings.add(val))}}
        }
    `);
    return [module,codegen,gimli];
}

test("verify upstream locations, line program interfaces, names and Unix cfg",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-lines-"));
    try{
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const [arch,changed] of [["arm64",false],["x64",false],["arm64",true]] as const){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",await inputs(dir,changed),undefined,undefined,new Map(),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file);
            if(changed){expect(()=>gen(src)).toThrow("encoding");continue;}
            const code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            expect(gen(src.replaceAll("get_span_loc","lookup_span"))).toContain("export function lookup_span(");
            for(const [a,b] of [["u64::from(col.to_u32()) + 1","u64::from(col.to_u32()) + 2"],
                ["address_for_func(func_id)","address_for_data(func_id)"],["func_end = end;","func_end = start;"]]){
                expect(()=>gen(src.replace(a,b))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},210_000);

test("collapse only marked call sites, stop at the function, restore the current session",()=>{
    const span=new Pos(3,111),to=new Pos(0,0),events:{pattern:string;args:unknown[]}[]=[];
    const globals=SessionGlobals.new(0,[],null);
    session.bind(globals,locations());
    expect(()=>session.bind(globals,locations())).toThrow("duplicate");
    SESSION_GLOBALS.set(globals,()=>{
        captureDebug(events);
        try{
            expect(walk_chain_collapsed(span,to).lo()).toBe(101);
            expect(events).toHaveLength(9);
            expect(events[0].args).toEqual([span,to]);
        }finally{captureDebug();}
        expect(walk_chain_collapsed(span,new Pos(1,0)).lo()).toBe(108);
        expect(walk_chain_collapsed(span,new Pos(3,0))).toBe(span);
        expect(()=>HygieneData.with(()=>walk_chain_collapsed(span,to))).toThrow("nested mutable borrow");
        expect(()=>walk_chain_collapsed(new Pos(8,0),to)).toThrow();
        expect(()=>SESSION_GLOBALS.set(SessionGlobals.new(0,[],null),()=>walk_chain_collapsed(span,to))).toThrow("missing session hygiene data");
        expect(walk_chain_collapsed(span,to).lo()).toBe(101);
    });
});

test("preserve Unix bytes and special components without normalizing source names",()=>{
    const names=[
        ["./src/./🙂.rs/.","./src","🙂.rs"],
        ["///src////a.文件","///src","a.文件"],
        ["///x/","/","x"],
        ["./x",".","x"],
        ["../a/../x","../a/..","x"],
        ["file","","file"],
    ];
    for(const [path,dir,name] of names){
        const components=new Path(Buffer.from(path)).components();
        expect(Buffer.from(components.next_back()!.value.as_bytes()).toString()).toBe(name);
        expect(components.as_path().display()).toBe(dir);
    }
    const d=new Path(Buffer.from("./x")).components();
    expect(d.next_back()?.kind).toBe(Component.Normal);
    expect(d.next_back()?.kind).toBe(Component.CurDir);
    expect(d.next_back()).toBeNull();
    const s=new State(),t=new Tcx();
    t.input.filename=new Uint8Array([255,47,239,187,191,192]);
    add_source_file(s,t,t.input);
    expect(s.lines.strings[0]).toEqual(new Uint8Array([255]));
    expect(s.lines.strings[1]).toEqual(new Uint8Array([239,187,191,192]));
    for(const path of ["",".","./","..","dir/..","/"]){
        const f=new Input();
        f.filename=new Uint8Array(Buffer.from(path));
        expect(()=>add_source_file(new State(),t,f)).toThrow("invalid filename");
    }
});

test("cache keys use the full stable ID and hash, v4 inline names, MD5 and embedded UTF-8",()=>{
    const s=new State(),t=new Tcx(),f=t.input;
    f.stable_id=(1n<<127n)+4n;
    f.src_hash.value[0]=19;
    expect(add_source_file(s,t,f)).toBe(0);
    const clone=new Input();
    clone.stable_id=f.stable_id;
    clone.src_hash.value[0]=19;
    expect(add_source_file(s,t,clone)).toBe(0);
    expect(s.lines.files).toHaveLength(1);
    const info=s.lines.files[0].info!;
    expect(info.md5[0]).toBe(19);
    expect(info.source).toEqual({String:new Uint8Array(Buffer.from("😊a\n🙂b"))});
    clone.src_hash.value[31]=128;
    clone.src_hash.kind=SourceFileHashAlgorithm.Sha256;
    clone.src=null;
    clone.remote=new Text("中🥐");
    s.lines.version=4;
    expect(add_source_file(s,t,clone)).toBe(1);
    expect(t.ensure).toBe(1);
    expect(s.lines.files[1].info?.source).toEqual({String:new Uint8Array(Buffer.from("中🥐"))});
    expect(s.lines.files[1].name).toEqual({String:new Uint8Array(Buffer.from("🙂.rs"))});
    expect(s.lines.file_has_md5).toBe(false);
    clone.src_hash.value[31]=0;
    clone.remote=null;
    expect(add_source_file(s,t,clone)).toBe(2);
    expect(s.lines.files[2].info).toBeNull();
    const anon=new Input();
    anon.name={kind:FileName.Custom,prefer_remapped_unconditionally(){return {to_string(){return new Text("匿名🎵");}};}};
    add_source_file(s,t,anon);
    expect(s.lines.files[3]).toEqual({name:{String:new Uint8Array(Buffer.from("匿名🎵"))},dir:0,info:null});
});

test("byte columns, repeated locations, unknown lines and machine-code padding",()=>{
    const s=new State(),t=new Tcx(),c=new Code(),id=FuncId.from_u32(14);
    const globals=SessionGlobals.new(0,[],null);
    session.bind(globals,locations());
    using scope=SESSION_GLOBALS.enter(globals);
    expect(get_span_loc(s,t,new Pos(0,0),new Pos(0,110))).toEqual([0,2n,5n]);
    t.missing=true;
    expect(get_span_loc(s,t,new Pos(0,0),new Pos(0,110))).toEqual([0,0n,0n]);
    const line=1n<<63n;
    expect(add_dbg_loc(s,0,line,5n).bits()).toBe(0);
    expect(add_dbg_loc(s,0,line,5n).bits()).toBe(0);
    expect(add_dbg_loc(s,0,line+1n,5n).bits()).toBe(1);
    c.rows=[{start:4,end:21,loc:new MaybeRelSourceLoc(1)},{start:23,end:36,loc:new MaybeRelSourceLoc(0x7fff_ffff)}];
    expect(create_debug_lines(s,s,id,c)).toBe(48);
    expect(s.lines.end).toBe(36n);
    expect(s.lines.addr).toEqual({Symbol:{symbol:14n,addend:0n}});
    expect(s.lines.rows).toEqual([{address_offset:4n,file:0,line:line+1n,column:5n},{address_offset:23n,file:41,line:29n,column:23n}]);
    c.rows=[];
    c.size=0;
    expect(()=>create_debug_lines(s,s,id,c)).toThrow("assertion failed");
    expect(()=>new MaybeRelSourceLoc(0x8000_0001).as_abs()).toThrow("relative");
});

test("generated lines, hygiene and combined native writer",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-lines-"));
    try{
        for(const f of [hygiene,target,target.replace(/\.ts$/,".api.ts")]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"debug-lines-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        expect(lines()).toBe("48 31 2 3 41 🙂.rs");
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(lines());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
