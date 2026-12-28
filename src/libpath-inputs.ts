import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import type {Declaration,RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {readDirective,type Directives} from "./use";

// Match structure and capture arbitrary strings, including Rust escapes and
// raw strings. Use decoded literals for JS and their original tokens for scores.
export function strings(row:Row){
  const values:Row=[];
  const tokens=row.map(t=>{
    const value=stringToken(t);
    if(value===undefined)return t;
    values.push(JSON.stringify(value));
    return '"*"';
  });
  return {values,tokens};
}
function paths(scope:RecordScope){
  const imports:Row=[];
  for(const row of scope.source().uses){
    const d:Directives={uses:[],modules:[]};
    if(readDirective(row,0,d)!==row.length)continue;
    for(const {path,local} of d.uses){
      if(!["Path","PathBuf"].includes(local))continue;
      const b=scope.find(path);
      ensure(b?.external==="std::path::"+local&&scope.find([local])?.external===b.external,"invalid path API");
      imports.push(local);
    }
  }
  ensure(imports.length===2&&imports[0]!==imports[1]&&scope.primitive("str"),"missing path inputs");
  return "use std::path::{"+imports.join(",")+"};";
}
function source(b:RecordBinding,visible=true){
  const d=b.owner.source().items.get(b.name);
  ensure(b.owner.local&&b.kind==="fn"&&d&&(!visible||d.vis==="pub")&&d.attrs.every(a=>metadataAttribute(a)),
    "missing path function "+b.name);
  return d;
}

function relativePath(ctx:RecordIndex,provider:RecordBinding,n:Capture){
  const scope=provider.owner,d=source(provider);
  const vars=shape(d.row.slice(d.start),`fn @call(@sys:&Path,@triple:&str)->PathBuf{
    let @dir=@lookup(@sys);Path::new(@dir.as_ref()).join(@subdir).join(@triple)}`,{call:n.call});
  ensure(vars,"unsupported relative library path");
  const {lookup,sys,dir,subdir,triple,call}=vars;
  const helper=scope.find([lookup]),root=scope.find([subdir]);
  ensure(helper?.owner===scope&&helper.name===lookup&&root?.kind==="const"&&root.name===subdir&&root.owner===scope,
    "unresolved library directory");
  const body=source(helper,false),tokens=scope.source().tokens;
  const at=tokens.findIndex((v,i)=>v==="const"&&tokens[i+1]===subdir);
  const constant=tokens.slice(at,at+8),rootText=strings(constant);
  ensure(shape(rootText.tokens,'const @subdir:&str="*";',{subdir}),"expected a directory constant");
  const {tokens:t,values:[first,second,key,defaultDir]}=strings(body.row.slice(body.start));
  const alt=shape(t,`fn @lookup(@input:&Path)->std::borrow::Cow<'static,str>{
    const @primary:&str="*";const @secondary:&str="*";
    match option_env!("*"){
      None|Some("*")=>{if @input.join(@primary).join(@subdir).exists(){@primary.into()}else{@secondary.into()}}
      Some(@value)=>@value.into(),
    }
  }`,{lookup,subdir});
  ensure(alt&&scope.find(["std","borrow","Cow"])?.external==="alloc::borrow::Cow"&&
    scope.prelude("Some")&&scope.prelude("None")&&!scope.macro(["option_env"])&&scope.prelude("option_env"),
    "invalid directory lookup");
  const {input,primary,secondary,value}=alt;
  const configured=ctx.env.get(JSON.parse(key));
  const option="option_env("+key+(configured===undefined?"":", "+JSON.stringify(configured))+")";
  for(const name of [...Object.values(vars),...Object.values(alt)])binding(name);
  const rs=[paths(scope),constant.join(" "),d.row.join(" "),body.row.join(" ")].join("\n");
  const ts=['import { BytePath as Path, BytePath as PathBuf, str, option_env } from "@rc2ts/host";',"",
    "const "+subdir+": str = "+rootText.values[0]+";","",
    "export async function "+call+"("+sys+": Path, "+triple+": str): Promise<PathBuf> {",
    "    const "+dir+" = await "+lookup+"("+sys+");",
    "    return Path.from("+dir+").join("+subdir+").join("+triple+");","}","",
    "async function "+lookup+"("+input+": Path): Promise<str> {",
    "    const "+primary+": str = "+first+";","    const "+secondary+": str = "+second+";",
    "    const "+value+" = "+option+";",
    "    if ("+value+" === null || "+value+" === "+defaultDir+") {",
    "        if (await "+input+".join("+primary+").join("+subdir+").exists()) {",
    "            return "+primary+";","        } else {","            return "+secondary+";","        }",
    "    } else {","        return "+value+";","    }","}",""].join("\n");
  checkSimilarity(scope.id+"::"+call,rs,ts);
  ctx.provide(scope,"paths",ts,n.crate);
}

export function targetPath(ctx:RecordIndex,helper:RecordBinding){
  const d=source(helper),scope=helper.owner;
  const {tokens,values}=strings(d.row.slice(d.start));
  const n=shape(tokens,`fn @name(@sys:&Path,@triple:&str)->PathBuf{
    let @local=@crate::@call(@sys,@triple);@sys.join(@local).join("*")
  }`,{name:helper.name});
  ensure(n,"expected a library suffix constructor");
  const {crate,sys,triple,local,call,name}=n;
  for(const key of Object.values(n))binding(key);
  const b=scope.find([crate,call]);
  ensure(b&&b.name===call&&b.owner.id===crate,"unresolved relative directory");
  const rs=paths(scope)+d.row.join(" ");
  const ts=['import { BytePath as Path } from "@rc2ts/host";',
    'import * as '+crate+' from "'+crate+'";',"",
    "export async function "+name+"("+sys+": Path, "+triple+": string) {",
    "    const "+local+" = await "+crate+"."+call+"("+sys+", "+triple+");",
    "    return "+sys+".join("+local+").join("+values[0]+");","}",""].join("\n");
  checkSimilarity(scope.id+"::"+name,rs,ts);
  relativePath(ctx,b,n);
  ctx.provide(scope,"paths",ts);
  return ctx.relative(scope,"paths");
}

export function callback(ctx:RecordIndex,b:RecordBinding,key:string,fatal:boolean,owned=false){
  const found:Declaration[]=[];
  for(const d of b.owner.source().implementations){
    const i=d.row.indexOf("{",d.start);
    if(!shape(d.row.slice(d.start,i),"impl @type",{type:b.name}))continue;
    for(const m of members(d.row,i)){
      if(m.vis==="pub"&&m.row[m.start]==="fn"&&m.row[m.start+1]===key)found.push(m);
    }
  }
  ensure(found.length===1,"missing CLI callback "+key);
  const {row,start}=found[0],head=row.slice(start,row.indexOf("{",start));
  if(fatal){
    const m=shape(head,"fn @key(&self,@arg:impl Into<@msg>)->!",{key});
    const message=m&&b.owner.find([m.msg]);
    ensure(message&&message.owner.local&&b.owner.prelude("Into")&&b.kind==="struct"&&
      message.owner.prelude("From")&&message.owner.primitive("str")&&message.owner.source().implementations.some(d=>{
        const i=d.row.indexOf("{",d.start);
        return shape(d.row.slice(d.start,i),"impl From<&'static str> for @name",{name:message.name})&&
          [...members(d.row,i)].some(fn=>shape(fn.row.slice(fn.start,fn.row.indexOf("{",fn.start)),
            "fn from(@s:&'static str)->Self"));
      }),"invalid diagnostic callback");
    if(owned)ensure(message.owner.prelude("String")&&message.owner.source().implementations.some(d=>{
      const i=d.row.indexOf("{",d.start);
      return shape(d.row.slice(d.start,i),"impl From<String> for @name",{name:message.name})&&
        [...members(d.row,i)].some(fn=>shape(fn.row.slice(fn.start,fn.row.indexOf("{",fn.start)),"fn from(@s:String)->Self"));
    }),"missing owned diagnostic conversion");
  }else ensure(shape(head,"fn @key(&self)->&str",{key})&&b.owner.primitive("str")&&b.kind==="enum",
    "invalid tuple callback");
  return ctx.contractType(b,"export interface "+b.name+" { "+binding(key)+"("+(fatal?"msg: string): never":"): string")+"; }\n");
}
