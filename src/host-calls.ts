import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringToken,type Expression} from "./record-code";
import {pathAt} from "./record-fields";
import {ref,sameType,type Ref} from "./record-schema";
import {cfgMatches,groupEnd,identifierName,identifierToken} from "./rust";
import {decodeRustString} from "./unescape";
import {HostTypes} from "./host-types";
import {rowMethod} from "./host-rows";

export type Value=Expression&{writable?:boolean};
export function value(type:string|Ref,code:string,writable=false):Value{
  return {type:typeof type==="string"?ref(type):type,code,writable};
}
export function checked(v:Value,t:Ref|string){
  if(!(typeof t==="string"?v.type.name===t:sameType(t,v.type)))throw SyntaxError("unexpected type "+v.type.name);
  return v.code;
}
function expect(v:Value,...names:string[]){
  if(!names.includes(v.type.name))throw SyntaxError("unexpected argument "+v.type.name);
  return v.code;
}
const text=(v:Value)=>expect(v,"String","str");
const pathText=(v:Value)=>expect(v,"String","str","Path","PathBuf");
function literal(token:string){
  const s=stringToken(token);
  if(s!==undefined&&s.isWellFormed()){
    if(token.startsWith('"')&&!/\\(?:u|0|\n)/.test(token)&&!token.includes("\n"))return value("str",token);
    return value("str",JSON.stringify(s));
  }
  if(token.startsWith("'")&&token.endsWith("'")){
    const char=decodeRustString(token.slice(1,-1));
    if(!char.isWellFormed()||Array.from(char).length!==1)throw SyntaxError("invalid character");
    return value("char",/\\(?:u|0)/.test(token)?JSON.stringify(char):token);
  }
}

