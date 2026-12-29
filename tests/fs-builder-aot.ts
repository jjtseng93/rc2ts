import {readFileSync} from "node:fs";
const read:(path:string,encoding:"utf8")=>string=readFileSync;
import {Path,TempDir} from "../src/host-fs";
import {link_or_copy,TempDirBuilder,path_to_c_string,fix_windows_verbatim_for_gcc,try_canonicalize} from "../output/rustc_fs_util/src/lib";

async function check(){
  const cfg=TempDirBuilder.new();
  TempDirBuilder.prefix(cfg,new Path("資料🌱"));
  TempDirBuilder.suffix(cfg,new Path(".tmp"));
  return run(await TempDirBuilder.tempdir_in(cfg,new Path(".")));
}
async function run(handle:TempDir){
  using dir=TempDir.own(handle);
  const name=new Path(dir.path()),p=new Path(dir.path()+"/in"),q=new Path(dir.path()+"/out");
  console.log(String(await try_canonicalize(name).unwrap()).endsWith(".tmp"),fix_windows_verbatim_for_gcc(name)===name.text,
    TextDecoder.prototype.decode.call(new TextDecoder(),path_to_c_string(new Path("🌱")).as_bytes()));
  await Bun.write(p.text,"測試");
  console.log(await link_or_copy(p,q,false).unwrap(),String(await Promise.try(read,q.text,"utf8")));
  console.log(await link_or_copy(p,q,true).unwrap(),String(await Promise.try(read,q.text,"utf8")));
}
await check();
console.log(fix_windows_verbatim_for_gcc(new Path(String.raw`\\?\d:\檔案🌱`)));
console.log(fix_windows_verbatim_for_gcc(new Path(String.raw`\\?\UNC\伺服器\share\file`)));
