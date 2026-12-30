import {ref,type Ref,typeText} from "./record-schema";
import {stringToken} from "./record-code";
import {recordInitializer,updateLiteral} from "./record-syntax";
import {byteString,decimalFloat,hexWrite} from "./file-format";
import {ident,parts,close,type Row} from "./source-items";
import {identifierName,identifierToken} from "./rust";
import {integerDivision} from "./scalar-block";
import {numeric,requireType,stringType,TextItems,tsType,localFunction,type FunctionInfo} from "./text-items";
import {binaryAt,binaryRank} from "./item-syntax";
import {decodeRustString} from "./unescape";
import {mapClosure} from "./iterator-map";
import {sliceCall} from "./text-slices";

export type TextValue={code:string;type:Ref;mutable?:boolean;cell?:string;tuple?:TextValue[];owned?:string};
export type Locals=Map<string,TextValue>;
export function value(type:string|Ref,code:string,mutable=false):TextValue{
  return {type:typeof type==="string"?ref(type):type,code,mutable};
}
const str=ref("str"),unit=ref("void");
const byteSlice=ref("[]",[ref("u8")]);
function bytes(t:Ref){return t.name==="[]"&&t.args[0]?.name==="u8";}
const result=(ok:Ref,error:Ref=str)=>ref("Result",[ok,error]);
function arity(name:string,args:unknown[],count:number){
  if(args.length!==count)throw SyntaxError("E0061 "+name+" expects "+count+" arguments");
}
function checkArgs(name:string,args:TextValue[],expected:Ref[]){
  arity(name,args,expected.length);
  args.forEach((v,i)=>requireType(v.type,expected[i]));
}
function pathArg(name:string,args:TextValue[]){
  arity(name,args,1);
  const {code,type}=args[0];
  if(type.name==="$Path")return code+".path";
  if(type.name!=="PathBuf")requireType(type,str);
  return code;
}
export function pathAt(row:Row,at=0){
  const path:Row=[];
  if(row[at]==="::"){path.push("");at++;}
  path.push(ident(row[at++]));
  while(row[at]==="::"&&identifierToken(row[at+1])){path.push(identifierName(row[at+1]));at+=2;}
  return {path,at};
}

export abstract class TextExpressions {
  constructor(readonly items:TextItems,readonly fn:FunctionInfo){}
  abstract closure(locals:Locals,row:Row,input:Ref,result:Ref):string;
  abstract propagate(input:TextValue,out?:Row):TextValue;