export class HostCalls {
  constructor(readonly ctx:HostTypes,readonly locals=new Map<string,Value>(),readonly pure=false){}
  private macro(id:string,args:Row[]):Value{
    if(this.ctx.locations&&!args.length&&["file","line","column"].includes(id)&&this.ctx.scope.prelude(id))
      return value(id==="file"?"str":"u32",this.ctx.locations.macro(id));
    if(id==="eprintln"&&args.length===2&&args[0].length===1){
      const pattern=stringToken(args[0][0]);
      if(pattern!==undefined&&pattern.split("{}").length===2&&!/[{}]/.test(pattern.replace("{}","")))
        return value("void",this.ctx.prelude(id)+"("+JSON.stringify(pattern)+", "+text(this.expr(args[1]))+")");
    }
    if(id==="assert_eq"&&args.length===2){
      const a=this.expr(args[0]),b=this.expr(args[1],a.type);
      if(!["str","u32","bool","char"].includes(a.type.name)&&!(a.type.name==="Option"&&a.type.args[0].name==="u32"))
        throw SyntaxError("expected scalar equality");
      return value("void",this.ctx.prelude(id)+"("+a.code+", "+checked(b,a.type)+")");
    }
    if(id==="cfg"&&args.length===1&&this.ctx.scope.prelude(id))
      return value("bool",String(cfgMatches(args[0],this.ctx.cfg)));
    if(id==="option_env"&&args.length===1&&args[0].length===1){
      const key=stringToken(args[0][0]);
      if(!key||/[=\0]/.test(key))throw SyntaxError("invalid option_env key");
      const configured=this.ctx.env.get(key);
      const extra=configured===undefined?"":", "+JSON.stringify(configured);
      return value(ref("Option",[ref("str")]),this.ctx.prelude(id)+"("+JSON.stringify(key)+extra+")");
    }
    if(id==="panic"&&args.length){
      const message=this.macro("format",args);
      return value("never",this.ctx.prelude("panic")+"("+message.code+")");
    }
    if(id==="assert"&&args.length===1)
      return value("void",this.ctx.prelude(id)+"("+checked(this.expr(args[0]),"bool")+")");
    if(id==="format"&&args[0]?.length===1){
      const pattern=stringToken(args[0][0]);
      if(pattern===undefined)throw SyntaxError("expected format string");
      const values:Row=[];
      let n=1;
      const normalized=pattern.replace(/\{([\p{ID_Start}_]\p{ID_Continue}*)?\}/gu,(_,key)=>{
        const v=key?this.locals.get(key):args[n]&&this.expr(args[n++]);
        if(!v)throw SyntaxError("missing format value");
        values.push(expect(v,"str","String","StringRef","IoError"));
        return "{}";
      });
      if(n!==args.length||/[{}]/.test(normalized.replaceAll("{}","")))throw SyntaxError("unsupported format string");
      return value("String",this.ctx.prelude(id)+"("+[JSON.stringify(normalized),...values].join(", ")+")");
    }
    throw SyntaxError("unsupported host macro "+id);
  }
  private call(path:Row,args:Row[],hint?:Ref):Value{
    const name=path.at(-1)!,owner=path.slice(0,-1),raw=path.join(".");
    if(path.length===1&&this.locals.has(name))throw SyntaxError("shadowed function "+name);
    if(path.length===1){
      if(name==="Some"&&args.length===1){
        const arg=this.expr(args[0]);
        if(!["str","String"].includes(arg.type.name)&&!(this.ctx.generators&&arg.type.name==="u32"))
          throw SyntaxError("expected a scalar payload");
        return value(ref("Option",[arg.type]),this.ctx.prelude("Some")+"("+arg.code+")");
      }
      const fn=this.ctx.functions.get(name);
      if(fn&&fn.params.length===args.length){
        const site=this.ctx.locations?.tracked.has(name)?this.ctx.locations.caller(name):undefined;
        const inputs=fn.params.map(({type,mutable},i)=>{
          const arg=this.expr(args[i],type);
          if(mutable&&!arg.writable)throw SyntaxError("immutable command argument");
          return checked(arg,type);
        });
        if(site)inputs.push(site);
        return value(fn.result,name+"("+inputs.join(", ")+")",fn.result.name==="Iterator");
      }
    }
    if(owner.length===1){
      if(owner[0]===this.ctx.locations?.alias&&name==="caller"&&!args.length){
        this.ctx.used=true;
        return value("Location",this.ctx.locations.caller(path.join("::")));
      }
      if(owner[0]==="IntoIterator"&&name==="into_iter"&&args.length===1){
        const arg=this.expr(args[0]);
        expect(arg,"Vec","[]");
        return value(ref("Iter",arg.type.args),this.ctx.prelude(owner[0])+".into_iter("+arg.code+")");
      }
      if(owner[0]==="Vec"&&name==="new"&&!args.length&&hint?.name==="Vec")
        return value(hint,this.ctx.prelude("Vec")+".new()");
      if(owner[0]==="String"&&name==="from_utf8"&&args.length===1)
        return value(ref("Result",[ref("String")]),this.ctx.prelude("String")+".from_utf8("+checked(this.expr(args[0]),"Bytes")+")");
    }
    if(owner.length&&["var","current_exe","args","args_os","set_var"].includes(name)&&
       this.ctx.scope.find(path)?.external==="std::env::"+name){
      this.ctx.used=true;
      if(path[0]==="std")this.ctx.use("std");
      else if(this.ctx.imports.get(path[0])!=="env")throw SyntaxError("expected env import");
      if(name==="var"&&args.length===1)return value("Env",raw+"("+text(this.expr(args[0]))+")");
      if((name==="args"||name==="args_os")&&!args.length)
        return value(ref("ArgsOs",[ref(name==="args"?"String":"OsString")]),raw+"()");
      if(name==="current_exe"&&!args.length&&this.ctx.cfg.has("unix"))
        return value(ref("View",[ref("HostPath")]),raw+"()");
      if(name==="set_var"&&args.length===2)return value("void",raw+"("+args.map(a=>text(this.expr(a))).join(", ")+")");
    }
    if(this.ctx.rows&&owner.length===1&&args.length===1){
      const id=this.ctx.imports.get(owner[0]),external=this.ctx.scope.find(path)?.external;
      if(id==="fs"&&name==="read_to_string"&&external==="std::fs::read_to_string"){
        const p=args[0].length===1?stringToken(args[0][0]):undefined;
        if(p===undefined||!p||p.includes("\0")||p.startsWith("/"))throw SyntaxError("expected a regular local input file");
        this.ctx.used=true;
        return value("Read",raw+"("+JSON.stringify(p)+")");
      }
      if(id==="process"&&name==="exit"&&external==="std::process::exit"&&args[0].length===1&&
         /^\d+$/.test(args[0][0])&&Number(args[0][0])<256)
        return value("never",raw+"("+Number(args[0][0])+")");
    }
    const b=owner.length&&this.ctx.scope.find(owner);
    if(!b||!b.external)throw SyntaxError("unsupported host call "+raw);
    if(path[0]==="std")this.ctx.use("std");
    else if(!this.ctx.imports.has(path[0]))throw SyntaxError("missing import "+path[0]);
    if(["std::ffi::OsString","std::ffi::os_str::OsString"].includes(b.external)&&name==="from"&&args.length===1)
      return value("OsString",raw+"("+text(this.expr(args[0]))+")");
    if(b.external==="std::process::Command"&&name==="new"&&args.length===1){
      this.ctx.used=true;
      return value("Command",raw+"("+pathText(this.expr(args[0]))+")",true);
    }
    if(b.external==="std::process::Stdio"&&name==="inherit"&&!args.length)return value("Stdio",raw+"()");
    if(b.external==="std::path::Path"&&name==="new"&&args.length===1)return value("Path",raw+"("+pathText(this.expr(args[0]))+")");
    if(b.external==="std::path::PathBuf"&&name==="from"&&args.length===1)return value("PathBuf",raw+"("+pathText(this.expr(args[0]))+")");
    throw SyntaxError("unsupported host call "+raw);
  }
  private primary(cursor:MethodSyntax,hint?:Ref):Value{
    const token=cursor.peek();
    if(!token)throw SyntaxError("empty expression");
    if(token==="["){
      const items=parts(cursor.group("["),true).map(a=>this.expr(a));
      const element=items[0]?.type??ref("str");
      if(!["str","String"].includes(element.name))throw SyntaxError("expected an array of text");
      return value(ref("[]",[element]),"["+items.map(v=>checked(v,element)).join(", ")+"]");
    }
    if(token==="("){
      const v=this.expr(cursor.group("("),hint);
      return {...v,code:"("+v.code+")"};
    }
    if((this.ctx.locations||this.ctx.generators)&&/^\d[\d_]*(?:u32)?$/.test(token)&&this.ctx.scope.primitive("u32")){
      const n=Number(token.replaceAll("_","").replace(/u32$/,""));
      if(!Number.isSafeInteger(n)||n>0xffffffff)throw SyntaxError("u32 out of range");
      cursor.take();
      return value("u32",String(n));
    }
    const item=literal(token);
    if(item){cursor.take();return item;}
    if(cursor.accept("true")||cursor.accept("false"))return value("bool",token);
    const {path,end}=pathAt(cursor.rest());
    for(let i=0;i<end;i++)cursor.take();
    if(this.pure&&["(","!"].includes(cursor.peek()))throw SyntaxError("impure iterator adapter");
    if(path.length===1&&cursor.accept("!")){
      if(path[0]==="vec"&&cursor.peek()==="["&&this.ctx.scope.prelude("vec")){
        const items=parts(cursor.group("["),true).map(arg=>this.expr(arg));
        const element=items[0]?.type??ref("_");
        return value(ref("Vec",[element]),"["+items.map(v=>checked(v,element)).join(", ")+"]");
      }
      return this.macro(path[0],parts(cursor.group("("),true));
    }
    if(["DLL_PREFIX","DLL_SUFFIX"].includes(path.at(-1)!)&&this.ctx.cfg.has("unix")&&
        this.ctx.scope.find(path)?.external==="std::env::consts::"+path.at(-1)){
      if(path[0]==="std")this.ctx.use("std");
      else if(this.ctx.imports.get(path[0])!=="env")throw SyntaxError("unexpected constant owner");
      return value("str",path.join("."));
    }
    if(cursor.peek()==="(")return this.call(path,parts(cursor.group("("),true),hint);
    const bound=path.length===1&&this.locals.get(path[0]);
    if(!bound&&this.ctx.generators&&path.length===1&&path[0]==="None"&&hint?.name==="Option")
      return value(hint,this.ctx.prelude("None"));
    if(!bound)throw SyntaxError("unknown host variable "+path.join("::"));
    return bound;
  }
  private iterator(v:Value,name:string,args:Row[]):Value{
    const element=v.type.args[0];
    if(name==="chain"&&args.length===1){
      const other=this.expr(args[0]);
      expect(other,"[]","Vec","Iter");
      if(!sameType(element,other.type.args[0]))throw SyntaxError("incompatible iterator element");
      // Keep arrays and iterator records at different AOT call sites.
      const append=other.type.name==="Iter"?other.code+".collect()":other.code;
      return value(v.type,v.code+".chain("+append+")");
    }
    if(name==="collect"&&!args.length)return value(ref("Vec",[element]),v.code+".collect()");
    const input=args[0];
    if(["map","filter","any","is_some_and"].includes(name)&&args.length===1){
      let fn:string,result:Ref;
      if(name==="map"&&input.length===3&&input[0]==="str"&&input[1]==="::"&&
         ["trim","to_string"].includes(input[2])&&element.name==="str"){
        result=ref(input[2]==="trim"?"str":"String");
        fn=this.ctx.prelude("str")+"."+input[2];
      }else{
        const [bar,binding,end,...body]=input;
        if(bar!=="|"||end!=="|"||!identifierToken(binding))throw SyntaxError("expected a closure");
        const id=this.ctx.binding(binding);
        const nested=new HostCalls(this.ctx,new Map([[id,value(element,id)]]),true);
        const expr=nested.expr(body);
        if(name!=="map")checked(expr,"bool");
        fn=id+" => "+expr.code;
        result=name==="map"?expr.type:element;
      }
      const type=name==="any"||name==="is_some_and"?ref("bool"):ref(v.type.name==="Entry"?"Option":"Iter",[result]);
      return value(type,v.code+"."+name+"("+fn+")");
    }
    throw SyntaxError("unsupported iterator adapter "+name);
  }
  private method(v:Value,name:string,args:Row[]):Value{
    const {code,type}=v;
    if(this.pure&&(!["str","String","OsString","View"].includes(type.name)||
       !["is_empty","trim","contains","to_owned","to_string","to_str","is_some_and","starts_with","clone"].includes(name)))
      throw SyntaxError("unsupported adapter call "+name);
    if(this.ctx.rows&&["Read","Text","Rows","RowVec"].includes(type.name))
      return rowMethod(this.ctx,this.locals,v,name,args);
    if(type.name==="Iterator"&&v.writable&&name==="next"&&!args.length)
      return value(ref("Option",type.args),code+".next()");
    if(type.name==="Location"&&!args.length&&["file","line","column"].includes(name))
      return value(name==="file"?"str":"u32",code+"."+name+"()");
    if(type.name==="Iter"&&name!=="is_some_and"||type.name==="View"&&name==="is_some_and"&&type.args[0].name==="str")
      return this.iterator(v,name,args);
    if(type.name==="Entry"&&name==="map")return this.iterator(v,name,args);
    if(type.name==="View"&&name==="unwrap"&&!args.length)return value(type.args[0],code+".unwrap()");
    if(type.name==="Option"&&name==="expect"&&args.length===1)
      return value(type.args[0],this.ctx.use("expect")+"("+code+", "+text(this.expr(args[0]))+")");
    if(type.name==="HostPath"){
      if(name==="join"&&args.length===1)return value("HostPath",code+".join("+text(this.expr(args[0]))+")");
      if(!args.length&&["parent","file_name","to_str"].includes(name)){
        const inner=name==="parent"?"HostPath":name==="file_name"?"OsString":"str";
        return value(ref("View",[ref(inner)]),code+"."+name+"()");
      }
    }
    if(type.name==="OsString"){
      if(name==="to_str"&&!args.length)
        return value(ref("View",[ref("str")]),this.ctx.use("OsString")+".to_str("+code+")");
      if(v.writable&&name==="push"&&args.length===1){
        const piece=this.expr(args[0]);
        const append=piece.type.name==="HostPath"?piece.code+".text":expect(piece,"str","String","OsString","Path","PathBuf");
        return value("void",code+" += "+append);
      }
    }
    if(type.name==="ArgsOs"){
      if(name==="skip"&&args.length===1&&args[0].length===1&&/^\d+$/.test(args[0][0])&&Number.isSafeInteger(Number(args[0][0])))
        return value(type,code+".skip("+Number(args[0][0])+")");
      if(name==="collect"&&!args.length)return value(ref("Vec",type.args),code+".collect()");
    }
    if(type.name==="Vec"){
      if((name==="iter"||name==="into_iter")&&!args.length)return value(ref("Iter",type.args),this.ctx.use(name)+"("+code+")");
      if((name==="get"||name==="remove"&&v.writable)&&args.length===1&&args[0].length===1&&
         /^\d+$/.test(args[0][0])&&Number.isSafeInteger(Number(args[0][0]))&&type.args[0].name==="String"){
        const out=name==="get"?ref("Entry",[ref("StringRef")]):type.args[0];
        return value(out,this.ctx.use(name)+"("+code+", "+Number(args[0][0])+")");
      }
      if(name==="is_empty"&&!args.length)return value("bool","("+code+".length === 0)");
      if(v.writable&&name==="clear"&&!args.length)return value("void",code+".length = 0");
      if(v.writable&&name==="push"&&args.length===1){
        const item=this.expr(args[0]);
        if(type.args[0].name==="_")type.args[0]=item.type;
        return value("void",code+".push("+checked(item,type.args[0])+")");
      }
      if(v.writable&&name==="extend"&&args.length===1){
        const src=this.expr(args[0]);
        if(type.args[0].name==="_"&&src.type.name==="Vec")type.args[0]=src.type.args[0];
        return value("void",this.ctx.use("extend")+"("+code+", "+checked(src,type)+")");
      }
    }
    if(name==="unwrap"&&!args.length){
      if(type.name==="Result")return value(type.args[0],code+".unwrap()");
      if(type.name==="Option")return value(type.args[0],this.ctx.use("unwrapOption")+"("+code+")");
    }
    if(type.name==="Command"&&v.writable){
      if(name==="exec"&&!args.length&&this.ctx.cfg.has("unix")&&[...this.ctx.imports.values()].includes("CommandExt"))
        return value("IoError",code+".exec()");
      if(name==="output"&&!args.length)return value(ref("Result",[ref("Output")]),code+".output()");
      const values=args.map(a=>this.expr(a));
      let inputs:Row|undefined;
      if(name==="env"&&values.length===2)inputs=values.map(pathText);
      if(name==="stderr"&&values.length===1)inputs=[checked(values[0],"Stdio")];
      if(name==="arg"&&values.length===1)inputs=[pathText(values[0])];
      if(name==="args"&&values.length===1&&["[]","Vec"].includes(values[0].type.name)&&
         ["str","String","OsString"].includes(values[0].type.args[0].name))inputs=[values[0].code];
      if(inputs)return value("Command",code+"."+name+"("+inputs.join(", ")+")",true);
    }
    if(type.name==="Path"&&name==="to_owned"&&!args.length)return value("PathBuf",this.ctx.use("Path")+".to_owned("+code+")");
    if(type.name==="StringRef"&&name==="starts_with"&&args.length===1)
      return value("bool",code+".startsWith("+expect(this.expr(args[0]),"str","char")+")");
    if(type.name==="String"||type.name==="str"){
      if(this.ctx.generators&&type.name==="String"&&name==="clear"&&v.writable&&!args.length)
        return value("void",code+' = ""');
      if(name==="clone"&&!args.length&&type.name==="String")return value(type,this.ctx.use("borrow")+"("+code+").clone()");
      if((name==="to_owned"||name==="to_string")&&!args.length)
        return value("String",this.ctx.use("borrow")+"("+code+")."+name+"()");
      const fn=this.ctx.prelude("str")+"."+name+"("+code;
      if(!args.length){
        if(name==="trim")return value("str",fn+")");
        if(name==="is_empty")return value("bool",fn+")");
      }
      if(args.length===1){
        const input=expect(this.expr(args[0]),"str","char"),call=fn+", "+input+")";
        if(name==="starts_with")return value("bool",code+".startsWith("+input+")");
        if(name==="contains")return value("bool",call);
        if(name==="split")return value(ref("Iter",[ref("str")]),call);
        if(name==="split_once")return value(ref("Option",[ref("()",[ref("str"),ref("str")])]),call);
      }
    }
    if((type.name==="[]"||type.name==="Vec")&&["String","str"].includes(type.args[0].name)&&name==="join"&&args.length===1)
      return value("String",code+".join("+text(this.expr(args[0]))+")");
    throw SyntaxError("unsupported host method "+type.name+"."+name);
  }
  expr(row:Row,hint?:Ref):Value{
    for(const ops of [["||"],["&&"],["==","!="],["+"]]){
      let i=-1;
      for(let j=0;j<row.length;j++){
        if(["(","[","{"].includes(row[j]))j=groupEnd(row,j)-1;
        else if(ops.includes(row[j]))i=j;
      }
      if(i<0)continue;
      const a=this.expr(row.slice(0,i)),b=this.expr(row.slice(i+1)),op=row[i];
      if(op==="+")return value("String",checked(a,"String")+" + "+checked(b,"str"));
      if((op==="=="||op==="!=")&&a.type.name==="u32"&&sameType(a.type,b.type))
        return value("bool",a.code+" "+op+"= "+b.code);
      if((op==="=="||op==="!=")&&a.type.name==="Option"&&sameType(a.type,b.type)&&a.type.args[0].name==="str")
        return value("bool",a.code+" "+op+"= "+b.code);
      if(op==="=="||op==="!=")
        return value("bool",expect(a,"String","str","OsString")+" "+op+"= "+expect(b,"String","str","OsString"));
      return value("bool",checked(a,"bool")+" "+op+" "+checked(b,"bool"));
    }
    if(row[0]==="!"){
      const inner=checked(this.expr(row.slice(1)),"bool");
      return value("bool","!"+inner);
    }
    if(row[0]==="&"){
      if(row[1]==="*"&&row[2]==="*"&&row.length===4)return value("str",checked(this.expr(row.slice(3)),"StringRef"));
      if(row[1]==="mut"&&row.length===3){
        const slot=this.locals.get(row[2]);
        if(slot?.type.name==="Command"&&slot.writable)return slot;
        throw SyntaxError("expected mutable command");
      }
      const arg=this.expr(row.slice(1));
      if(arg.type.name==="String")return value("str",arg.code);
      if(arg.type.name==="PathBuf")return value("Path",arg.code);
      if(arg.type.name==="Vec")return value(ref("[]",arg.type.args),arg.code);
      if(["str","[]"].includes(arg.type.name))return value(arg.type,arg.code);
      throw SyntaxError("unsupported host borrow");
    }
    const cursor=new MethodSyntax(row);
    let v=this.primary(cursor,hint);
    while(cursor.accept(".")){
      const name=identifierName(cursor.take());
      const field=v.type.def?.fields?.get(name);
      if(field){v=value(field.ref,v.code+"."+name);continue;}
      if(name==="collect"&&cursor.accept("::","<","Vec","<","_",">",">")&&!this.ctx.scope.prelude("Vec"))
        throw SyntaxError("unexpected collection type");
      if(v.type.name==="Output"&&name==="stdout")v=value("Bytes",v.code+".stdout");
      else if(v.type.name==="()"&&/^(?:0|[1-9]\d*)$/.test(name)&&v.type.args[Number(name)])
        v=value(v.type.args[Number(name)],v.code+"["+name+"]");
      else v=this.method(v,name,parts(cursor.group("("),true));
    }
    cursor.done();
    return v;
  }
}
