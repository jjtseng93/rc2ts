// Platform-specific Path conversions are emitted together. Only the
// selected branch is called. This also lets a host validate Windows
// spelling without trying to open a Windows file on a Unix filesystem.
import {bind,inside,print,read} from "./choice-head";
import {includes} from "./clock-inputs";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

function imports(scope:RecordScope,windows:boolean){
  for(const [name,target] of Object.entries({
    fs:"std::fs",io:"std::io",Path:"std::path::Path",PathBuf:"std::path::PathBuf",absolute:"std::path::absolute",
    OsStr:"std::ffi::os_str::OsStr",CString:"alloc::ffi::c_str::CString","std::ffi::OsString":"std::ffi::os_str::OsString",
  }))need(scope.find(name.split("::"))?.external===target,"unknown "+name);
  need(windows||scope.find(["std","os","unix","ffi","OsStrExt"])?.external==="std::os::unix::ffi::os_str::OsStrExt","missing OsStrExt");
  need(scope.primitive("bool")&&scope.prelude("AsRef"),"path traits");
  const dir=scope.find(["TempDir"]),builder=scope.find(["tempfile","Builder"]);
  need(dir?.name==="TempDir"&&dir.owner.id==="tempfile::dir"&&builder?.name==="Builder"&&builder.owner.id==="tempfile"&&
    builder.owner.registry?.startsWith("tempfile-3.")&&dir.owner.registry===builder.owner.registry,"unavailable tempfile provider");
  const source=builder.owner.packageTokens?.(),handle=dir.owner.packageTokens?.();
  need(source&&handle&&includes(handle,"pub fn path(&self)->&path::Path{self.path.as_ref()}")&&
    includes(handle,"impl Drop for TempDir{fn drop(&mut self){if !self.disable_cleanup{let _=remove_dir_all(self.path());}}}"),"TempDir contract");
  for(const pattern of [
    "const NUM_RETRIES:u32=65536;","const NUM_RAND_CHARS:usize=6;",
    'prefix:OsStr::new(".tmp"),suffix:OsStr::new(""),',
    "pub fn new()->Self{Self::default()}",
    "pub fn prefix<S:AsRef<OsStr>+?Sized>(&mut self,prefix:&'a S)->&mut Self{self.prefix=prefix.as_ref();self}",
    "pub fn suffix<S:AsRef<OsStr>+?Sized>(&mut self,suffix:&'b S)->&mut Self{self.suffix=suffix.as_ref();self}",
    "pub fn tempdir_in<P:AsRef<Path>>(&self,dir:P)->io::Result<TempDir>{util::create_helper(dir.as_ref(),self.prefix,self.suffix,self.random_len,|path|dir::create(path,self.permissions.as_ref(),self.disable_cleanup),)}",
  ])need(includes(source,pattern),"unexpected tempfile contract "+pattern);
}

function conversions(disk:Row,passthrough:Row){
  const x=read(disk,String.raw`#[cfg(windows)]pub fn @name(@p:&Path)->PathBuf{
    use std::ffi::OsString;use std::path;
    let mut components=@p.components();
    let prefix=match components.next(){Some(path::Component::Prefix(p))=>p,_=>return @p.to_path_buf(),};
    match prefix.kind(){
      path::Prefix::VerbatimDisk(disk)=>{
        let mut base=OsString::from(format!("{}:",disk as char));
        base.push(components.as_path());PathBuf::from(base)
      }
      path::Prefix::VerbatimUNC(server,share)=>{
        let mut base=OsString::from(r"\\");
        base.push(server);base.push(r"\");base.push(share);base.push(components.as_path());PathBuf::from(base)
      }
      _=>@p.to_path_buf(),
    }
  }`);
  read(passthrough,"#[cfg(not(windows))]pub fn @name(@p:&Path)->PathBuf{@p.to_path_buf()}",x);
  distinct([x.p[0],"components","prefix","path","PathBuf","windows","win"]);
  return {name:x.name[0],win:print(x,String.raw`namespace win{
    export function @name(@p:Path):PathBuf{
        let components=@p.components()
        let prefix=components.next()
        if(!path.Component.Prefix(prefix)){return @p.to_path_buf()}
        switch(prefix.kind()){
            case path.Prefix.VerbatimDisk:{
                let {disk}=prefix
                let base=OsString.from(format("{}:",disk))
                base.push(components.as_path())
                return PathBuf.from(base)
            }
            case path.Prefix.VerbatimUNC:{
                let {server,share}=prefix
                let base=OsString.from("\\\\")
                base.push(server)
                base.push("\\")
                base.push(share)
                base.push(components.as_path())
                return PathBuf.from(base)
            }
            default:return @p.to_path_buf()
        }
    }
}`),main:print(x,`export function @name(@p:Path):PathBuf{
    if(windows){return win.@name(@p)}
    return @p.to_path_buf()
}`)};
}

