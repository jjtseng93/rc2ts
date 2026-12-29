import {expect,test,spyOn} from "bun:test";
import {join} from "node:path";
import {existsSync,linkSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync,mkdirSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {hostCfg} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {io,Path,TempDir} from "../src/host-fs";
import {TempDirBuilder,LinkOrCopy,link_or_copy,path_to_c_string,try_canonicalize} from "../output/rustc_fs_util/src/lib";
import {implDrop,MaybeTempDir} from "../output/rustc_data_structures/src/temp_dir";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),file=join(compiler,"rustc_fs_util/src/lib.rs");
const read=(path:string)=>readFileSync(path,"utf8"),source=read(file),target=join(root,"output/rustc_fs_util/src/lib.ts");
function workdir(){return mkdtempSync(join(tmpdir(),"rc2ts-fs-"));}

// Registry fixture mirrors the imported surface. Batch generation checks
// the same signatures against the locked dependency.
async function provider(work:string){
  const dep=join(work,"tempfile-3.27.0");
  await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tempfile"\nversion="3.27.0"\nedition="2021"\n');
  await Bun.write(join(dep,"src/dir.rs"),`
    pub struct TempDir{path:Box<Path>,disable_cleanup:bool}
    impl TempDir{pub fn path(&self)->&path::Path{self.path.as_ref()}}
    impl Drop for TempDir{fn drop(&mut self){if !self.disable_cleanup{let _=remove_dir_all(self.path());}}}
  `);
  await Bun.write(join(dep,"src/lib.rs"),`
    mod dir;pub use crate::dir::TempDir;
    const NUM_RETRIES:u32=65536;
    const NUM_RAND_CHARS:usize=6;
    pub struct Builder<'a,'b>{prefix:&'a OsStr,suffix:&'b OsStr,random_len:usize}
    impl Default for Builder<'_, '_>{
        fn default()->Self{Builder{prefix:OsStr::new(".tmp"),suffix:OsStr::new(""),random_len:NUM_RAND_CHARS,}}
    }
    impl<'a,'b> Builder<'a,'b>{
        pub fn new()->Self{Self::default()}
        pub fn prefix<S:AsRef<OsStr>+?Sized>(&mut self,prefix:&'a S)->&mut Self{self.prefix=prefix.as_ref();self}
        pub fn suffix<S:AsRef<OsStr>+?Sized>(&mut self,suffix:&'b S)->&mut Self{self.suffix=suffix.as_ref();self}
        pub fn tempdir_in<P:AsRef<Path>>(&self,dir:P)->io::Result<TempDir>{
            util::create_helper(dir.as_ref(),self.prefix,self.suffix,self.random_len,|path|dir::create(path,self.permissions.as_ref(),self.disable_cleanup),)
        }
    }
  `);
  return dep;
}

