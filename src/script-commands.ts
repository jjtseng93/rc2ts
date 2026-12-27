// Command::output, byte-delimited output and UTF-8 path filters. Keep the
// byte split lazy: an unwrap failure must not read or visit a later entry.
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {check,Expressions,literal,val,type Locals,type Value} from "./script-expressions";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";

const bindings=new Map([
  ["std::path::Path","Path"],["std::path::PathBuf","PathBuf"],["std::process::Command","Command"],
  ["std::ffi::os_str::OsStr","OsStr"],["std::ffi::OsStr","OsStr"],["std::process","process"],["std::fs","fs"]
]);
function captures(token:string,vars:Locals){
  const text=stringToken(token);
  need(text!==undefined,"expected format literal");
  const out:Row=[];
  let pos=0;
  for(const m of text.matchAll(/\{([^{}]+)\}/gu)){
    const prefix=text.slice(pos,m.index);
    need(!/[{}]/.test(prefix)&&vars.get(m[1])?.kind==="text","unsupported format capture");
    if(prefix)out.push(JSON.stringify(prefix));
    out.push(m[1]);pos=m.index+m[0].length;
  }
  const suffix=text.slice(pos);
  need(!/[{}]/.test(suffix),"unsupported format string");
  if(suffix||!out.length)out.push(JSON.stringify(suffix));
  return out.join(" + ");
}