function linking(row:Row,outcome:Row){
  const r=read(outcome,"pub enum @type{@link,@copy,}");
  const x=read(row,`pub fn @name<P:AsRef<Path>,Q:AsRef<Path>>(@p:P,@q:Q,@flag:bool,)->io::Result<@type>{
    let @p=@p.as_ref();let @q=@q.as_ref();
    let err=match fs::hard_link(@p,@q){Ok(())=>return Ok(@type::@link),Err(err)=>err,};
    if err.kind()==io::ErrorKind::AlreadyExists{
      if !@flag{panic!(@@message,@q.display());}
      fs::remove_file(@q)?;
      if fs::hard_link(@p,@q).is_ok(){return Ok(@type::@link);}
    }
    fs::copy(@p,@q).map(|_|@type::@copy)
  }`,r);
  const msg=x.message[0];
  need(/^"[^"{}\\]*\{\}[^"{}\\]*\{err\}[^"{}\\]*"$/.test(msg),"invalid panic format");
  distinct([x.p[0],x.q[0],x.flag[0],"_"+x.p[0],"_"+x.q[0],"err","io","fs","panic",x.type[0]]);
  distinct([x.link[0],x.copy[0]]);
  return {name:x.name[0],type:x.type[0],decl:print(x,`export enum @type{
    @link,
    @copy,
}`),impl:print(x,`export function @name<P extends AsRef<Path>,Q extends AsRef<Path>>(
    _@p:P,_@q:Q,@flag:bool,
):io.Result<@type>{
    return io.run(async()=>{
        let @p=_@p.as_ref()
        let @q=_@q.as_ref()
        let err=fs.hard_link(@p,@q)
        if(await err.is_ok()){return @type.@link}
        if(await err.kind()===io.ErrorKind.AlreadyExists){
            if(!@flag){
                panic(@message,@q.display(),err)
            }
            await fs.remove_file(@q)
            if(await fs.hard_link(@p,@q).is_ok()){
                return @type.@link
            }
        }
        await fs.copy(@p,@q)
        return @type.@copy
    })
}`.replace("@message",()=>msg.replaceAll("@","\\x40")))};
}

function cStrings(unix:Row,windows:Row){
  const x=read(unix,`#[cfg(any(unix,all(target_os="wasi",target_env="p1")))]pub fn @name(@p:&Path)->CString{
    use std::ffi::OsStr;
    #[cfg(unix)]use std::os::unix::ffi::OsStrExt;
    #[cfg(all(target_os="wasi",target_env="p1"))]use std::os::wasi::ffi::OsStrExt;
    let @p:&OsStr=@p.as_ref();
    CString::new(@p.as_bytes()).unwrap()
  }`);
  read(windows,"#[cfg(windows)]pub fn @name(@p:&Path)->CString{CString::new(@p.to_str().unwrap()).unwrap()}",x);
  distinct([x.p[0],"windows","win","CString"]);
  return {name:x.name[0],main:print(x,`export function @name(_@p:Path):CString{
    if(windows){return win.@name(_@p)}
    let @p:OsStr=_@p.as_ref()
    return CString.new(@p.as_bytes()).unwrap()
}`),win:print(x,`namespace win{
    export function @name(@p:Path):CString{
        return CString.new(@p.to_str().unwrap()).unwrap()
    }
}`)};
}