  mapExpr(locals:Locals,row:Row,input:Ref){
    const {name,body}=mapClosure(this.items.g,row),child=new Map(locals);
    const arg=ident(name)+(this.items.aliases.has(name)||this.items.functions.has(name)?"$":"");
    child.set(name,value(input,arg));
    const result=this.expr(child,body);
    return value(result.type,arg+" => "+result.code);
  }
  private print(locals:Locals,name:string,group:string){
    const [format,...params]=parts(this.items.g.body(group),true);
    if(!format&&!name.endsWith("ln"))throw SyntaxError("missing format string for "+name+"!");
    const pattern=format?.length===1?stringToken(format[0]):undefined;
    if(pattern===undefined&&format)throw SyntaxError("expected literal format string");
    const args:Row=[];
    let index=0;
    const fmt=(pattern??"").replace(/\{\{|\}\}|\{([^{}]*)\}|[{}]/g,(token,key)=>{
      if(token==="{{"||token==="}}")return token;
      const debug=key?.endsWith(":?");
      if(debug)key=key.slice(0,-2);
      const fixed=/^([^:]*):([1-9]\d*)?\.(\d+)$/.exec(key??"");
      if(fixed)key=fixed[1];
      if(key===undefined||key&&!identifierToken(key))throw SyntaxError("unsupported format slot "+token);
      const p=key?[key]:params[index++];
      if(!p)throw SyntaxError("missing argument to "+name);
      const arg=this.expr(locals,p);
      const display=arg.type.name==="Box"?arg.type.args[0]:arg.type;
      if(display.name==="f64"&&!debug){
        this.items.native.add("float");
        if(fixed){
          const width=Number(fixed[2]??0),precision=Number(fixed[3]);
          if(precision>100||width>65535)throw SyntaxError("unsupported floating-point width or precision");
          args.push("$fixed("+arg.code+", "+precision+(width?", "+width:"")+")");
        }else args.push("$displayFloat("+arg.code+", false)");
        return "{}";
      }
      if(fixed)throw SyntaxError("expected f64 for "+token);
      if(debug&&display.name==="Vec"&&numeric(display.args[0])){
        args.push(arg.code);
        return "{:?}";
      }
      if(debug&&(stringType(display)||display.name==="Vec"||display.name==="[]"||display.name==="$Slice")){
        this.items.native.add("debug");
        const input=display.name==="$Slice"?"Array.from("+arg.code+")":arg.code;
        args.push((stringType(display)?"$quoted":"$debug")+"("+input+")");
        return "{}";
      }
      if(!numeric(display)&&!stringType(display)&&display.name!=="bool"&&!this.items.importedTypes.has(display.name))throw SyntaxError("unsupported Display type "+typeText(arg.type));
      args.push(arg.code);
      return "{}";
    });
    if(index!==params.length)throw SyntaxError("unused format argument");
    this.items.native.add("print");
    if(name==="format")return value("string","$format("+JSON.stringify(fmt)+", ["+args.join(", ")+"])");
    if(!name.endsWith("ln"))this.items.native.add("write");
    return value(unit,name+"("+[JSON.stringify(fmt),...args].join(", ")+")");
  }
  private call(locals:Locals,path:Row,group:string,hint?:Ref):TextValue{
    const module=this.items, name=module.path(path),code=module.qualified.get(name)??path.filter(Boolean).join(".");
    const args=parts(module.g.body(group),true).map(p=>this.expr(locals,p));
    const fn=localFunction(this.fn,path.join("::"))??module.signatures.get(name);
    if(path.length===1&&this.fn.inputs?.imports.has(code)){
      if(hint?.name!=="bool")throw SyntaxError("expected test predicate "+code);
      this.fn.inputs.predicate(code,args.map(a=>a.type));
      return value("bool",code+"("+args.map(a=>a.code).join(", ")+")");
    }
    let resultType:Ref|undefined;
    if(fn&&(fn.bound||fn.params.some(p=>p.type.name==="$Slice"))){
      arity(name,args,fn.params.length);
      module.native.add("file");
      resultType=sliceCall(fn,args,this.fn.bound);
    }
    const call=code+"("+args.map((p,i)=>{
      if(p.type.name==="Vec"&&fn?.params[i]&&bytes(fn.params[i].type)){
        module.native.add("bytes");
        return "$asBytes("+p.code+")";
      }
      return p.code;
    }).join(", ")+")";
    if(fn){
      if(fn.receiver)throw SyntaxError("expected method receiver for "+name);
      if(!resultType)checkArgs(name,args,fn.params.map(p=>p.type));
      return value(resultType??fn.result,fn.async?"(await "+call+")":call);
    }
    if(name==="String::new"||name==="String::from"){
      checkArgs(name,args,name==="String::new"?[]:[str]);
      return {...value("string","String("+(args[0]?.code??"")+")"),owned:args[0]?.code};
    }
    if(name==="std::path::PathBuf::from"||name==="std::path::Path::new"||name==="std::fs::metadata"){
      module.native.add("path");
      module.native.add("file");
      const arg=pathArg(name,args);
      if(name==="std::fs::metadata"){
        const op=path.length===1?code:path.length===2?"$metadata":"$std.fs.metadata";
        return value(result(ref("$Metadata")),op+"("+arg+")");
      }
      const owned=name==="std::path::PathBuf::from";
      const op=module.aliases.has(path[0])?code:owned?"$std.path.PathBuf.from":"$std.path.Path.new";
      return value(owned?"PathBuf":"$Path",op+"("+arg+")");
    }
    if(name==="Vec::new"){
      arity(name,args,0);
      const type=hint?.name==="Vec"?hint:ref("Vec",[str]);
      return value(type,code+(stringType(type.args[0])?"":"<"+tsType(type.args[0])+">")+"()");
    }
    if(name==="std::collections::VecDeque::new"||name==="std::collections::VecDeque::with_capacity"){
      checkArgs(name,args,name.endsWith("::new")?[]:[ref("usize")]);
      module.native.add("deque");
      return value(ref("VecDeque",[ref("string")]),call);
    }
    if(name==="Ok"||name==="Err"){
      module.native.add("result");
      const ok=name==="Ok";
      arity(name,args,1);
      return value(ok?result(args[0].type,ref("never")):result(ref("never"),args[0].type),
        ok&&args[0].type.name==="void"&&args[0].code==="undefined"?"Ok()":call);
    }
    module.native.add("file");
    if(name==="std::fs::File::open"||name==="std::io::BufReader::new"){
      module.native.add("reader");
      const open=name==="std::fs::File::open";
      if(!open)checkArgs(name,args,[ref("$InputFile")]);
      const op=path.length===2?code:open?"$fs.File.open":"$Buffered.new";
      const invoke=op+"("+(open?pathArg(name,args):args[0].code)+")";
      return open?value(result(ref("$InputFile")),"$fd("+invoke+")"):value("$Buffered",invoke);
    }
    if(name==="std::env::args"){module.native.add("env");arity(name,args,0);return value("Args",call);}
    if(name==="std::process::exit"){checkArgs(name,args,[ref("i32")]);return value("never",call);}
    if(name==="std::env::var"){module.native.add("env");checkArgs(name,args,[str]);return value(result(ref("string")),call);}
    if(name==="std::fs::read_to_string"||name==="std::fs::read"){
      const arg=pathArg(name,args);
      return value(result(name.endsWith("::read")?byteSlice:ref("string")),"$io(await "+code+"("+arg+"))");
    }
    throw SyntaxError("unresolved call "+name);
  }
  private method(locals:Locals,owner:TextValue,name:string,group:string,annotation?:Ref):TextValue{
    const {type,code}=owner,raw=parts(this.items.g.body(group),true);
    const own=type.name,key=own+"."+name;
    if(name==="map"&&(own==="SliceIter"||own==="Range")&&!annotation){
      arity(key,raw,1);
      const mapped=this.mapExpr(locals,raw[0],type.args[0]);
      return value(ref(own==="Range"?"Mapped":"Iter",[mapped.type]),code+".map("+mapped.code+")");
    }
    if(own==="Mapped"&&name==="all"){
      arity(key,raw,1);
      return value("bool",code+".every("+this.closure(locals,raw[0],type.args[0],ref("bool"))+")");
    }
    if(own==="Chars"&&name==="map"){
      arity(key,raw,1);
      const path=raw[0],binding=path.join("");
      const fn=localFunction(this.fn,binding)??this.items.signatures.get(this.items.path(path.filter(t=>t!=="::")));
      if(!fn||fn.async||fn.params.length!==1||fn.params[0].type.name!=="char"||fn.result.name!=="char")
        throw SyntaxError("expected fn(char) -> char");
      return value("MappedChars",code+".map("+binding.replaceAll("::",".")+")");
    }
    if(name==="unwrap_or_else"&&own==="Result"){
      arity(key,raw,1);
      const fn=this.closure(locals,raw[0],type.args[1],type.args[0]);
      return value(type.args[0],code+".unwrap_or_else("+fn+")");
    }
    const args=raw.map(arg=>this.expr(locals,arg));
    const method=this.items.signatures.get(this.items.path([own,name]));
    if(method?.receiver){
      if(method.receiver.mutable&&!owner.mutable)throw SyntaxError("E0596 expected mutable receiver");
      checkArgs(key,args,method.params.map(p=>p.type));
      const invoke=code+"."+name+"("+args.map(a=>a.code).join(", ")+")";
      return value(method.result,method.async?"(await "+invoke+")":invoke);
    }
    if(own==="$Buffered"&&name==="read_line"){
      checkArgs(key,args,[str]);
      if(!args[0].cell||!owner.mutable||raw[0][0]!=="&"||raw[0][1]!=="mut")throw SyntaxError("expected mutable String buffer");
      return value(result(ref("usize")),code+".read_line("+args[0].cell+")");
    }
    if(stringType(type)&&owner.cell&&name==="chars"){
      arity(key,args,0);
      return value("Chars",owner.cell+".chars()");
    }
    if(stringType(type)&&owner.cell&&(name==="clear"||name==="push"||name==="push_str")){
      checkArgs(key,args,name==="clear"?[]:[str]);
      return value(unit,owner.cell+"."+name+"("+(args[0]?.code??"")+")");
    }
    const call=(ret:string|Ref,types:Ref[]=[],method=name)=>{
      checkArgs(key,args,types);
      return value(ret,code+"."+method+"("+args.map(a=>a.code).join(", ")+")");
    };
    if(name==="collect"){
      if(own==="MappedChars"){
        if(annotation)requireType(str,annotation);
        return call("string");
      }
      if(own==="Chars"){
        if(annotation&&stringType(annotation))return call("string",[],"string");
        const chars=ref("Vec",[ref("char")]);
        if(annotation)requireType(chars,annotation);
        return call(chars);
      }
      const collected=own==="Args"?ref("string"):own==="Lines"?str:undefined;
      if(collected){
        const vector=ref("Vec",[collected]);
        if(annotation)requireType(vector,annotation);
        return call(vector);
      }
    }
    if(name==="parse"&&stringType(type)&&annotation?.name==="f64"){
      arity(name,args,0);
      this.items.native.add("file");
      this.items.native.add("parseFloat");
      return value(result(annotation),"$parseF64("+code+")");
    }
    if(name==="parse"&&stringType(type)&&(!annotation||annotation.name==="usize")){
      arity(name,args,0);
      this.items.native.add("file");
      return value(result(ref("usize")),"$parseSize("+code+")");
    }
    if(annotation)throw SyntaxError("unexpected method type arguments");
    if(own==="Args"&&name==="nth")return call("Nth",[ref("usize")]);
    if(own==="Nth"&&name==="ok_or")return call(result(ref("string")),[str]);
    if(own==="Vec"&&name==="clone")return call(type,[],"slice");
    if(own==="$Slice"&&(name==="len"||name==="is_empty"))return call(name==="len"?"usize":"bool");
    if(name==="swap"&&(own==="$Slice"||own==="Vec"&&numeric(type.args[0]))){
      if(!owner.mutable)throw SyntaxError("E0596 swap requires a mutable slice");
      checkArgs(key,args,[ref("usize"),ref("usize")]);
      this.items.native.add("file");
      const list=own==="$Slice"?code:"$mut("+code+")";
      return value(unit,list+".swap("+args[0].code+", "+args[1].code+")");
    }
    if(numeric(type)&&(name==="max"||name==="min")){
      checkArgs(key,args,[type]);
      return value(type,"Math."+name+"("+code+", "+args[0].code+")");
    }
    if(own==="Vec"&&type.args[0].name==="u8"&&name==="chunks"){
      checkArgs(key,args,[ref("usize")]);
      this.items.native.add("bytes");
      return value(ref("Chunks",[byteSlice]),"$chunks($asBytes("+code+"), "+args[0].code+")");
    }
    if(bytes(type)){
      if(name==="chunks"){
        checkArgs(key,args,[ref("usize")]);
        this.items.native.add("bytes");
        return value(ref("Chunks",[type]),"$chunks("+code+", "+args[0].code+")");
      }
      if(name==="iter"||name==="into_iter"){
        arity(key,args,0);
        return value(ref("ByteIter",type.args),code);
      }
      if(name==="is_empty"||name==="len"){
        arity(key,args,0);
        const len="Number("+code+".length)";
        return name==="len"?value("usize",len):value("bool",len+" === 0");
      }
    }
    if((own==="ByteIter"||own==="Chunks")&&name==="enumerate"){
      arity(key,args,0);
      this.items.native.add("bytes");
      return value(ref("Enumerated",type.args),own==="Chunks"?code+".enumerate()":"$entries("+code+")");
    }
    if(own==="$Metadata"&&(name==="is_file"||name==="is_dir"))return call("bool");
    if(own==="PathBuf"||own==="$Path"){
      if(["is_relative","is_file","is_dir","exists","metadata","display","canonicalize"].includes(name)){
        arity(key,args,0);
        const path=own==="PathBuf"?"$Path.new("+code+")":code;
        const resultType=name==="canonicalize"?result(ref("PathBuf")):name==="metadata"?result(ref("$Metadata")):name==="display"?str:"bool";
        return value(resultType,path+"."+name+"()");
      }
    }
    if(own==="Chars"){
      if(name==="count")return call("usize");
      if(name==="take")return call(type,[ref("usize")]);
    }
    if(own==="VecDeque"){
      if(name==="len"||name==="is_empty")return call(name==="len"?"usize":"bool");
      if(!owner.mutable)throw SyntaxError("E0596 mutation through immutable binding");
      if(name==="push_back")return call(unit,[type.args[0]]);
      if(name==="pop_front")return call(ref("Option",type.args));
    }
    if(own==="Option"){
      if(name==="unwrap")return call(type.args[0]);
      if(name==="is_some"||name==="is_none")return call("bool");
    }
    if(own==="$Buffered"&&(name==="lines"||name==="bytes"))
      return call(ref("Iter",[result(ref(name==="bytes"?"u8":"string"))]));
    if(own==="Result"){
      if(name==="unwrap")return call(type.args[0]);
      if(name==="expect")return call(type.args[0],[str]);
      if(name==="is_ok"||name==="is_err")return call("bool");
    }
    if((own==="Lines"||own==="Iter"||own==="SliceIter")&&name==="enumerate")return call(ref("Enumerated",type.args));
    if(own==="Args"||own==="Vec"||own==="[]"){
      const elem=own==="Args"?ref("string"):type.args[0];
      const list=own==="Args"?code+".collect()":code;
      if(name==="iter"||name==="into_iter"||name==="enumerate"){
        arity(key,args,0);
        const iter="$iter("+list+")";
        return name==="enumerate"?value(ref("Enumerated",[elem]),iter+".enumerate()"):value(ref("SliceIter",[elem]),iter);
      }
      if(name==="skip"){
        checkArgs(key,args,[ref("usize")]);
        return value(ref("[]",[elem]),list+".slice("+args[0].code+")");
      }
      if(name==="join"&&stringType(elem))return call("string",[str]);
    }
    if((own==="Lines"||own==="Words")&&name==="count")return call("usize");
    if(own==="Vec"&&name==="push"){
      if(!owner.mutable)throw SyntaxError("E0596 push through immutable binding");
      return call(unit,[type.args[0]]);
    }
    if((stringType(type)||own==="Vec"||own==="[]")&&(name==="is_empty"||name==="len")){
      arity(key,args,0);
      if(name==="is_empty")return value("bool",(stringType(type)?"str":"Vec")+".is_empty("+code+")");
      return value("usize",stringType(type)?"str.len("+code+")":code+".length");
    }
    if(stringType(type)){
      if(name==="chars"){arity(key,args,0);return value("Chars","str.chars("+code+")");}
      if(name==="contains"||name==="starts_with"||name==="ends_with")
        return call("bool",[str],name==="contains"?"includes":name==="starts_with"?"startsWith":"endsWith");
      if(name==="to_lowercase"||name==="to_uppercase")return call("string",[],name==="to_lowercase"?"toLowerCase":"toUpperCase");
      arity(key,args,0);
      if(name==="to_string")return value("string",code+".toString()");
      if(name==="clone"||name==="as_str"||name==="to_owned")return value(name==="as_str"?str:type,code);
      if(name==="lines")return value("Lines","$lines("+code+")");
      if(name==="trim"||name==="trim_start"||name==="split_whitespace"){
        this.items.native.add("whitespace");
        return value(name==="split_whitespace"?"Words":str,"$"+name+"("+code+")");
      }
    }
    throw SyntaxError("unsupported text method "+key);
  }
  private primary(locals:Locals,row:Row,hint?:Ref):{input:TextValue;at:number}{
    const first=row[0],g=this.items.g,token=stringToken(first);
    if(token!==undefined)return {input:value(str,JSON.stringify(token)),at:1};
    const literal=byteString(first);
    if(literal!==undefined){
      this.items.native.add("bytes");
      const text=first.startsWith('b"')&&!/\\0\d|[\r\n]/.test(first)?first.slice(1):
        JSON.stringify(literal).replace(/[\x7f-\xff]/g,c=>"\\x"+c.charCodeAt(0).toString(16));
      return {input:value(byteSlice,"$b("+text+")"),at:1};
    }
    if(first.startsWith("'")&&first.endsWith("'")){
      const c=decodeRustString(first.slice(1,-1));
      if([...c].length!==1)throw SyntaxError("expected a single character");
      return {input:value("char",first.includes("\\")?JSON.stringify(c):first),at:1};
    }
    if(first==="true"||first==="false")return {input:value("bool",first),at:1};
    const integer=/^(\d[\d_]*)(i32|u32|usize|u8)?$/.exec(first);
    if(integer)return {input:value(integer[2]??"number",integer[1].replaceAll("_","")),at:1};
    const decimal=decimalFloat(first);
    if(decimal!==undefined)return {input:value("f64",decimal),at:1};
    if(first.startsWith("(")){
      const body=g.body(first);
      if(!body.length)return {input:value(unit,"undefined"),at:1};
      const range=body.indexOf("..");
      if(range>0&&row[1]==="."&&row[3]?.startsWith("(")){
        const inclusive=body[range+1]==="=";
        const lo=this.expr(locals,body.slice(0,range)),hi=this.expr(locals,body.slice(range+(inclusive?2:1)));
        if(!numeric(lo.type))throw SyntaxError("expected numeric range");
        requireType(hi.type,lo.type);
        if(row[2]==="contains"){
          const needle=this.expr(locals,g.body(row[3]));
          requireType(needle.type,lo.type);
          this.items.native.add("bytes");
          const kind=inclusive?"$rangeInclusive":"$rangeExclusive";
          return {input:value("bool",kind+".contains("+lo.code+", "+hi.code+", "+needle.code+")"),at:4};
        }
        if(row[2]==="collect"&&!inclusive&&!g.body(row[3]).length){
          return {input:value(ref("Vec",[lo.type]),"Array.from($range("+lo.code+", "+hi.code+"))"),at:4};
        }
        if(row[2]==="map"&&!inclusive)
          return {input:value(ref("Range",[lo.type]),"$range("+lo.code+", "+hi.code+")"),at:1};
      }
      if(body.includes(",")){
        const values=parts(body,true).map(p=>this.expr(locals,p));
        const tuple=value(ref("()",values.map(v=>v.type)),"["+values.map(v=>v.code).join(", ")+"]");
        tuple.tuple=values;
        return {input:tuple,at:1};
      }
      const inner=this.expr(locals,body);
      return {input:value(inner.type,"("+inner.code+")"),at:1};
    }
    if(first.startsWith("[")||first==="vec"&&row[1]==="!"&&row[2]?.startsWith("[")){
      const array=first.startsWith("[");
      const args=parts(g.body(array?first:row[2]),true).map(arg=>this.expr(locals,arg));
      const elem=hint?.name==="Vec"?hint.args[0]:args.find(arg=>arg.type.name!=="number")?.type??args[0]?.type??str;
      for(const arg of args)requireType(arg.type,elem);
      return {input:value(ref("Vec",[elem]),"["+args.map(a=>a.code).join(", ")+"]",true),at:array?1:3};
    }
    let {path,at}=pathAt(row);
    const name=path[0];
    if(name==="Vec"&&row[at]==="::"&&row[at+1]==="<"){
      const end=close(row,at+1);
      if(row[end+1]!=="::"||row[end+2]!=="new")throw SyntaxError("expected Vec constructor");
      hint=ref("Vec",[this.items.readType(row.slice(at+2,end))]);
      path.push("new");
      at=end+3;
    }
    if(row[at]?.startsWith("(")){
      if(path.length===1&&locals.has(name))throw SyntaxError("E0618 not callable "+name);
      return {input:this.call(locals,path,row[at],hint),at:at+1};
    }
    const ty=name==="Self"?this.fn.owner:name,fields=this.items.fields.get(ty);
    if(fields&&path.length===1&&row[at]?.startsWith("{")){
      const data=recordInitializer(g.body(row[at]),fields.keys());
      const entries=data.fields.map(({key,value:p})=>{
        const field=this.expr(locals,p,fields.get(key));
        requireType(field.type,fields.get(key)!);
        return key===field.code?key:key+": "+field.code;
      });
      let initial="{ "+entries.join(", ")+" }";
      if(data.base){
        const base=this.expr(locals,data.base);
        requireType(base.type,ref(ty));
        if(data.base.length===4&&data.base[2]==="default"&&data.fields.every(f=>f.value.length===1))
          return {input:value(ty,"Object.assign("+base.code+", "+initial+")"),at:at+1};
        initial=updateLiteral(ty,entries,base.code,data.base.length===1||data.fields.every(f=>f.value.length===1),
          data.fields.map(f=>f.value));
      }
      return {input:value(ty,"Object.assign(new "+ty+"(), "+initial+")"),at:at+1};
    }
    const local=locals.get(name);
    if(path.length!==1||!local)throw SyntaxError("unresolved name "+path.join("::"));
    return {input:local,at};
  }
  expr(locals:Locals,row:Row,hint?:Ref,out?:Row,borrow=false):TextValue{
    if(!row.length)throw SyntaxError("expected an expression");
    const head=row[0],g=this.items.g;
    if(head==="write"&&row[1]==="!"&&row.length===3){
      const fmt=hexWrite(g,row[2]),dest=locals.get(fmt.dest),arg=this.expr(locals,fmt.arg);
      if(!dest?.cell||!numeric(arg.type))throw SyntaxError("expected mutable String and hexadecimal number");
      this.items.native.add("bytes");
      const format=(fmt.width?"0"+fmt.width:"")+(fmt.upper?"X":"x");
      const args=[dest.cell,arg.code,JSON.stringify(format)];
      if(fmt.prefix||fmt.suffix)args.push(JSON.stringify(fmt.prefix));
      if(fmt.suffix)args.push(JSON.stringify(fmt.suffix));
      return value(unit,this.items.writeBinding+"("+args.join(", ")+")");
    }
    if(row[1]==="!"&&row.length===3&&["print","eprint","println","eprintln","format"].includes(head))return this.print(locals,head,row[2]);
    if(head==="if"){
      const at=row.findIndex(t=>t.startsWith("{"));
      if(at<2||row[at+1]!=="else"||at+3!==row.length)throw SyntaxError("expected if expression with else");
      const test=this.expr(locals,row.slice(1,at));
      requireType(test.type,ref("bool"));
      const yes=this.expr(locals,g.body(row[at])),no=this.expr(locals,g.body(row[at+2]));
      requireType(no.type,yes.type);
      return value(yes.type,test.code+" ? "+yes.code+" : "+no.code);
    }
    const op=binaryAt(row),rank=binaryRank(row[op]);
    if(op){
      const expected=rank<2?ref("bool"):undefined;
      const left=this.expr(locals,row.slice(0,op),expected),right=this.expr(locals,row.slice(op+1),expected);
      requireType(right.type,left.type);
      if(rank<2)requireType(left.type,ref("bool"));
      if(rank>2&&!numeric(left.type)&&left.type.name!=="f64")throw SyntaxError("expected numeric operands");
      const sign=row[op];
      if(sign==="/"&&left.type.name!=="f64"){
        if(right.code==="0")throw SyntaxError("整數除數不可為零");
        return value(left.type,integerDivision(left.code,right.code,/^[1-9]\d*$/.test(right.code)));
      }
      const token=sign==="=="?"===":sign==="!="?"!==":sign;
      return value(rank<3?"bool":left.type,left.code+" "+token+" "+right.code);
    }
    if(head==="&"){
      const mut=row[1]==="mut";
      const arg=this.expr(locals,row.slice(mut?2:1),hint,out,mut);
      if(arg.type.name==="$Slice"||arg.type.name==="Vec"&&numeric(arg.type.args[0])){
        if(mut&&!arg.mutable)throw SyntaxError("E0596 expected mutable vector");
        if(mut&&arg.type.name==="Vec"){
          this.items.native.add("file");
          return value(ref("$Slice",arg.type.args),"$mut("+arg.code+")",true);
        }
        return value(arg.type,arg.code,mut);
      }
      return arg;
    }
    if(row.at(-2)==="as"&&row.at(-1)==="u8"){
      const ch=this.expr(locals,row.slice(0,-2));
      if(ch.type.name!=="char")throw SyntaxError("expected char as u8");
      return value("u8","u8("+ch.code+")");
    }
    if(row.at(-2)==="as"&&row.at(-1)==="char"){
      const n=this.expr(locals,row.length===3&&head.startsWith("(")?g.body(head):row.slice(0,-2));
      requireType(n.type,ref("u8"));
      return value("char","char("+n.code+")");
    }
    if(head==="*"){
      const item=this.expr(locals,row.slice(1));
      if(!numeric(item.type))throw SyntaxError("unsupported dereference");
      return item;
    }
    if(head==="-"){
      const rhs=this.expr(locals,row.slice(1));
      if(rhs.type.name==="f64")return value("f64","-"+rhs.code);
      requireType(rhs.type,ref("i32"));
      return value(ref("i32"),"-"+rhs.code);
    }
    if(head==="!"){
      const rhs=this.expr(locals,row.slice(1),ref("bool"));
      requireType(rhs.type,ref("bool"));
      return value("bool","!"+rhs.code);
    }
    let {input,at}=this.primary(locals,row,hint);
    while(at<row.length){
      if(row[at]==="?"){
        input=this.propagate(input,out);
        at++;
        continue;
      }
      if(row[at].startsWith("[")){
        const text=stringType(input.type);
        const view=input.type.name==="$Slice";
        if(!text&&!view&&!["Vec","[]"].includes(input.type.name))throw SyntaxError("bad index");
        const sub=g.body(row[at++]),range=sub.indexOf("..");
        const index=(part:Row)=>{
          const v=this.expr(locals,part);
          requireType(v.type,ref("usize"));
          return v.code;
        };
        if(text&&range<0)throw SyntaxError("Rust str requires a range");
        if(text&&range===0&&sub.length===1){
          input=value(str,input.code);
          continue;
        }
        this.items.native.add(text?"slice":"file");
        if(range>=0){
          const start=range?index(sub.slice(0,range)):"0";
          const end=range+1<sub.length?", "+index(sub.slice(range+1)):"";
          if(view||borrow&&!text&&numeric(input.type.args[0])){
            const call=view?input.code+".view(":"$mut("+input.code+", ";
            input=value(ref("$Slice",input.type.args),call+start+end+")",input.mutable);
          }else if(bytes(input.type)){
            this.items.native.add("bytes");
            input=value(input.type,"$byteSlice("+input.code+", "+start+end+")");
          }else input=text?value(str,"new $str("+input.code+").slice("+start+end+")"):
            value(ref("[]",input.type.args),"$slice("+input.code+", "+start+end+")");
        }else if(view)input=value(input.type.args[0],input.code+".get("+index(sub)+")");
        else{
          const element=input.type.args[0],read="$at("+input.code+", "+index(sub)+")";
          input=value(element,element.name==="str"?"String("+read+")":read);
        }
        continue;
      }
      if(row[at++]!==".")throw SyntaxError("unexpected token "+row[at-1]);
      const part=row[at++];
      if(input.type.name==="()"&&/^(0|[1-9]\d*)$/.test(part)){
        const field=input.type.args[Number(part)];
        if(!field)throw SyntaxError("unknown tuple field "+part);
        input=value(field,input.code+"["+part+"]",input.mutable);
        continue;
      }
      if(input.type.name==="$Tuple"&&/^(0|[1-9]\d*)$/.test(part)){
        const field=input.type.args[Number(part)];
        if(!field)throw SyntaxError("unknown tuple field "+part);
        input=value(field,input.code+"._"+part,input.mutable);
        continue;
      }
      const key=identifierName(part);
      let annotation:Ref|undefined;
      if(row[at]==="::"&&row[at+1]==="<"){
        const end=close(row,at+1);
        annotation=this.items.readType(row.slice(at+2,end));
        at=end+1;
      }else if(key==="parse"&&hint?.name==="f64")annotation=hint;
      if(input.type.name==="Chars"&&key==="collect"&&annotation?.name==="Vec"&&annotation.args[0].name==="char"&&
        row[at]?.startsWith("(")&&!g.body(row[at]).length&&row[at+1]?.startsWith("[")&&!g.body(row[at+1]).includes("..")){
        // A single indexed character needs no materialized Vec<char>.
        const index=this.expr(locals,g.body(row[at+1]));
        requireType(index.type,ref("usize"));
        input=value("char",input.code+".at("+index.code+")");
        at+=2;
      }else if(row[at]?.startsWith("("))input=this.method(locals,input,key,row[at++],annotation);
      else{
        const field=this.items.fields.get(input.type.name)?.get(key);
        if(!field||annotation)throw SyntaxError("unknown field "+key);
        input=value(field,input.code+"."+key,input.mutable);
      }
    }
    // Only mutable local storage uses named slots. Passing or returning
    // the whole value uses the same tuple shape as a tuple literal.
    if(input.type.name==="$Tuple"){
      const fields=input.type.args.map((_,i)=>input.code+"._"+i);
      return value(ref("()",input.type.args),"["+fields.join(", ")+"]");
    }
    return input;
  }
}
