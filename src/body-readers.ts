// Opening a file is allowed only in a binding that immediately checks its
// Result. Owners cannot escape a lexical using declaration. Move each one
// once, in the loop where it was created, to a verified consuming operation.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {acceptsPath,pathArgument} from "./body-path";
import {nativeIoResult} from "./body-io";
import {ident,term,value,type BodyValues,type Term,type Value,type Variables} from "./body-values";
import type {Row} from "./item-syntax";
import type {RecordBinding} from "./record-index";
import type {Expr,Path} from "./body-syntax";
import type {Pattern} from "./body-pattern";
import type {Use} from "./use";

const file=term("std.fs.File"),reader=term("std.io.BufReader",file);
const ioResult=(t:Term)=>term("Result",t,term("std.io.Error"));
const fileNames=new WeakMap<Term,string>();
const line=ioResult(term("String")),lines=term("Iterator",line),usize=term("usize");
const numbered=term("Iterator",term("tuple",usize,line));
export function readerResult(t:Term){
  return t===line||t.name==="Result"&&fileNames.has(t.args[0]);
}

const declarations=new Map([
  ["std::fs::File","File"],["std::io::BufReader","BufReader"],["std::io::BufRead","BufRead"],
  ["alloc::io::buffered::bufreader::BufReader","BufReader"],["alloc::io::buf_read::BufRead","BufRead"],
]);
function canonical(b?:RecordBinding){
  if(!b?.external||b.kind!=="external"&&b.owner.local)return;
  const key=declarations.get(b.external);
  if(b.kind==="external"||b.kind===(key==="BufRead"?"trait":"struct"))return key;
}

const constructors=new WeakSet<Path>(),moves=new WeakMap<Path,Term>();
const owners=new WeakMap<Value,{frame:object;depth:number;moved:boolean}>();
type Call=Extract<Expr,{kind:"call"}>;
function method(x:Expr,name:string):x is Call&{callee:Extract<Expr,{kind:"field"}>}{
  return x.kind==="call"&&x.callee.kind==="field"&&x.callee.key===name&&!x.callee.types.length;
}
export function readerBinding(x:Expr){
  let call=x;
  if(x.kind==="try"){
    call=x.value;
    if(method(call,"map_err"))call=call.callee.base;
  }else if(method(x,"unwrap")||method(x,"expect")&&x.args[0]?.kind==="literal")call=x.callee.base;
  else if(x.kind==="call"&&x.callee.kind==="path"&&x.callee.path.segments.at(-1)==="new"){
    constructors.add(x.callee.path);
    return;
  }else return;
  if(call.kind==="call"&&call.callee.kind==="path"&&call.callee.path.segments.at(-1)==="open")
    constructors.add(call.callee.path);
}
export function readerLoop(input:Expr){
  const source=method(input,"enumerate")?input.callee.base:input;
  if(method(source,"lines")&&source.callee.base.kind==="path")moves.set(source.callee.base.path,reader);
}
export function readerLocal(v:Value,id:string,depth:number,frame:object){
  const t=v.type,ctor=fileNames.get(t);
  if(!ctor&&t!==reader)return;
  const local=value(t,id);
  owners.set(local,{frame,depth,moved:false});
  return {local,init:ctor?"new "+ctor+"("+v.ts+")":v.ts};
}
export function readerMove(p:Path,v:Value,depth:number,frame:object){
  const kind=v.type===reader?reader:fileNames.has(v.type)?file:undefined;
  if(!kind)return;
  const owner=owners.get(v);
  ensure(owner&&owner.frame===frame&&owner.depth===depth&&!owner.moved&&moves.get(p)===kind,"invalid file or BufReader transfer");
  owner.moved=true;
}