function builder(decl:Row,impl:Row){
  const d=read(decl,"pub struct @type<'@a,'@b>{@field:tempfile::Builder<'@a,'@b>,}");
  const y=read(impl,"impl<'@a,'@b>@type<'@a,'@b> @@body",d);
  const m=sections(inside(y.body));
  need(!m.imports.length&&m.items.length===4,"builder methods");
  const [init,first,last,end]=m.items;
  const make=read(init.body,"pub fn @make()->Self{Self{@field:tempfile::Builder::new()}}",d);
  const names=[make.make[0]];
  function setter(row:Row){
    const a=read(row,"pub fn @name<S:AsRef<OsStr>+?Sized>(&mut self,@arg:&'@time S)->&mut Self{self.@field.@op(@arg);self}",d);
    need((a.op[0]==="prefix"&&a.time[0]===d.a[0])||(a.op[0]==="suffix"&&a.time[0]===d.b[0]),"builder setter");
    distinct([a.arg[0],"self"]);
    names.push(a.name[0]);
    return print(a,`        @name<S extends AsRef<OsStr>>(self:Self,@arg:S):Self{
            self.@field.@op(@arg)
            return self
        },`);
  }
  const a=setter(first.body),b=setter(last.body);
  const res=read(end.body,`pub fn @call<P:AsRef<Path>>(&self,@arg:P)->io::Result<TempDir>{
    let @arg=@arg.as_ref();
    #[cfg(windows)]for wait in @@start..@@stop{
      match self.@field.tempdir_in(@arg){
        Err(e) if e.kind()==io::ErrorKind::PermissionDenied=>{}
        t=>return t,
      }
      std::thread::sleep(std::time::Duration::from_millis(1<<wait));
    }
    self.@field.tempdir_in(@arg)
  }`,d);
  distinct([d.a[0],d.b[0],"S","P","Self"]);
  need(new Set([...names,res.call[0],"__proto__","constructor","prototype"]).size===7,"duplicate builder method");
  distinct([res.arg[0],"wait","self","windows","io","t","std"]);
  need(d.field[0]!=="__proto__"&&[res.start[0],res.stop[0]].every(s=>/^(?:0|[1-9]\d?)$/.test(s)&&Number(s)<=30),"retry bounds");
  return {name:d.type[0],decl:print(d,`export type @type<@a,@b>={
    @field:tempfile.Builder<@a,@b>,
}`),body:[print(make,`export const @type=impl()
function impl<@a,@b>(){
    type Self=@type<@a,@b>
    return {
        @make():Self{
            return {@field:tempfile.Builder.new()}
        },`),a,b,print(res,`        async @call<P extends AsRef<Path>>(self:Self,_@arg:P):Promise<TempDir>{
            let @arg=_@arg.as_ref()
            if(windows){
                for(let wait=${res.start[0]};wait<${res.stop[0]};wait++){
                    let t=self.@field.tempdir_in(@arg)
                    if(await t.kind()!==io.ErrorKind.PermissionDenied){return t.unwrap()}
                    await std.thread.sleep(std.time.Duration.from_millis(1 << wait))
                }
            }
            return self.@field.tempdir_in(@arg).unwrap()
        }
    }
}`)].join("\n")};
}

export function pathModule(t:Row,{scope}:RecordIndex,cfg:ReadonlySet<string>){
  const m=sections(t),windows=cfg.has("windows");
  if(!bind(m.imports,"use std::ffi::{CString,OsStr};use std::path::{Path,PathBuf,absolute};use std::{fs,io};use tempfile::TempDir;"))return;
  need(m.items.length===9&&windows!==cfg.has("unix"),"filesystem items");
  const [win,pass,enumDef,link,unix,cwin,canonical,temp,impl]=m.items.map(i=>i.body);
  const path=conversions(win,pass),links=linking(link,enumDef),c=cStrings(unix,cwin),dir=builder(temp,impl);
  const f=read(canonical,`#[inline]pub fn @name<P:AsRef<Path>>(@arg:P)->io::Result<PathBuf>{
    fs::canonicalize(&@arg).or_else(|_|absolute(&@arg))
  }`);
  const api="OsString,path,format,std,CString,OsStr,Path,PathBuf,absolute,fs,io,tempfile,TempDir,AsRef,bool,panic";
  distinct([...api.split(","),"win","impl","windows",...[path.name,links.type,links.name,c.name,f.name[0],dir.name].map(typeName)]);
  distinct([f.arg[0],"fs","absolute"]);
  imports(scope,windows);
  const code=[path.win,path.main,links.decl,links.impl,c.main,c.win,
    print(f,`export function @name<P extends AsRef<Path>>(@arg:P):io.Result<PathBuf>{
    return fs.canonicalize(@arg).or_else(_=>absolute(@arg))
}`),dir.decl,dir.body];
  const out=[...m.header,'import {'+api+'} from "@rc2ts/fs";',"const windows="+windows];
  for(const [i,x] of m.items.entries())out.push("",...x.docs,...x.comments,code[i]);
  return [...out,...m.footer,""].join("\n");
}