test("paired cfg conversions and retry bounds resolve the external builder",async()=>{
  const work=workdir();
  try{
    const dep=await provider(work),{targets}=sourceOptions(["--compiler-targets"]);
    for(const [arch,os] of [["arm64","linux"],["x64","linux"],["x64","windows"]]){
      const db=moduleIndex(compiler,work,hostCfg(arch,os),new Map(),"../rust/library",[dep],undefined,undefined,undefined,targets);
      const dest=db.target(file);
      const render=(s:string)=>translate(s,dest,db.resolver(file,dest,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(os==="windows"){
        expect(ts).toContain("const windows=true");
        const windows=join(work,"windows.ts");
        await Bun.write(windows,ts.replace('"@rc2ts/fs"',JSON.stringify(join(root,"src/host-fs.ts"))));
        const mod:typeof import("../output/rustc_fs_util/src/lib")=await import(windows);
        const fix=(s:string)=>mod.fix_windows_verbatim_for_gcc(new Path(s));
        expect(fix("\\\\?\\d:\\資料🌱\\")).toBe("D:\\資料🌱");
        expect(fix("\\\\?\\D:\\")).toBe("D:\\");
        expect(fix("\\\\?\\UNC\\server\\share\\x")).toBe("\\\\server\\share\\x");
        for(const p of ["D:\\","\\\\?\\C:/x","\\\\?\\D:s","\\\\?\\其他","//?/D:/a"])expect(fix(p)).toBe(p);
        const cfg=mod.TempDirBuilder.new(),make=cfg.builder.tempdir_in.bind(cfg.builder);
        let calls=0;
        cfg.builder.tempdir_in=p=>++calls<3?io.run(async()=>{throw Object.assign(Error("permission"),{code:"EACCES"});}):make(p);
        using dir=TempDir.own(await mod.TempDirBuilder.tempdir_in(cfg,new Path(work)));
        expect(calls).toBe(3);
        expect(existsSync(dir.path())).toBe(true);
        await expect(mod.TempDirBuilder.tempdir_in(cfg,new Path(join(work,"absent")))).rejects.toThrow();
        expect(calls).toBe(4);
        continue;
      }
      expect(read(target)).toEndWith(ts);
      if(arch==="x64")continue;
      const changed=render(source.replace("1..11","2..5").replaceAll("link_or_copy","複製").replace("already exists","檔案已存在📁"));
      expect(changed).toContain("wait=2;wait<5");
      expect(changed).toContain("export function 複製");
      expect(changed).toContain("檔案已存在📁");
      for(const mutant of [source.replace("VerbatimDisk","Disk"),source.replace("!allow_overwrite","allow_overwrite"),
        source.replace("self.builder.prefix","self.builder.suffix"),source.replace("1 << wait","1 >> wait"),
        source.replace("use tempfile::TempDir;","use other::TempDir;")])expect(()=>render(mutant)).toThrow();
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("directory ownership only moves once and keep survives Drop",async()=>{
  const work=workdir();
  try{
    const cfg=TempDirBuilder.new(),base=new Path(work);
    TempDirBuilder.prefix(cfg,new Path("資料🌱"));
    TempDirBuilder.suffix(cfg,new Path(".dir"));
    const first=await TempDirBuilder.tempdir_in(cfg,base);
    const dir=TempDir.own(first),name=dir.path();
    expect(name).toMatch(/資料🌱[a-zA-Z0-9]{6}\.dir$/);
    // @ts-expect-error a path cannot claim ownership
    expect(()=>TempDir.own(work)).toThrow();
    expect(()=>TempDir.own(Symbol())).toThrow();
    expect(()=>TempDir.own(first)).toThrow();
    expect(existsSync(work)).toBe(true);
    const next=TempDir.own(await TempDirBuilder.tempdir_in(cfg,base));
    expect(next.path()).not.toBe(name);
    const kept=next.keep();
    next[Symbol.dispose]();
    expect(existsSync(kept)).toBe(true);
    implDrop.drop(MaybeTempDir.new(dir,false));
    dir[Symbol.dispose]();
    expect(()=>dir.keep()).toThrow();
    expect(existsSync(name)).toBe(false);
    await expect((async()=>{
      using auto=TempDir.own(await TempDirBuilder.tempdir_in(cfg,base));
      writeFileSync(join(auto.path(),"x"),"bytes");
      throw Error("unwind");
    })()).rejects.toThrow("unwind");
    expect(readdirSync(work).length).toBe(1);
    await expect(TempDirBuilder.tempdir_in(cfg,new Path(join(work,"absent")))).rejects.toThrow();
  }finally{rmSync(work,{recursive:true,force:true});}
});

test("mkdir collisions retry without deleting the existing directory",async()=>{
  const work=workdir(),old=join(work,".tmp000000");
  try{
    mkdirSync(old);
    const api:{randomUUIDv7:()=>string}=Bun;
    const random=spyOn(api,"randomUUIDv7");
    try{
      random.mockReturnValueOnce("00000000-0000-7000-8000-000000000000");
      using auto=TempDir.own(await TempDirBuilder.tempdir_in(TempDirBuilder.new(),new Path(work)));
      expect(auto.path()).not.toBe(old);
      expect(random.mock.calls.length).toBeGreaterThan(1);
    }finally{random.mockRestore();}
    expect(existsSync(old)).toBe(true);
  }finally{rmSync(work,{recursive:true,force:true});}
});

test("hard-link fallback, overwrite, CString and absolute paths",async()=>{
  const work=workdir();
  try{
    const p=new Path(join(work,"🌱")),q=new Path(join(work,"副本")),missing=new Path(join(work,"absent"));
    expect(path_to_c_string(p).as_bytes_with_nul()).toEqual(Uint8Array.from(Buffer.from(p.text+"\0")));
    expect(()=>path_to_c_string(new Path("abc\0def"))).toThrow();
    expect(()=>new Path("\ud800")).toThrow();
    expect(await try_canonicalize(missing).unwrap()).toBe(missing.text);
    writeFileSync(p.text,"one");
    let links=true;
    try{linkSync(p.text,join(work,"test"));}catch{links=false;}
    const mode=await link_or_copy(p,q,false).unwrap();
    expect(mode).toBe(links?LinkOrCopy.Link:LinkOrCopy.Copy);
    writeFileSync(p.text,"two");
    expect(read(q.text)).toBe(links?"two":"one");
    if(links)await expect(link_or_copy(p,q,false).unwrap()).rejects.toThrow("already exists");
    expect(await link_or_copy(p,q,true).unwrap()).toBe(mode);
    expect(read(q.text)).toBe("two");
    if(links)expect(statSync(p.text).ino).toBe(statSync(q.text).ino);
    await expect(link_or_copy(missing,new Path(join(work,"none")),false).unwrap()).rejects.toThrow();
  }finally{rmSync(work,{recursive:true,force:true});}
});

test("filesystem caller JIT and native",()=>{
  const work=workdir();
  try{
    expect(auditProbe(work,target).causes).toBe(0);
    const caller=join(import.meta.dir,"fs-builder-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller],{cwd:work}),run=Bun.spawnSync([native.probe],{cwd:work});
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(run.stdout.toString()).toContain("true true 🌱");
    expect(run.stdout.toString()).toContain("測試");
    expect(readdirSync(work).some(x=>x.startsWith("資料🌱"))).toBe(false);
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);
