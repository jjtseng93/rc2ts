// Project the session-directory, timestamp and file-replacement operations
// reached by the consumer. Private helpers are looked up on their owner.
import {print,read,type Captures} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {modulePath} from "./modules";
import {typeName} from "./record-fields";
import {stringToken} from "./record-code";
import type {RecordScope,RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function providers(s:RecordScope,ctx:RecordIndex){
  const base=definition(s,"BaseNString","struct","rustc_data_structures::base_n");
  need(definition(s,"ToBaseN","trait",base.id)===base&&
    definition(s,"CASE_INSENSITIVE","const",base.id)===base&&
    definition(s,"base_n::CASE_INSENSITIVE","const",base.id)===base,"radix bindings");
  const actual=ctx.load(base);
  need(actual?.includes("export class U64 extends ToBaseN")&&actual.includes("export const {deref}:")&&
    actual.includes("to_base_fixed_len(base: usize): BaseNString"),"missing base conversion");
  for(const [local,target] of Object.entries({
    Path:"std::path::Path",PathBuf:"std::path::PathBuf",Duration:"core::time::Duration",
    SystemTime:"std::time::SystemTime",UNIX_EPOCH:"std::time::UNIX_EPOCH",io:"std::io",std_fs:"std::fs",
  }))need(s.find([local])?.external===target,"filesystem contracts "+local);
  const debug=s.find(["debug"]);
  need(debug?.kind==="macro"&&debug.name==="debug"&&debug.owner.id==="tracing::macros"&&
    debug.owner.registry?.startsWith("tracing-0.1."),"missing trace macro");
  return base;
}
function literal(row:string[]){
  const s=stringToken(row[0]);
  need(s!==undefined,"expected text");
  return JSON.stringify(s).replaceAll("@","\\x40");
}

export function sessionFiles(ctx:RecordIndex,caller:Captures){
  const owner=ctx.scope.parent?.();
  need(owner,"missing test provider");
  const base=providers(owner,ctx);
  const {items}=sections(owner.source().tokens);
  const source=[
    "use std::fs as std_fs;use std::io;use std::path::{Path,PathBuf};use std::time::{Duration,SystemTime,UNIX_EPOCH};",
    "use rustc_data_structures::base_n::{BaseNString,CASE_INSENSITIVE,ToBaseN};use rustc_data_structures::base_n;",
    "use tracing::debug;",
  ];
  const out=['import {std_fs,Path,PathBuf,Duration,SystemTime,UNIX_EPOCH,u64,debug,bool,Option,Some,None,Result,Err,Ok,str,io} from "@rc2ts/fs";',
    'import {BaseNString,CASE_INSENSITIVE,U64} from "'+modulePath(owner.file,base.file.replace(/\.rs$/,".ts"))+'";'];
  const names=["std_fs","Path","PathBuf","Duration","SystemTime","UNIX_EPOCH","u64","debug","bool","Option",
    "Some","None","Result","Err","Ok","str","io","BaseNString","CASE_INSENSITIVE","U64"];
  function input(name:string){
    const d=items.filter(({body:r})=>(r[0]==="fn"||r[0]==="const")&&r[1]===typeName(name));
    need(d.length===1,"unexpected declaration "+name);
    names.push(name);
    source.push(d[0].body.join(" "));
    return d[0].body;
  }
  const lock=read(input("LOCK_FILE_EXT"),"const LOCK_FILE_EXT:&str=@@suffix;");
  read(input("INT_ENCODE_BASE"),"const INT_ENCODE_BASE:usize=base_n::CASE_INSENSITIVE;");
  out.push("const LOCK_FILE_EXT: str="+literal(lock.suffix)+";","const INT_ENCODE_BASE=CASE_INSENSITIVE;","");
  const f=read(input(caller.find[0]),`fn @find<I>(@iter:I)->Option<PathBuf>where I:Iterator<Item=PathBuf>,{
    let mut @best=(UNIX_EPOCH,None);
    for @dir in @iter{
      debug!(@@inspect,@dir.display());
      let Some(@name)=@dir.file_name().unwrap().to_str()else{debug!(@@ignore);continue;};
      if !@session(&@name)||!@finalized(&@name){debug!(@@ignore2);continue;}
      let @time=match @extract(&@name){Ok(@time)=>@time,Err(@err)=>{debug!(@@fail,@dir.display(),@err);continue;}};
      if @time>@best.0{@best=(@time,Some(@dir.clone()));}
    }
    @best.1
  }`,{find:caller.find});
  out.push(print(f,`export function @find<I extends Iterable<PathBuf>>(@iter:I): Option<PathBuf>{
    let @best:[SystemTime,Option<PathBuf>] = [UNIX_EPOCH,None];
    for(let @dir of @iter) {
        debug(${literal(f.inspect)})?.(@dir);
        let @name=Path.file_name(@dir);
        if(@name===null){
            debug(${literal(f.ignore)})?.(null);
            continue;
        }
        if(!@session(@name)||!@finalized(@name)){
            debug(${literal(f.ignore2)})?.(null);
            continue;
        }
        let @time=@extract(@name);
        if(typeof @time==="string"){
            let @err=@time;
            debug(${literal(f.fail)})?.([@dir,@err]);
            continue;
        }

        if(@time>@best[0]){
            @best=[@time,Some(@dir)];
        }
    }
    return @best[1];
}`));
  const g=read(input(f.finalized[0]),"fn @fn(@dir:&str)->bool{!@dir.ends_with(@@suffix)}",{fn:f.finalized});
  const h=read(input(f.session[0]),"fn @fn(@dir:&str)->bool{@dir.starts_with(@@start)&& !@dir.ends_with(LOCK_FILE_EXT)}",{fn:f.session});
  out.push(print(g,`function @fn(@dir:str):bool{
    return !@dir.endsWith(${literal(g.suffix)})
}`),print(h,`function @fn(@dir:str):bool{
    return @dir.startsWith(${literal(h.start)})&&!@dir.endsWith(LOCK_FILE_EXT)
}`));
  const ext=read(input(f.extract[0]),`fn @extract(@dir:&str)->Result<SystemTime,&'static str>{
    if !@session(@dir){return Err(@@bad);}
    let @indices:Vec<_>=@dir.match_indices('-').map(|(@i,_)|@i).collect();
    if @indices.len()!=3{return Err(@@wrong);}
    @decode(&@dir[@indices[0]+1..@indices[1]])
  }`,{extract:f.extract,session:f.session,decode:caller.decode});
  out.push(print(ext,`export function @extract(@dir:str):Result<SystemTime,str>{
    if(!@session(@dir)){
        return Err(${literal(ext.bad)});
    }
    let @indices=str.match_indices(@dir,"-");
    if(@indices.length!==3){
        return Err(${literal(ext.wrong)});
    }
    return @decode(str.slice(@dir,@indices[0]+1,@indices[1]))
}`));
  const encode=read(input(caller.encode[0]),`fn @encode(@time:SystemTime)->BaseNString{
    let @duration=@time.duration_since(UNIX_EPOCH).unwrap();
    let @micros:u64=@duration.as_micros().try_into().unwrap();
    @micros.to_base_fixed_len(CASE_INSENSITIVE)
  }`,{encode:caller.encode});
  const decode=read(input(caller.decode[0]),`fn @decode(@text:&str)->Result<SystemTime,&'static str>{
    let @epoch=match u64::from_str_radix(@text,INT_ENCODE_BASE as u32){
      Ok(@value)=>@value,Err(_)=>return Err(@@error),
    };
    let @duration=Duration::from_micros(@epoch);
    Ok(UNIX_EPOCH+@duration)
  }`,{decode:caller.decode});
  out.push(print(encode,`export function @encode(@time:SystemTime):BaseNString{
    let @duration=SystemTime.duration_since(@time,UNIX_EPOCH);
    let @micros:u64=Duration.as_micros(@duration);
    return new U64(@micros).to_base_fixed_len(CASE_INSENSITIVE)
}`),print(decode,`export function @decode(@text:str):Result<SystemTime,str>{
    let @epoch=u64.from_str_radix(@text,INT_ENCODE_BASE);
    if(typeof @epoch==="string")return Err(${literal(decode.error)});
    let @duration=Duration.from_micros(@epoch);
    return Ok(UNIX_EPOCH+@duration);
}`));
  const replace=read(input(caller.replace[0]),`fn @replace(@p:&Path)->std::io::Result<()>{
    let @tmp=@p.with_added_extension(@@ext);
    @remove(&@tmp)?;
    std_fs::copy(@p,&@tmp).and_then(|_|std_fs::rename(&@tmp,@p)).inspect_err(|_|{
      let _=@remove(&@tmp);
    })
  }`,{replace:caller.replace});
  const suffix=stringToken(replace.ext[0]);
  need(suffix&&!/[\/\\\0]/.test(suffix),"invalid added extension");
  const replaceSource=source.pop()!;
  const remove=read(input(replace.remove[0]),`fn @remove(@p:&Path)->io::Result<()>{
    match std_fs::remove_file(@p){
      Err(@err)if @err.kind()==io::ErrorKind::NotFound=>Ok(()),@result=>@result,
    }
  }`,{remove:replace.remove});
  source.push(replaceSource);
  [ [f.iter,f.best,f.dir,f.name,f.err,f.time],[g.dir],[h.dir],[ext.dir,ext.indices],
    [encode.time,encode.duration,encode.micros],[decode.text,decode.epoch,decode.duration],
    [replace.p,replace.tmp,["err"]],[remove.p,remove.err]
  ].forEach(group=>distinct([...names,...group.map(v=>v[0])]));
  out.push(print(remove,`async function @remove(@p:PathBuf):Promise<void>{
    try{await std_fs.remove_file(@p);}
    catch(@err){if(!io.not_found(@err))throw @err;}
}`),print(replace,`export async function @replace(@p:PathBuf):Promise<void>{
    let @tmp=Path.with_added_extension(@p,${literal(replace.ext)});
    await @remove(@tmp);
    try{
        await std_fs.copy(@p,@tmp);
        await std_fs.rename(@tmp,@p);
    }catch(err){
        try{await @remove(@tmp);}catch{}
        throw err;
    }
}`),"");
  const ts=out.join("\n");
  checkSimilarity(owner.id+"::session files",source.join("\n"),ts);
  ctx.provide(owner,"session",ts);
  return {path:ctx.relative(owner,"session"),base:ctx.relative(base)};
}