type Scope={local:(name:string)=>string;fresh:()=>string;bind:(name:string,v:Value)=>string};
export function readerIteration(v:Value,p:Pattern,scope:Scope){
  if(v.type!==lines&&v.type!==numbered)return;
  function binding(p:Pattern,t:Term){
    if(p.kind==="wild")return scope.fresh();
    ensure(p.kind==="binding"&&!p.sub&&!p.pinned&&!p.byRef,"invalid line binding");
    const id=scope.local(p.name);
    return scope.bind(p.name,t===line&&!p.mutable?nativeIoResult(line,id):value(t,id,p.mutable));
  }
  if(v.type===numbered){
    ensure(p.kind==="tuple"&&p.items.length===2,"expected an (index, line) pattern");
    // Distinct fields preserve the tuple positions. A heterogeneous JS
    // array would merge the index and Result representations under AOT.
    const pair=p.items.flatMap((item,i)=>{
      if(item.kind==="wild")return [];
      const key=i?"line":"index",local=binding(item,i?line:usize);
      return [key===local?key:key+": "+local];
    });
    return "for (let { "+pair.join(", ")+" } of "+v.ts+")";
  }
  return "for (let "+binding(p,line)+" of "+v.ts+")";
}

type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
export class ReaderValues{
  private readonly names=new Map<string,string>();
  private readonly opened=term("std.fs.File");
  constructor(private readonly space:BodyValues,private readonly cfg:ReadonlySet<string>){}
  private unix(){ensure(this.cfg.has("unix")&&!this.cfg.has("windows"),"expected Unix file input");}
  private use(key:string){
    this.unix();
    const name=this.names.get(key);
    if(name)return name;
    ensure(!this.space.used.has(key),"shadowed reader runtime "+key);
    this.space.used.add(key);
    this.names.set(key,key);
    return key;
  }
  register(u:Use){
    if(u.vis||u.glob||u.extern)return false;
    const scope=this.space.ctx.scope,b=scope.find(u.path),key=canonical(b);
    if(!key)return false;
    this.unix();
    ensure(b&&!this.names.has(key)&&(u.local==="_"?key==="BufRead":sameBinding(scope.find([u.local]),b)&&!this.space.local.has(u.local)),
      "invalid reader import "+u.local);
    this.names.set(key,ident(u.local));
    return true;
  }
  publish(){
    const names=Array.from(this.names);
    if(names.length)return 'import { '+names.map(([k,v])=>(k==="BufRead"?"type ":"")+k+(k===v?"":" as "+v)).join(", ")+' } from "@rc2ts/reader-values";';
  }
  call(p:Path,vars:Variables,args:Expr[],out:Row,emit:Evaluate){
    if(p.qualifier||p.args.some(a=>a.length)||p.segments.length<2)return;
    const ns=p.segments.slice(0,-1),op=p.segments.at(-1);
    if(op!=="open"&&op!=="new"||vars.has(ns.join("::")))return;
    const key=canonical(this.space.ctx.scope.find(ns));
    if(key==="File"&&op==="open"){
      ensure(constructors.has(p)&&args.length===1,"File::open requires an immediate checked binding");
      const path=emit(args[0],out);
      ensure(acceptsPath(path.type),"invalid file path");
      const ctor=this.use("File");
      fileNames.set(this.opened,ctor);
      return nativeIoResult(ioResult(this.opened),ctor+".open("+pathArgument(path)+")");
    }
    if(key==="BufReader"&&op==="new"){
      ensure(constructors.has(p)&&args.length===1&&args[0].kind==="path","expected a file owner");
      moves.set(args[0].path,file);
      const owner=emit(args[0],out);
      ensure(owner.type===this.opened,"BufReader requires an owned file");
      return value(reader,this.use("BufReader")+".new("+owner.ts+")");
    }
  }
  method(input:Value,name:string,args:Expr[],types:Row[]){
    if(input.type===lines&&name==="enumerate"){
      ensure(!args.length&&!types.length,"invalid line enumeration");
      return value(numbered,input.ts+".enumerate()",true);
    }
    if(input.type!==reader)return;
    ensure(name==="lines"&&!args.length&&!types.length&&this.names.has("BufRead"),"unverified BufRead operation");
    return value(lines,"("+input.ts+" satisfies "+this.names.get("BufRead")+").lines()",true);
  }
}
