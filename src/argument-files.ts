// Lower an eager option scanner with a line mode and a shell-word mode.
// Extra arguments feed push(), not arg(), so expansion never recurses.
import {argumentInputs} from "./argument-inputs";
import {ident,literal} from "./byte-scans";
import {matchArms} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {requireShape,type Capture} from "./record-repetitions";
import {rustTokens} from "./rust";
import {ensure} from "./sequence-expr";
import type {ResolveUse} from "./use";

function format(token:string,fields:Capture){
  const text=stringToken(token);ensure(text!==undefined&&!/[\\`$]/.test(text));
  let result="`";
  for(const part of text.split(/(\{\w+(?::\?)?\})/)){
    if(part.startsWith("{")){
      const field=part.slice(1,-1);
      ensure(Object.hasOwn(fields,field));result+="${"+fields[field]+"}";
    }else {ensure(!/[{}]/.test(part));result+=part;}
  }
  return result+"`";
}
function string(token:string){
  const value=stringToken(token);ensure(value!==undefined);
  return JSON.stringify(value);
}

function diagnostics(c:MethodSyntax,v:Capture){
  const variants=new Map<string,number>([[v.utf,1],[v.io,2],[v.shell,1]]);
  ensure(variants.size===3);
  c.need("#","[","derive","(","Debug",")","]","enum",v.error);
  const defs:Row=[],arms:Row=[];
  const names=new Set<string>();
  for(const part of parts(c.group("{"))){
    const d=new MethodSyntax(part),key=ident(d),n=variants.get(key);
    ensure(n&&!names.has(key));names.add(key);
    d.need(...rustTokens(n===1?"(String)":"(String,io::Error)"));d.done();
    defs.push(key+': error.'+(n===1?"one":"two")+'("'+key+'", display),');
  }
  ensure(names.size===variants.size);
  c.need(...rustTokens("impl fmt::Display for "+v.error+" {fn fmt(&self,"));
  const out=ident(c);
  c.need(...rustTokens(":&mut fmt::Formatter<'_>)->fmt::Result {match self"));
  for(const {pattern,value} of matchArms(c.group("{"))){
    const p=new MethodSyntax(pattern);p.need(v.error,"::");const key=ident(p);ensure(names.delete(key));p.need("(");
    const fields:Capture={[ident(p)]:"path"};
    if(variants.get(key)===2){p.need(",");fields[ident(p)]="err";}
    p.need(")");p.done();
    const w=new MethodSyntax(value);w.need("write","!","(",out,",");
    const msg=format(w.take(),fields);w.need(")");w.done();
    arms.push('case "'+key+'": return '+out+'.write('+msg+');');
  }
  ensure(!names.size);
  c.need("}","}","impl","error","::","Error","for",v.error,"{","}");
  return ["const "+v.error+" = {",indent(defs.join("\n")),"};",
    "function display(self: error.Error, "+out+": fmt.Formatter): fmt.Result {",
    "    const { path, err } = self;","    switch (self.kind) {",
    indent(indent(arms.join("\n"))),"    }","}"];
}

export function argumentFiles(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["args_os","strip_prefix","read_to_string","split_once"].every(t=>tokens.includes(t)))return;
  const c=new MethodSyntax(tokens);
  if(!c.accept(...rustTokens("use std::{env,error,fmt,fs,io};use")))return;
  const session=ident(c);c.need("::","EarlyDiagCtxt",";");
  ensure(resolver.standardPrelude?.([],["write","format","Vec","String","Some","Err","Ok","Result","Default"],[]));
  argumentInputs(resolver.recordIndex().scope,session);
  const lines:Row=['import { env, error, fmt, fs, io, EarlyDiagCtxt, Vec, str, String, bool, Result, Ok, Err, shlex } from "@rc2ts/args";',""];
  function notes(out:Row){while(c.peek()?.startsWith("//"))out.push(c.take());}
  notes(lines);c.need("#","[","derive","(","Default",")","]","struct");
  const ty=ident(c),v:Capture={ty};
  requireShape(c.group("{"),"@flag:bool,@next:bool,@expanded:Vec<String>,",v);
  const fields:Row=[v.flag+": bool = false;",v.next+": bool = false;",v.expanded+": Vec<String> = [];",
    "static default() { return new "+ty+"(); }",""];
  c.need("impl",ty,"{");
  function method(key:string,params:string,result:string){
    c.need("fn");const name=ident(c);ensure(!v[key]||v[key]===name);v[key]=name;
    requireShape(c.group("("),params,v);
    if(result)c.need("->",...rustTokens(result));
    const body=c.group("{");for(const t of body)if(t.startsWith("//"))fields.push(t);
    return body.filter(t=>!t.startsWith("//"));
  }
  notes(fields);
  c.need("fn");v.entry=ident(c);requireShape(c.group("("),"&mut self,@arg:&str",v);
  c.need("->","Result","<","(",")",",");v.error=ident(c);c.need(">");
  const row=c.group("{"),at=(key:string)=>row[row.indexOf(key)+2];
  const prefix=at("strip_prefix"),separator=at("split_once"),kind=row[row.indexOf("split_once")+8];
  requireShape(row,`if let Some(@file)=@arg.strip_prefix(${prefix}){
    match @file.split_once(${separator}){
      Some((${kind},@path)) if self.@flag=>{
        shlex::split(&Self::@read(@path)?).ok_or_else(||@error::@shell(@path.to_string()))?
          .into_iter().for_each(|@item| self.@push(@item));
      }
      _=>{let @contents=Self::@read(@file)?;@contents.lines().for_each(|@item|self.@push(@item.to_string()));}
    }
  }else{self.@push(@arg.to_string());}Ok(())`,v);
  const {arg,file,path,contents,item}=v;
  fields.push(`${v.entry}(${arg}: str): Result<void, error.Error> {
    const self = this;
    const ${file} = ${arg}.strip_prefix(${literal(prefix)});
    if (${file}) {
        const { kind, path${path==="path"?"":": "+path} } = ${file}.split_once(${literal(separator)});
        if (kind === ${string(kind)} && self.${v.flag}) {
            const r = ${ty}.${v.read}(${path});
            if (!r.ok) return r;
            const a = shlex.split(r.value)
                .ok_or_else(() => ${v.error}.${v.shell}(${path}.to_string()));
            if (!a.ok) return a;
            a.value.into_iter().for_each(${item} => self.${v.push}(${item}));
        } else {
            const ${contents} = ${ty}.${v.read}(${file});
            if (!${contents}.ok) return ${contents};
            ${contents}.value.lines().for_each(${item} => self.${v.push}(${item}.to_string()));
        }
    } else {
        self.${v.push}(${arg}.to_string());
    }
    return Ok();
}`,"");
  notes(fields);
  const push=method("push","&mut self,@arg:String","");
  const option=push[push.indexOf("strip_prefix")+2];
  requireShape(push,`if self.@next{self.@inspect(&@arg);self.@next=false;}
    else if let Some(@option)=@arg.strip_prefix(${option}){
      if @option.is_empty(){self.@next=true;}else{self.@inspect(@option);}
    }self.@expanded.push(@arg);`,v);
  fields.push(`${v.push}(${arg}: String) {
    const self = this;
    if (self.${v.next}) {
        self.${v.inspect}(str(${arg}));
        self.${v.next} = false;
    } else {
        const ${v.option} = str(${arg}).strip_prefix(${string(option)});
        if (${v.option}) {
            if (${v.option}.is_empty()) {
                self.${v.next} = true;
            } else {
                self.${v.inspect}(${v.option});
            }
        }
    }
    self.${v.expanded}.push(${arg});
}`,"");
  notes(fields);requireShape(method("finish","self","Vec<String>"),"self.@expanded",v);
  fields.push(v.finish+"(): Vec<String> { return this."+v.expanded+"; }","");
  notes(fields);const inspect=method("inspect","&mut self,@opt:&str","");
  requireShape(inspect,"match @opt{"+inspect[3]+"=>self.@flag=true,_=>(),}",v);
  fields.push(v.inspect+"("+v.opt+": str) {","    if ("+v.opt+".to_string() === "+string(inspect[3])+") this."+v.flag+" = true;","}","");
  notes(fields);
  requireShape(method("read","@path:&str","Result<String,"+v.error+">"),
    `fs::read_to_string(@path).map_err(|@e|{
      if @e.kind()==io::ErrorKind::InvalidData{@error::@utf(@path.to_string())}
      else{@error::@io(@path.to_string(),@e)}
    })`,v);
  fields.push(`static ${v.read}(${path}: str): Result<str, error.Error> {
    return fs.read_to_string(${path}).map_err(${v.e} => {
        if (${v.e}.kind() === io.ErrorKind.InvalidData) {
            return ${v.error}.${v.utf}(${path}.to_string());
        } else {
            return ${v.error}.${v.io}(${path}.to_string(), ${v.e});
        }
    });
}`);
  c.need("}");lines.push("class "+ty+" {",indent(fields.join("\n")),"}","");
  notes(lines);c.need("pub");
  const all=method("all","@dcx:&EarlyDiagCtxt,@input:&[String]","Vec<String>");
  const msg=all[all.indexOf("format")+3];
  requireShape(all,`let mut @ex=@ty::default();let mut @result=Ok(());
    for @arg in @input{if let Err(@err)=@ex.@entry(@arg){@result=Err(@dcx.early_err(format!(${msg})));}}
    if let Err(@guar)=@result{@guar.raise_fatal();}@ex.@finish()`,v);
  const {dcx,input,ex,result,err,guar}=v;
  lines.push(`export function ${v.all}(${dcx}: EarlyDiagCtxt, ${input}: readonly String[]): Vec<String> {
    const ${ex} = ${ty}.default();
    let ${result} = Ok();
    for (const ${arg} of ${input}) {
        const { error: ${err} } = ${ex}.${v.entry}(str(${arg}));
        if (${err}) {
            ${result} = Err(${dcx}.early_err(${format(msg,{[err]:err})}));
        }
    }
    const ${guar} = ${result}.error;
    if (${guar}) ${guar}.raise_fatal();
    return ${ex}.${v.finish}();
}`,"");
  notes(lines);c.need("pub");
  const raw=method("raw","@dcx:&EarlyDiagCtxt","Vec<String>");
  const invalid=raw[raw.indexOf("format")+3];
  requireShape(raw,`let mut @args=Vec::new();let mut @guar=Ok(());
    for (@i,@arg) in env::args_os().enumerate(){match @arg.into_string(){
      Ok(@arg)=>@args.push(@arg),Err(@arg)=>{@guar=Err(@dcx.early_err(format!(${invalid})))}
    }} if let Err(@guar)=@guar{@guar.raise_fatal();}@args`,v);
  const index=v.i==="i"?"i":"i: "+v.i,binding=arg==="arg"?arg:"arg: "+arg;
  lines.push(`export function ${v.raw}(${dcx}: EarlyDiagCtxt): Vec<String> {
    let ${v.args} = Vec.new<String>();
    let ${guar} = Ok();
    for (const { ${index}, ${binding} } of env.args_os().enumerate()) {
        const r = ${arg}.into_string();
        if (r.ok) ${v.args}.push(r.value);
        else ${guar} = Err(${dcx}.early_err(${format(invalid,{[v.i]:v.i,[arg+":?"]:arg+".debug()"})}));
    }
    if (${guar}.error) ${guar}.error.raise_fatal();
    return ${v.args};
}`,"");
  notes(lines);lines.push(...diagnostics(c,v),"");notes(lines);c.done();
  return lines.join("\n").replace(/^ +$/gm,"");
}
