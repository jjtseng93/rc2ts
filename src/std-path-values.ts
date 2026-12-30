// Unix paths constructed from valid UTF-8. Only checked text enters this
// representation, so to_str() is always Some and lossy conversion is exact.
import {$quoted} from "./std-debug";
import {$Path} from "./std-path";
import {join_path} from "./host-tree";
import {BuildPath} from "./host-build";

export type Input=string|Path|OsStr;
// Supported standard implementations only. A concrete string or path can
// be passed by reference without allocating a wrapper per argv element.
export type AsRef<T extends Path|OsStr>=string|T|(T extends Path?OsStr:Path);
export function text(value:Input){
  const s=typeof value==="string"?value:value.text;
  if(!s.isWellFormed())throw TypeError("invalid UTF-8 path");
  return s;
}
// Preserve the root slash and an initial CurDir. Internal separators, '..'
// and interior '/.' belong to the original path until consumed from an end.
function base(s:string,end=s.length){
  while(end>1&&(s[end-1]==="/"||s[end-1]==="."&&s[end-2]==="/"))end--;
  return s.slice(0,end);
}
function parent(s:string){
  const p=base(s);
  if(!p||p==="/")return null;
  const i=p.lastIndexOf("/");
  return i<0?"":base(p,i||1);
}
function name(s:string){
  const p=base(s),last=p.slice(p.lastIndexOf("/")+1);
  return !last||last==="."||last===".."?null:last;
}
function components(s:string){
  const list:string[]=[];
  if(s.startsWith("/"))list.push("/");
  else if(s==="."||s.startsWith("./"))list.push(".");
  for(const part of s.split("/"))if(part&&part!==".")list.push(part);
  return list;
}
function matches(s:string,other:string,end:boolean){
  const a=components(s),b=components(other),offset=end?a.length-b.length:0;
  if(b.length>a.length)return false;
  for(let i=0;i<b.length;i++)if(a[i+offset]!==b[i])return false;
  return true;
}

export class OsStr{
  protected constructor(protected raw:string){}
  static new(source:Input){return new OsStr(text(source));}
  get text(){return this.raw;}
  debug(){return $quoted(this.raw);}
  eq(other:OsStr){return this.raw===other.raw;}
  to_str():string|null{return this.raw;}
  to_string_lossy(){return this.raw;}
  display(){return this.raw;}
  to_os_string():OsString{return OsString.from(this);}
  to_owned():OsString{return this.to_os_string();}
  is_empty(){return !this.raw;}
  len(){return Buffer.byteLength(this.raw);}
}
export class OsString extends OsStr{
  static override new(){return new OsString("");}
  static from(source:Input){return new OsString(text(source));}
  as_os_str():OsStr{return this;}
  clone(){return OsString.from(this);}
  clear(){this.raw="";}
  push(part:Input){this.raw+=text(part);}
}

export class Path{
  protected constructor(protected raw:string){}
  static new(source:Input){return new Path(text(source));}
  get text(){return this.raw;}
  debug(){return $quoted(this.raw);}
  eq(other:Path){
    const left=components(this.raw),right=components(other.raw);
    return left.length===right.length&&left.every((part,i)=>part===right[i]);
  }
  to_str():string|null{return this.raw;}
  to_string_lossy(){return this.raw;}
  display(){return this.raw;}
  as_os_str(){return OsStr.new(this.raw);}
  to_path_buf():PathBuf{return PathBuf.from(this);}
  to_owned():PathBuf{return this.to_path_buf();}
  join(part:Input):PathBuf{return PathBuf.from(join_path(this.raw,text(part)));}
  parent():Path|null{
    const p=parent(this.raw);
    return p===null?null:Path.new(p);
  }
  file_name(){
    const n=name(this.raw);
    return n===null?null:OsStr.new(n);
  }
  file_stem(){
    const n=name(this.raw);
    if(n===null)return null;
    const dot=n.lastIndexOf(".");
    return OsStr.new(dot<=0?n:n.slice(0,dot));
  }
  extension(){
    const n=name(this.raw);
    if(n===null)return null;
    const dot=n.lastIndexOf(".");
    return dot<=0?null:OsStr.new(n.slice(dot+1));
  }
  with_extension(ext:Input):PathBuf{
    return PathBuf.from(BuildPath.PathBuf.from(this.raw).with_extension(text(ext)).display());
  }
  with_file_name(part:Input):PathBuf{
    const next=this.to_path_buf();
    next.set_file_name(part);
    return next;
  }
  starts_with(prefix:Input){return matches(this.raw,text(prefix),false);}
  ends_with(suffix:Input){return matches(this.raw,text(suffix),true);}
  is_absolute(){return this.raw.startsWith("/");}
  is_relative(){return !this.is_absolute();}
  has_root(){return this.is_absolute();}
  exists(){return $Path.new(this.raw).exists();}
  is_file(){return $Path.new(this.raw).is_file();}
  is_dir(){return $Path.new(this.raw).is_dir();}
}
export class PathBuf extends Path{
  static override new(){return new PathBuf("");}
  static from(source:Input){return new PathBuf(text(source));}
  as_path():Path{return this;}
  into_os_string(){return OsString.from(this);}
  clone(){return PathBuf.from(this);}
  clear(){this.raw="";}
  push(part:Input){this.raw=join_path(this.raw,text(part));}
  pop(){
    const p=parent(this.raw);
    if(p===null)return false;
    this.raw=p;
    return true;
  }
  set_file_name(part:Input){
    const p=text(part);
    if(name(this.raw)!==null)this.pop();
    this.push(p);
  }
  set_extension(ext:Input){
    const next=this.with_extension(ext);
    if(name(this.raw)===null)return false;
    this.raw=next.text;
    return true;
  }
}
