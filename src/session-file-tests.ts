import {bind,inside,print,read,type Captures} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {sessionFiles} from "./session-files";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function decimal(row:Row,u64=false){
  const text=row[0];
  need((u64?/^[0-9][0-9_]*u64$/:/^[0-9][0-9_]*$/).test(text),"integer literal");
  const token=u64?text.slice(0,-3):text;
  need(/^(?:0|[1-9](?:_?[0-9])*)$/.test(token),"decimal spelling");
  return token;
}
function text(t:Row,bytes=false,child=false){
  if(bytes)need(/^b"[\x20-\x7e]*"$/.test(t[0]),"byte literal");
  const s=stringToken(t[0].slice(bytes?1:0));
  need(s!==undefined&&(!bytes||/^[\x00-\x7f]*$/.test(s)),"string literal");
  if(child)need(s&&s!=="."&&s!==".."&&!/[\/\\\0]/.test(s),"test filename must be a direct child");
  return JSON.stringify(s).replaceAll("@","\\x40");
}
function timestamp(m:Captures,names:string[]){
  const l=decimal(m.lo),r=decimal(m.hi,true),secs=decimal(m.seconds),nanos=decimal(m.nanos);
  const max=BigInt(r.replaceAll("_",""))-1n;
  need(BigInt(l.replaceAll("_",""))<=0xffffffffffffffffn&&max<=0xffffffffn&&
    BigInt(secs.replaceAll("_",""))<=0xffffffffffffffffn&&BigInt(nanos.replaceAll("_",""))<=0xffffffffn&&
    max*BigInt(secs.replaceAll("_",""))<=0xffffffffffffffffn&&
    max*BigInt(nanos.replaceAll("_",""))<=0xffffffffn,"timestamp overflow");
  distinct([...names,m.i[0],m.time[0],m.s[0]]);
  return print(m,`    for(let @i=${l}n;@i<${r}n;@i++){
        let @time = UNIX_EPOCH + Duration.new(@i * ${secs}n,Number(@i)*${nanos});
        let @s = fs.@encode(@time);
        assert_eq(Ok(@time),fs.@decode(deref(@s)));
    }`);
}
function replacement(t:Row,names:string[]){
  const d=read(t,`let @dir=rustc_fs_util::TempDirBuilder::new().tempdir_in(std::env::temp_dir()).unwrap();
    let @file=@dir.path().join(@@original);
    let @link=@dir.path().join(@@other);
    std_fs::write(&@file,@@first).unwrap();
    std_fs::hard_link(&@file,&@link).unwrap();
    @replace(&@link).unwrap();
    std_fs::write(&@file,@@second).unwrap();
    assert_eq!(std_fs::read(&@link).unwrap(),@@expected);
    assert!(!@link.with_added_extension(@@ext).exists());`);
  distinct([...names,d.dir[0],d.file[0],d.link[0]]);
  return {name:d.replace,code:print(d,`    using @dir=TempDir.own(await TempDirBuilder.tempdir_in(TempDirBuilder.new(),std.env.temp_dir()));
    let @file=Path.join(@dir.path(),${text(d.original,false,true)});
    let @link=Path.join(@dir.path(),${text(d.other,false,true)});
    await std_fs.write(@file,b(${text(d.first,true)}));
    await std_fs.hard_link(@file,@link);
    await fs.@replace(@link);
    await std_fs.write(@file,b(${text(d.second,true)}));
    assert_eq(await std_fs.read(@link),b(${text(d.expected,true)}));
    assert(!await Path.exists(Path.with_added_extension(@link,${text(d.ext,false,true)})));`)};
}
function directory(t:Row,calls:Captures){
  const out:string[]=[];
  function path(row:Row){
    return "PathBuf.from("+text(read(row,"PathBuf::from(@@s)").s)+")";
  }
  for(const row of parts(t,";")){
    const args=parts(inside(read(row,"assert_eq!@@args").args,"("));
    need(args.length===2,"directory assertion");
    const m=read(args[0],"@find@@args",calls);
    calls.find=m.find;
    const query=parts(inside(m.args,"("));
    need(query.length===1,"directory argument");
    const files=inside(read(query[0],"@@array.into_iter()").array,"[");
    const values=parts(files).map(path);
    const expected=bind(args[1],"None")?"None":"Some("+path(inside(read(args[1],"Some@@args").args,"("))+")";
    out.push("    assert_eq(fs."+typeName(m.find[0])+"(["+(values.length?"\n        "+values.join(",\n        ")+"\n    ":"")+"]),"+expected+");");
  }
  return out.join("\n");
}

export function sessionFileTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["UNIX_EPOCH","hard_link","TempDirBuilder","into_iter"].every(k=>tokens.includes(k)))return;
  const m=sections(tokens);
  if(!bind(m.imports,"use super::*;"))return;
  const ctx=resolver.recordIndex(),s=ctx.scope,owner=s.parent?.();
  need(owner&&resolver.cfg?.has("unix"),"requires Unix temporary paths");
  const provider=definition(s,"rustc_fs_util::TempDirBuilder","struct","rustc_fs_util");
  const actual=ctx.load(provider);
  need(actual?.includes("export const TempDirBuilder=impl()")&&actual.includes("async tempdir_in<"),"missing directory builder");
  const calls:Captures={},tests:string[]=[],entries:string[]=[];
  const names=["std_fs","fs","Path","PathBuf","Duration","UNIX_EPOCH","Some","None","Ok","assert_eq","assert","std",
    "TempDir","b","TempDirBuilder","deref","Number"];
  for(const {body,docs,comments} of m.items){
    const h=read(body,"#[test]fn @name()@@body"),name=typeName(h.name[0]),t=inside(h.body);
    names.push(name);distinct(names);
    const iteration=bind(t,`for @i in @@lo..@@hi{
      let @time=UNIX_EPOCH+Duration::new(@i*@@seconds,(@i as u32)*@@nanos);
      let @s=@encode(@time);assert_eq!(Ok(@time),@decode(&@s));
    }`);
    let code:string,async=false;
    if(iteration){
      need(!calls.encode&&!calls.decode,"repeated timestamp roundtrip");
      calls.encode=iteration.encode;calls.decode=iteration.decode;
      code=timestamp(iteration,names);
    }else if(t[0]==="let"){
      need(!calls.replace,"repeated file replacement");
      const file=replacement(t,names);
      calls.replace=file.name;code=file.code;async=true;
    }else code=directory(t,calls);
    tests.push(...docs,...comments,"export "+(async?"async ":"")+"function "+name+"(){",code,"}");
    entries.push("    "+(async?"await ":"")+name+"();");
  }
  need(Object.keys(calls).length===4,"incomplete session operations");
  for(const [fn] of Object.values(calls))need(definition(s,"super::"+fn,"fn",owner.id)===owner,"session owner");
  const view=sessionFiles(ctx,calls);
  return [...m.header,'import * as fs from "'+view.path+'";','import {deref} from "'+view.base+'";',
    'import {TempDirBuilder} from "'+ctx.relative(provider)+'";',
    'import {std_fs,Path,PathBuf,Duration,UNIX_EPOCH,Some,None,Ok,assert_eq,assert,std,TempDir,b} from "@rc2ts/fs";',
    "",...tests,"if(import.meta.main){",...entries,"}",...m.footer,""].join("\n");
}
