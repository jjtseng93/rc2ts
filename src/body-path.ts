// Standard path identity comes from name resolution. A local Path (for
// example a syntax tree path) must continue through the ordinary emitter.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {parseBodyType,type BodyType} from "./body-type";
import {bool,borrowed,ident,str,term,unit,value,type BodyValues,type Term,type Value,type Variables} from "./body-values";
import type {Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import type {Use} from "./use";
import type {Expr,Path as ExpressionPath} from "./body-syntax";

const path=term("std.path.Path"),buf=term("std.path.PathBuf");
const os=term("std.ffi.OsStr"),owned=term("std.ffi.OsString");
const display=term("std.path.Display"),lossy=term("std.borrow.CowStr");
const shared=(t:Term)=>borrowed(t,"shared"),opt=(t:Term)=>term("Option",t);
const library=new Map([
  ["std::path::Path",path],["std::path::PathBuf",buf],
  ["std::ffi::os_str::OsStr",os],["std::ffi::os_str::OsString",owned],
  ["std::ffi::OsStr",os],["std::ffi::OsString",owned],
]);
const keys=new Map(Array.from(library.values(),t=>[t.name,t.name.split(".").at(-1)!]));
const native=(t:Term)=>!t.def&&!t.binding&&!t.parameter&&!t.region&&!t.container;
const concrete=(t:Term)=>native(t)&&(keys.has(t.name)||t.name==="String"||t.name==="str");
const dynamic="std.dyn.AsRef",opaque="std.impl.AsRef";
export const pathBound=(t:Term)=>native(t)&&(t.name===dynamic||t.name===opaque)?t.args[0]:undefined;
export const acceptsPath=(t:Term)=>concrete(t)||pathBound(t)?.name===path.name;
export const acceptsOs=(t:Term)=>concrete(t)||pathBound(t)?.name===os.name;
const buffer=(t:Term)=>t.name===buf.name||t.name===owned.name;
const target=(t:Term)=>t.name===buf.name?path:t.name===owned.name?os:undefined;
export const pathArgument=(v:Value)=>v.type.name==="String"&&v.type.borrow==="mut"?v.ts+".text":v.ts;
type Evaluate=(x:Expr,out:Row,want?:Term)=>Value;
function known(b?:RecordBinding){
  if(b?.external&&(b.kind==="struct"||b.kind==="external"))return library.get(b.external);
}
function asRef(b?:RecordBinding){
  return !!b?.external&&(b.kind==="external"||!b.owner.local)&&/^(?:std|core)::convert::AsRef$/.test(b.external);
}

export class PathValues{
  private readonly names=new Map<string,string>();
  constructor(readonly space:BodyValues,readonly cfg:ReadonlySet<string>){}
  private unix(){
    ensure(this.cfg.has("unix")&&!this.cfg.has("windows"),"expected Unix path target");
  }
  private use(t:Term){
    this.unix();
    const key=pathBound(t)?"AsRef":keys.get(t.name)!;
    const local=this.names.get(key);
    if(local)return local;
    ensure(!this.space.used.has(key),"shadowed path type "+key);
    this.space.used.add(key);
    this.names.set(key,key);
    return key;
  }
  register(u:Use){
    const scope=this.space.ctx.scope;
    if(u.vis||u.glob||u.extern||u.local==="_")return false;
    const b=scope.find(u.path),t=known(b);
    if(!t&&!asRef(b))return false;
    this.unix();
    const key=t?keys.get(t.name)!:"AsRef",local=scope.find([u.local]);
    ensure(b&&sameBinding(local,b)&&(t?known(local)===t:asRef(local))&&!this.names.has(key)&&!this.space.local.has(u.local),
      "invalid path import "+u.local);
    this.names.set(key,ident(u.local));
    return true;
  }
  bound(t:BodyType,vars:Variables,scope:RecordScope,resolve:(ty:BodyType)=>Term){
    if((t.kind!=="impl"&&t.kind!=="dyn")||t.bounds.length!==1)return;
    const b=t.bounds[0];
    if(b.kind!=="trait"||b.optional||b.negative||b.async||b.constant||b.binders.length)return;
    const p=b.path,id=p.segments.join("::");
    if(p.call||p.qualifier||p.args.slice(0,-1).some(a=>a.length)||vars.has(id))return;
    const found=scope.find(p.segments);
    if(found?!asRef(found):id!=="AsRef"||!scope.prelude("AsRef"))return;
    const args=p.args.at(-1)!;
    if(args.length!==1||args[0].kind!=="type")return;
    const dst=resolve(args[0].type);
    if(!native(dst)||dst.borrow||dst.name!==path.name&&dst.name!==os.name)return;
    this.unix();
    return term(t.kind==="dyn"?dynamic:opaque,dst);
  }
  named(row:Row,args:Term[],vars:Variables,scope:RecordScope){
    const id=row.join("::");
    if(vars.has(id)||scope===this.space.ctx.scope&&this.space.local.has(id))return;
    const b=scope.find(row);
    return b&&this.external(b,args);
  }
  external(b:RecordBinding,args:Term[]){
    const t=known(b);
    if(!t)return;
    this.unix();
    ensure(!args.length,"unexpected path type arguments");
    return t;
  }
  syntax(t:Term,from:RecordScope):BodyType|undefined{
    const view=pathBound(t);
    if(view){
      const inner=this.syntax(view,from);
      ensure(inner&&asRef(from.find(["std","convert","AsRef"])),"unverified AsRef path argument");
      return parseBodyType([t.name===dynamic?"dyn":"impl","std","::","convert","::","AsRef","<",...inner.row,">"]);
    }
    if(!native(t)||!keys.has(t.name))return;
    const parts=t.name.split(".");
    ensure(!t.args.length&&known(from.find(parts))?.name===t.name,"unverified standard path argument");
    return parseBodyType(parts.flatMap((p,i)=>i?["::",p]:[p]));
  }
  projection(t:Term):string|undefined{
    const view=pathBound(t);
    if(view){
      ensure(t.name!==dynamic||t.borrow==="shared","expected a shared AsRef trait object");
      return 'import("@rc2ts/path-values").AsRef<'+this.projection(view)+">";
    }
    if(!native(t)||!keys.has(t.name))return;
    this.use(t);
    return 'import("@rc2ts/path-values").'+keys.get(t.name);
  }
  spelling(t:Term){
    if(!native(t))return;
    const view=pathBound(t);
    if(view){
      ensure(t.name!==dynamic||t.borrow==="shared","expected a shared AsRef trait object");
      return this.use(t)+"<"+this.use(view)+">";
    }
    if(keys.has(t.name))return this.use(t);
    if(t.name===display.name||t.name===lossy.name)return "string";
  }
  publish(){
    if(this.names.size){
      const list=Array.from(this.names,([key,id])=>(key==="AsRef"?"type ":"")+key+(key===id?"":" as "+id));
      return 'import { '+list.join(", ")+' } from "@rc2ts/path-values";';
    }
  }
  coerce(v:Value,want?:Term){
    if(want&&pathBound(want)&&v.type.name!=="!"){
      const t=v.type,target=pathBound(want)!;
      ensure((target.name===path.name?acceptsPath(t):acceptsOs(t))&&t.pointee?.borrow!=="mut",
        "unsupported AsRef argument "+t.name);
      if(want.name===dynamic){
        // Trait-object coercion needs a reference to a Sized source.
        // A borrowed str is unsized at the pointee, but &&str is valid.
        ensure(want.borrow==="shared"&&t.borrow&&(t.name===dynamic||t.pointee||
          t.name!==path.name&&t.name!==os.name&&t.name!=="str"),"invalid AsRef trait-object source");
      }
      return value(want,pathArgument(v));
    }
    if(want?.borrow==="shared"&&native(want)&&native(v.type)&&v.type.borrow&&target(v.type)?.name===want.name)
      return value(want,v.ts);
    return v;
  }
  private trait(name:string){
    const scope=this.space.ctx.scope;
    ensure(scope.prelude(name)&&!scope.find([name]),"shadowed "+name);
  }
  call(p:ExpressionPath,vars:Variables,args:Expr[],out:Row,expr:Evaluate){
    if(p.qualifier||p.segments.length<2||p.args.some(a=>a.length))return;
    const op=p.segments.at(-1)!;
    if(!["new","from","default"].includes(op))return;
    const t=this.named(p.segments.slice(0,-1),[],vars,this.space.ctx.scope);
    if(!t)return;
    const id=this.use(t);
    if(buffer(t)&&op!=="from"){
      if(op==="default")this.trait("Default");
      ensure(!args.length,"unexpected path constructor arguments");
      return value(t,id+".new()");
    }
    ensure(args.length===1&&(buffer(t)?op==="from":op==="new"),"invalid path constructor");
    if(op==="from")this.trait("From");
    const v=expr(args[0],out);
    ensure(op==="from"?concrete(v.type)&&v.type.borrow!=="mut":
      (t.name===path.name?acceptsPath(v.type):acceptsOs(v.type))&&v.type.borrow,"invalid argument to "+id+"."+op);
    return value(buffer(t)?t:shared(t),id+"."+op+"("+pathArgument(v)+")");
  }
  method(input:Value,name:string,args:Expr[],types:Row[],want:Term|undefined,expr:Evaluate){
    const {type:t,ts}=input;
    if(types.length||!native(t))return;
    const zero=()=>ensure(!args.length,"unexpected arguments for "+name);
    if(name==="as_deref"&&t.name==="Option"&&native(t.args[0])&&!t.args[0].borrow){
      const inner=target(t.args[0]);
      if(inner){zero();return value(opt(shared(inner)),ts);}
    }
    if(t.name===display.name||t.name===lossy.name){
      if(name==="to_string"||name==="into_owned"&&t.name===lossy.name){
        zero();
        return value(term("String"),ts);
      }
      return;
    }
    const view=pathBound(t);
    if(view){
      if(name!=="as_ref")return;
      zero();
      return value(shared(view),this.use(view)+".new("+ts+")");
    }
    if(!concrete(t))return;
    if(name==="into"&&want&&native(want)&&buffer(want)&&!want.borrow){
      zero();
      this.trait("Into");
      ensure(t.borrow!=="mut"&&(!input.write||!!t.borrow),"invalid path conversion");
      return value(want,this.use(want)+".from("+pathArgument(input)+")");
    }
    if(name==="as_ref"&&want?.borrow==="shared"&&native(want)&&(want.name===path.name||want.name===os.name)){
      zero();
      this.trait("AsRef");
      if(t.name===want.name||target(t)?.name===want.name)return value(want,ts);
      return value(want,this.use(want)+".new("+pathArgument(input)+")");
    }
    if(!keys.has(t.name))return;
    const call=(result:Term,count=0,mut=false)=>{
      ensure(args.length===count,"incorrect argument count for "+name);
      if(mut)ensure(input.mutable&&t.borrow!=="shared","E0596 immutable receiver of "+name);
      const receiver=mut?input.write?.()??ts:ts;
      let arg="";
      if(count){
        const setup:Row=[],v=expr(args[0],setup);
        const system=t.name===owned.name||name.endsWith("_extension")||name.endsWith("_file_name");
        ensure(!setup.length&&(system?acceptsOs(v.type):acceptsPath(v.type)),"invalid path argument to "+name);
        arg=pathArgument(v);
      }
      return value(result,receiver+"."+name+"("+arg+")");
    };
    if(buffer(t)){
      if(name==="clear")return call(unit,0,true);
      if(name==="push")return call(unit,1,true);
      if(name==="clone")return call(t.name===buf.name?buf:owned);
      if(t.name===buf.name){
        if(name==="as_path")return call(shared(path));
        if(name==="set_file_name")return call(unit,1,true);
        if(name==="set_extension")return call(bool,1,true);
        if(name==="pop")return call(bool,0,true);
        if(name==="into_os_string"){
          ensure(!t.borrow&&!input.write,"cannot consume borrowed path");
          return call(owned);
        }
      }else if(name==="as_os_str")return call(shared(os));
    }
    if(name==="to_str")return call(opt(shared(str)));
    if(name==="display")return call(display);
    if(name==="to_string_lossy")return call(lossy);
    if(t.name===path.name||t.name===buf.name){
      switch(name){
        case "as_os_str":return call(shared(os));
        case "join":case "with_extension":case "with_file_name":return call(buf,1);
        case "to_path_buf":case "to_owned":return call(buf);
        case "is_relative":case "is_absolute":case "has_root":case "exists":case "is_file":case "is_dir":return call(bool);
        case "starts_with":case "ends_with":return call(bool,1);
        case "parent":return call(opt(shared(path)));
        case "file_name":case "file_stem":case "extension":return call(opt(shared(os)));
      }
    }else{
      if(name==="to_os_string"||name==="to_owned")return call(owned);
      if(name==="is_empty")return call(bool);
      if(name==="len")return call(term("usize"));
    }
  }
}
