// A borrowed str decoder and a consuming String decoder have different
// error types. Only the latter can return the original Vec to its caller.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {parseBodyType} from "./body-type";
import {byteString} from "./file-format";
import {cowText} from "./body-cow";
import {borrowed,ident,same,str,term,value,type BodyValues,type Term,type Value,type Variables} from "./body-values";
import type {Expr,Path} from "./body-syntax";
import type {Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Use} from "./use";

type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
const shared=(t:Term)=>borrowed(t,"shared");
const vec=term("Vec",term("u8")),bytes=shared(term("slice",term("u8"))),string=term("String");
const utf8=term("std.str.Utf8Error"),fromUtf8=term("std.string.FromUtf8Error");
const direct=Symbol("direct UTF-8 decoder");
type Decoded=Value&{[direct]?:true};
const native=(t:Term)=>!t.binding&&!t.def&&!t.parameter&&!t.container&&!t.region;
export const utf8Error=(t:Term)=>native(t)&&(t.name===utf8.name||t.name===fromUtf8.name);
const standard=new Map([
  ["std::string::String","String"],["alloc::string::String","String"],
  ["core::str::from_utf8","from_utf8"],["core::str::Utf8Error","Utf8Error"],
  ["std::str","str"],["core::str","str"],
  ["std::str::from_utf8","from_utf8"],["core::str::converts::from_utf8","from_utf8"],
  ["std::str::Utf8Error","Utf8Error"],["core::str::error::Utf8Error","Utf8Error"],
  ["std::string::FromUtf8Error","FromUtf8Error"],["alloc::string::FromUtf8Error","FromUtf8Error"],
]);
function keyOf(b?:RecordBinding){
  if(b?.external&&(b.kind==="external"||!b.owner.local))return standard.get(b.external);
}
export function byteLiteral(token:string){
  const buf=byteString(token);
  if(buf===undefined)return;
  const type={...term("array",term("u8")),length:buf.length};
  return value(shared(type),"["+Array.from(buf,c=>c.charCodeAt(0)).join(", ")+"]");
}
export class Utf8Values{
  private readonly names=new Map<string,string>();
  constructor(readonly space:BodyValues){}
  private use(key:string){
    const alias=this.names.get(key);
    if(alias)return alias;
    ensure(!this.space.used.has(key),"shadowed UTF-8 helper "+key);
    this.names.set(key,key);
    this.space.used.add(key);
    return key;
  }
  register(u:Use){
    if(u.vis||u.glob||u.extern||u.local==="_")return false;
    const scope=this.space.ctx.scope,b=scope.find(u.path),key=keyOf(b);
    if(!key)return false;
    const local=scope.find([u.local]);
    ensure(b&&sameBinding(local,b)&&keyOf(local)===key&&!this.names.has(key)&&!this.space.local.has(u.local),
      "invalid UTF-8 import "+u.local);
    this.names.set(key,ident(u.local));
    // The module itself is consumed by name resolution. Bare str types
    // and method receivers can still use the standard primitive helper.
    if((key==="str"||key==="String")&&u.local===key)this.space.used.delete(key);
    return true;
  }
  external(b:RecordBinding,args:Term[]){
    const key=keyOf(b);
    if(key==="String"){ensure(!args.length,"unexpected String arguments");return string;}
    if(key==="Utf8Error"||key==="FromUtf8Error"){
      ensure(!args.length,"unexpected UTF-8 error arguments");
      return key==="Utf8Error"?utf8:fromUtf8;
    }
  }
  syntax(t:Term,from:RecordScope){
    if(!utf8Error(t))return;
    const pieces=t.name.split(".");
    ensure(keyOf(from.find(pieces))===pieces.at(-1),"unverified UTF-8 error type");
    return parseBodyType(pieces.flatMap((s,i)=>i?["::",s]:[s]));
  }
  projection(t:Term){
    if(utf8Error(t))return 'import("@rc2ts/utf8-values").'+t.name.split(".").at(-1);
  }
  spelling(t:Term){
    if(utf8Error(t))return this.use(t.name.split(".").at(-1)!);
  }
  publish(){
    const imports:string[]=[];
    for(const [key,id] of this.names)if(key!=="str"&&key!=="String")imports.push(key+(key===id?"":" as "+id));
    if(imports.length)return 'import { '+imports.join(", ")+' } from "@rc2ts/utf8-values";';
  }
  call(p:Path,vars:Variables,args:Expr[],out:Row,expr:Evaluate){
    if(p.qualifier||p.args.some(a=>a.length))return;
    const ns=p.segments.slice(0,-1),owner=ns.join("::"),op=p.segments.at(-1)!;
    if(vars.has(owner)||this.space.local.has(owner))return;
    if(!["from_utf8","from_utf8_lossy","from_utf8_lossy_owned",this.names.get("from_utf8")].includes(op))return;
    const scope=this.space.ctx.scope;
    const consuming=ns.length>0&&["from_utf8","from_utf8_lossy","from_utf8_lossy_owned"].includes(op)&&(owner==="String"&&scope.prelude("String")||keyOf(scope.find(ns))==="String");
    if(!consuming&&!(op==="from_utf8"&&owner==="str"&&scope.primitive("str"))&&
        keyOf(scope.find(p.segments))!=="from_utf8")return;
    ensure(args.length===1,"expected one UTF-8 byte buffer");
    const owned=consuming&&op!=="from_utf8_lossy",input=expr(args[0],out,owned?vec:bytes),t=input.type;
    ensure(native(t)&&!t.pointee&&t.args.length===1&&!t.args[0].borrow&&same(t,owned?vec:bytes)&&
      (owned?!t.borrow&&!input.write&&!input.lease:!!t.borrow),"invalid UTF-8 byte buffer");
    const call=(consuming?this.use("Utf8")+"."+op:this.use("from_utf8"))+"("+input.ts+")";
    if(consuming&&op!=="from_utf8")return value(owned?string:cowText,call);
    const r:Decoded=value(owned?term("Result",string,fromUtf8):term("Result",shared(str),utf8),call);
    r[direct]=true;
    return r;
  }
  method(input:Value,name:string,args:Expr[],types:Row[],expr:Evaluate){
    const {type:t,ts}=input;
    if(types.length||!native(t))return;
    if(t.name==="Result"&&utf8Error(t.args[1])&&["unwrap","expect","unwrap_err"].includes(name)){
      ensure(!t.borrow&&args.length===Number(name==="expect"),"invalid UTF-8 result operation");
      const err=name==="unwrap_err";
      if(err)ensure(native(t.args[0])&&["str","String"].includes(t.args[0].name),"missing Debug for UTF-8 result");
      const setup:Row=[],msg=args.length?expr(args[0],setup,shared(str)).ts:"";
      ensure(!setup.length,"nonlocal UTF-8 error message");
      const emit=(input as Decoded)[direct]?ts+"."+name+"("+msg+")":
        this.use("Utf8")+"."+(err?"unwrap_err":"unwrap")+"("+ts+(msg?", "+msg:"")+")";
      return value(t.args[err?1:0],emit);
    }
    if(args.length)return;
    if(t.name==="String"&&name==="into_bytes"){
      ensure(!t.borrow&&!input.write&&!input.lease,"cannot move a borrowed String");
      return value(vec,this.use("Utf8")+".into_bytes("+ts+")");
    }
    if(!utf8Error(t))return;
    const result=(v:Term)=>value(v,ts+"."+name+"()");
    if(name==="to_string")return result(string);
    if(t.name===utf8.name){
      if(name==="valid_up_to")return result(term("usize"));
      if(name==="error_len")return result(term("Option",term("usize")));
    }else{
      if(name==="as_bytes")return result(bytes);
      if(name==="utf8_error")return result(utf8);
      if(name==="into_bytes"){
        ensure(!t.borrow&&!input.write&&!input.lease,"cannot move bytes from a borrowed error");
        return result(vec);
      }
    }
  }
}