export class Commands extends Expressions{
  readonly imports=new Set(["Script as std"]);
  readonly functions=new Map<string,"predicate"|"paths"|"never">();
  current:"predicate"|"paths"|"never"|"main"="main";
  bind(path:Row,local:string){
    const ext=this.external(path);
    if(["std::io::Write","core::io::write::Write"].includes(ext)){this.writes=true;return;}
    const name=bindings.get(ext);
    need(name&&local===name&&this.external([local])===ext,"unsupported command import");
    if(name!=="fs")this.imports.add(name);
  }
  require(name:string){need(this.imports.has(name),"expected standard "+name);}
  override name(name:string,vars:Locals){
    need(!this.imports.has(name)&&!this.functions.has(name)&&!["Path","PathBuf","str","unwrap","iter","Vec","Ok","Err","Result"].includes(name),"ambiguous binding");
    return super.name(name,vars);
  }
  command(r:Row,vars:Locals){
    this.require("Command");this.prelude("format");this.prelude("Err");
    need(this.current==="paths"&&r.slice(0,4).join("")==="Command::new("&&r.slice(5,10).join("")===").args([","expected command builder");
    const end=groupEnd(r,9),args=parts(r.slice(10,end-1),true).map(arg=>check(this.expr(arg,vars),"text"));
    const tail=r.slice(end),capture=shape(tail.slice(0,14),").output().map_err(|@e|format!(");
    need(capture&&tail.slice(15).join("")==="))?","unsupported command result mapping");
    const name=this.name(capture.e,vars),names=new Map(vars);
    names.set(name,{kind:"text"});
    const cmd="Command.new("+literal(r[4])+").args(["+args.join(", ")+"]).output()";
    return val("output",cmd+".map_err("+name+" => "+captures(tail[14],names)+")");
  }
  enumerate(r:Row,vars:Locals){
    const m=shape(r.slice(0,4),"@text.split(");
    need(m&&vars.get(m.text)?.kind==="text"&&r.slice(5).join("")===").enumerate()"&&/^'.+'$/su.test(r[4]),"expected split(char).enumerate()");
    const sep=decodeRustString(r[4].slice(1,-1));
    need([...sep].length===1,"expected nonempty char");
    return "std.split("+m.text+", "+JSON.stringify(sep)+")";
  }
  override expr(r:Row,vars:Locals):Value{
    if(this.current==="main"||r.length<2)return super.expr(r,vars);
    const id=r[0],kind=vars.get(id)?.kind,suffix=r.slice(1).join("");
    if(id==="Command")return this.command(r,vars);
    if(id==="eprintln"&&r[1]==="!"&&r[2]==="("&&groupEnd(r,2)===r.length){
      this.prelude(id);
      const [head,...args]=parts(r.slice(3,-1),true);
      need(head?.length===1,"expected format literal");
      const fmt=literal(head[0]);
      need(!/[{}]/.test(fmt.replaceAll("{}",""))&&fmt.split("{}").length===args.length+1,"unsupported display format");
      return val("unit","std.eprintln("+[fmt,...args.map(x=>check(this.expr(x,vars),"text","usize"))].join(", ")+")");
    }
    if(id==="process"&&r[1]==="::"&&r[2]==="exit"){
      this.require(id);
      const exit=check(super.expr(r,vars),"never");
      return val("never",exit.slice(4));
    }
    if(kind==="output"){
      if(suffix===".status.success()")return val("bool","("+id+".status === 0)");
      const split=shape(r.slice(0,12),"@out.stdout.split(|@b|*@b==");
      if(split&&/^\d{1,3}$/.test(r[12])&&Number(r[12])<=255&&r.slice(13).join("")===")")
        return val("split","std.splitBytes("+id+".stdout, "+Number(r[12])+")");
    }
    let m=shape(r,"String::from_utf8_lossy(&@output.stderr)");
    if(m&&vars.get(m.output)?.kind==="output"){
      this.prelude("String");this.imports.add("String");
      return val("text","String.from_utf8_lossy("+m.output+".stderr)");
    }
    if(id==="Vec"&&suffix==="::new()"){
      this.prelude("Vec");this.require("PathBuf");this.imports.add("Vec");
      return val("paths","[]");
    }
    if(kind==="paths"&&vars.get(id)?.mutable&&(m=shape(r,"@id.push(PathBuf::from(@text))"))&&vars.get(m.text)?.kind==="text"){
      this.require("PathBuf");
      return val("unit",id+".push(PathBuf.from("+m.text+"))");
    }
    if(kind==="bytes"&&suffix===".is_empty()")return val("bool","std.is_empty("+id+")");
    if((m=shape(r,"std::str::from_utf8(@b).unwrap()")??shape(r,"std::str::from_utf8(&@b).unwrap()"))&&vars.get(m.b)?.kind==="bytes"){
      need(["std::str::from_utf8","core::str::converts::from_utf8"].includes(this.external(["std","str","from_utf8"])),"unexpected UTF-8 adapter");
      return val("text","std.str.from_utf8("+m.b+")");
    }
    if((m=shape(r,"fs::read(&@file).unwrap()"))&&vars.get(m.file)?.kind==="path"&&this.external(["fs","read"])==="std::fs::read")
      return val("bytes","std.fs.read("+m.file+")");
    if(kind==="path"&&suffix===".display()")return val("text",id);
    if(kind==="path"&&(m=shape(r,"@file.extension().is_some_and(|@ext|@xs.iter().any(|@e|@ext==OsStr::new(@e)))"))){
      this.require("OsStr");this.require("Path");
      this.name(m.ext,vars);this.name(m.e,vars);
      need(m.ext!==m.e&&vars.get(m.xs)?.kind==="strings","unsupported extension predicate");
      this.imports.add("iter");
      return val("bool","Path.extension("+id+").is_some_and("+m.ext+" => iter("+m.xs+").any("+m.e+" => "+m.ext+" === OsStr.new("+m.e+")))");
    }
    if(this.functions.get(id)==="paths"&&suffix==="().unwrap()"){
      return val("paths","std.unwrap("+id+"())");
    }
    if(this.functions.get(id)==="predicate"&&(m=shape(r,"@pred(&@file)"))&&vars.get(m.file)?.kind==="path")
      return val("bool",id+"("+m.file+")");
    if(suffix===".to_ascii_uppercase()"&&(kind==="text"||stringToken(id)!==undefined))
      return val("text","std.to_ascii_uppercase("+check(this.expr([id],vars),"text")+")");
    if(kind==="text"&&suffix===".trim()"){this.imports.add("str");return val("text","str.trim("+id+")");}
    if(kind==="text"&&(m=shape(r,"@line.contains(&@pattern)"))&&vars.get(m.pattern)?.kind==="text"){
      this.imports.add("str");
      return val("bool","str.contains("+id+", "+m.pattern+")");
    }
    if(id==="Err"&&r.slice(1,5).join("")==="(format!("&&r.slice(6).join("")==="))"){
      this.prelude("Err");this.prelude("format");
      return val("result","Err("+captures(r[5],vars)+")");
    }
    if(id==="Ok"&&(m=shape(r,"Ok(@files)"))&&vars.get(m.files)?.kind==="paths"){
      this.prelude("Ok");
      return val("result","Ok("+m.files+")");
    }
    need(!r.includes("?")&&!r.includes("OpenOptions")&&!r.includes("var"),"unsupported script propagation");
    return super.expr(r,vars);
  }
}
