// Target-side text operations. Leave control flow, scalar expressions,
// macros and ordinary calls to rustc. Only the LLVM path projects String
// and line iterators to the current %slice ABI.
import {Groups,split} from "./source-groups";
import {textOperations,standardCall} from "./file-imports";
import {byteString,decimalFloat,hexWrite,charRanges,CharRange} from "./file-format";
import {FileItems,FileFunction,need,abi,str,size,vector,deque,vectorOf,elementOf,pathRef,metadata} from "./file-items";
import {mapClosure} from "./iterator-map";
import {binaryAt,binaryRank,close,firstPush,matchArms,MatchArm} from "./item-syntax";
import {identifierToken} from "./rust-tokens";
import {ProgramRuntime,FileCall} from "./program-args";
import {orderedNumber,orderedOperations,arrayElement} from "./ordered-slices";

type Row=string[];
type Locals=Map<string,string>;
class Operand{
  constructor(readonly ty:string,readonly code:string,readonly step="",readonly place=""){}
}
function compatible(actual:string,expected:string){
  return actual===expected||actual==="integer"&&(expected===size||expected==="i32"||expected==="u32"||expected==="u8")||
    actual==="argv"&&expected===vector||actual===vector&&expected==="argv";
}
function expectType(expr:Operand,ty:string){
  need(compatible(expr.ty,ty),"E0308 expected "+ty+", got "+expr.ty);
  return expr.code;
}
function pathText(expr:Operand){
  return expr.ty===pathRef||expr.ty==="PathBuf"?expr.code:expectType(expr,str);
}
class FileProgram {
  private fn!:FileFunction;
  readonly g:Groups;
  readonly runtime:ProgramRuntime;
  readonly prefix:string;
  private serial=0;
  private adapters="";
  constructor(readonly items:FileItems){
    if(!(items instanceof FileItems))throw TypeError("expected file items");
    this.g=items.g;
    this.runtime=items.runtime;
    this.prefix=items.runtime.filePrefix;
  }
  fresh(){return this.prefix+this.items.tag+(this.serial++);}
  private localFunction(name:string){
    let fn:FileFunction|undefined=this.fn;
    while(fn instanceof FileFunction){
      const child=fn.nested.get(name);
      if(child instanceof FileFunction)return child;
      fn=fn.parent;
    }
  }
  native(name:string,inputs:Row,output:string){
    this.runtime.fileCalls.set(this.prefix+name,new FileCall(inputs,output));
  }
  init(){
    this.native("args",[],size);
    this.native("arg_required",[size,size,str],size);
    this.native("vec_from",[size,size],size);
    this.native("vec_skip",[size,size],size);
    this.native("vec_slice",[size,size,size],size);
    this.native("vec_join",[size,str],str);
    this.native("read_to_string",[str],size);
    this.native("read",[str],size);
    this.native("width",[size],size);
    this.native("chunk",[str,size,size],str);
    this.native("byte_get",[str,size],size);
    this.native("vec_bytes",[size],str);
    this.native("byte_slice",[str,size,size],str);
    this.native("byte_from",[str,size],str);
    this.native("min_size",[size,size],size);
    this.native("max_size",[size,size],size);
    this.native("in_range",[size,size,size,"bool"],"bool");
    this.native("write_hex",[size,size,size,"bool"],"()");
    this.native("expect_text",[size,str],str);
    this.native("expect_value",[size,str],size);
    this.native("report",[size],"()");
    this.native("file_open",[str],size);
    this.native("is_relative",[str],"bool");
    this.native("is_kind",[size,size],"bool");
    this.native("canonicalize",[str],size);
    this.native("metadata",[str],size);
    this.native("read_line",[size,size],size);
    this.native("buffer",[str],size);
    this.native("buffer_text",[size],str);
    this.native("buffer_clear",[size],"()");
    this.native("buffer_add",[size,str],"()");
    this.native("char_count",[str],size);
    this.native("char_take",[str,size],str);
    this.native("char_at",[str,size],str);
    this.native("char_next",[str,size],str);
    this.native("char_code",[str],size);
    this.native("char_vec",[str],size);
    this.native("slice",[str,size,size],str);
    this.native("format_number",[str,size,str],str);
    this.native("next_byte",[size],size);
    this.native("next_line",[size],size);
    this.native("close_reader",[size],"()");
    this.native("byte_char",[size],str);
    this.native("vec_new",[],size);
    this.native("vec_clone",[size],size);
    this.native("vec_swap",[size,size,size],"()");
    for(const type of [size,"i32","u32","bool",str]){
      const key=type===str?"text":type;
      this.native("append_"+key,[size,type],size);
      if(type!==str)this.native("get_"+key,[size,size],type);
    }
    this.native("queue_new",[size],size);
    this.native("queue_push",[size,str],"()");
    this.native("queue_get",[size,size],str);
    this.native("queue_pop",[size,"bool"],size);
    this.native("option_text",[size],str);
    this.native("vec_debug",[size,"i32"],str);
    this.native("quoted",[str],str);
    this.native("parse_size",[str],size);
    this.native("parse_f64",[str],size);
    this.native("ok_f64",["f64"],size);
    this.native("f64_value",[size],"f64");
    this.native("expect_f64",[size,str],"f64");
    this.native("vec_len",[size],size);
    this.native("vec_get",[size,size],str);
    this.native("env_is_ok",[str],"bool");
    this.native("exit",["i32"],"()");
    this.native("ok",[size],size);
    this.native("ok_text",[str],size);
    this.native("err",[str],size);
    this.native("is_ok",[size],"bool");
    this.native("error",[size],str);
    this.native("value",[size],size);
    this.native("text_value",[size],str);
    this.native("lowercase",[str],str);
    this.native("len",[str],size);
    this.native("line_end",[str,size],size);
    this.native("line",[str,size,size],str);
    this.native("contains",[str,str],"bool");
    this.native("equal",[str,str],"bool");
    this.native("starts_with",[str,str],"bool");
    this.native("trim",[str],str);
    this.native("trim_start",[str],str);
    this.native("words",[str],size);
  }
  private call(name:string,args:Row){
    const symbol=this.prefix+name,signature=this.runtime.fileCalls.get(symbol);
    if(!signature||args.length!==signature.inputs.length)throw SyntaxError("bad runtime call "+name);
    this.runtime.fileFeatures.add(name);
    return new Operand(signature.output,symbol+"("+args.join(", ")+")");
  }
  private method(base:Operand,name:string,args:Operand[],discard:boolean,hint:string):Operand{
    const text=base.code,type=base.ty;
    const path=type+"::"+name;
    const user=this.items.functions.get(path);
    if(user instanceof FileFunction&&user.params.has("self")){
      args.unshift(base);
      return this.invoke(path,args,"");
    }
    if(!args.length&&(type==="PathBuf"||type===pathRef||type===metadata)){
      if(name==="is_file"||name==="is_dir"){
        const kind=name==="is_file"?"32768usize":"16384usize";
        if(type===metadata)return new Operand("bool","("+text+" == "+kind+")");
        return this.call("is_kind",[this.call("metadata",[text]).code,kind]);
      }
      if(type!==metadata){
        if(name==="display")return new Operand(str,text);
        if(name==="is_relative")return this.call(name,[text]);
        if(name==="exists")return this.call("is_ok",[this.call("metadata",[text]).code]);
        if(name==="metadata")return new Operand("Result:"+metadata,this.call(name,[text]).code);
        if(name==="canonicalize")return new Operand("Result:PathBuf",this.call(name,[text]).code);
      }
    }
    if((type===size||type==="u8")&&(name==="max"||name==="min")&&args.length===1)
      return new Operand(type,this.call(name+"_size",[text,expectType(args[0],type)]).code);
    if(type==="Vec<u8>"&&name==="chunks"&&args.length===1)
      return new Operand("Chunks",this.call("vec_bytes",[text]).code,expectType(args[0],size));
    if(type==="Bytes"){
      if(name==="chunks"&&args.length===1)return new Operand("Chunks",text,expectType(args[0],size));
      if(!args.length){
        if(name==="len")return this.call("len",[text]);
        if(name==="is_empty")return new Operand("bool","("+this.call("len",[text]).code+" == 0usize)");
        if(name==="iter"||name==="into_iter")return base;
      }
    }
    if((type==="Bytes"||type==="Chunks"||type.startsWith("Map:"))&&name==="enumerate"&&!args.length)
      return new Operand("Enumerated:"+type,text,base.step);
    if(type==="BufReader"&&name==="read_line"&&args.length===1)
      return new Operand("Result:"+size,this.call("read_line",[text,expectType(args[0],"Buffer")]).code);
    if(type==="Buffer"){
      if(name==="clear"&&!args.length)return this.call("buffer_clear",[text]);
      if((name==="push_str"||name==="push")&&args.length===1)return this.call("buffer_add",[text,expectType(args[0],str)]);
      throw SyntaxError("unsupported buffer operation "+name);
    }
    if(type==="Chars"){
      if(name==="count"&&!args.length)return this.call("char_count",[text]);
      if(name==="take"&&args.length===1)return new Operand(type,this.call("char_take",[text,expectType(args[0],size)]).code);
    }
    if(type==="BufReader"&&!args.length&&(name==="bytes"||name==="lines"))
      return new Operand(name==="lines"?"ReaderLines":"ReaderBytes",text);
    if(type==="Args"&&name==="nth"&&args.length===1)
      return new Operand("Nth",text,expectType(args[0],size));
    if(type==="Nth"&&name==="ok_or"&&args.length===1)
      return new Operand("Result:"+str,this.call("arg_required",[text,base.step,expectType(args[0],str)]).code);
    const element=elementOf(type);
    if(element){
      if(type!=="Args"&&name==="clone"&&!args.length)
        return new Operand(type,this.call("vec_clone",[text]).code,"","mut");
      if(name==="swap"&&args.length===2&&orderedNumber(element)){
        need(base.place==="mut"||base.place==="&mut","E0596 swap requires a mutable slice");
        return this.call("vec_swap",[text,expectType(args[0],size),expectType(args[1],size)]);
      }
      if((name==="collect"||name==="iter"||name==="into_iter")&&!args.length)
        return new Operand(type==="Args"?"argv":type,text);
      if(name==="enumerate"&&!args.length)return new Operand("Enumerated:"+type,text);
      if(name==="skip"&&args.length===1)return new Operand(type,this.call("vec_skip",[text,expectType(args[0],size)]).code);
      if(name==="join"&&args.length===1&&element===str)return this.call("vec_join",[text,expectType(args[0],str)]);
      if(name==="is_empty"&&!args.length)return new Operand("bool","("+this.call("vec_len",[text]).code+" == 0usize)");
      if(name==="len"&&!args.length)return this.call("vec_len",[text]);
      if(name==="push"&&args.length===1&&type!=="Args")
        return new Operand("()",this.append(text,element,args[0]));
    }
    if(type===deque){
      if(name==="len"&&!args.length)return this.call("vec_len",[text]);
      if(name==="is_empty"&&!args.length)return new Operand("bool","("+this.call("vec_len",[text]).code+" == 0usize)");
      if(name==="push_back"&&args.length===1)return this.call("queue_push",[text,expectType(args[0],str)]);
      if(name==="pop_front"&&!args.length)return new Operand("Option:"+str,this.call("queue_pop",[text,discard?"false":"true"]).code);
    }
    if(type==="Option:"+str&&!args.length){
      if(name==="unwrap")return this.call("option_text",[text]);
      if(name==="is_none"||name==="is_some")return new Operand("bool","("+text+(name==="is_none"?" == ":" != ")+"0usize)");
    }
    if(type.startsWith("Result:")&&(name==="unwrap"||name==="expect")){
      need(args.length===(name==="unwrap"?0:1),"bad file result arguments");
      const message=name==="unwrap"?'"called Result::unwrap() on an Err value"':expectType(args[0],str);
      const payload=type.slice(7);
      if(payload==="f64")return this.call("expect_f64",[text,message]);
      need(abi(payload)===str||abi(payload)===size,"unsupported Result payload "+payload);
      return new Operand(payload,this.call(abi(payload)===str?"expect_text":"expect_value",[text,message]).code);
    }
    if(type===str&&args.length===1&&(name==="contains"||name==="starts_with"))
      return this.call(name,[text,expectType(args[0],str)]);
    need(!args.length,"unexpected arguments to "+name);
    if(type==="Env"&&name==="is_ok")return this.call("env_is_ok",[text]);
    if(type.startsWith("Result:")&&(name==="is_ok"||name==="is_err")){
      const ok=this.call("is_ok",[text]);
      return name==="is_ok"?ok:new Operand("bool","!"+ok.code);
    }
    if(type==="Lines"&&name==="enumerate")return new Operand("Enumerated",text);
    if(type==="Words"&&name==="count")return this.call("words",[text]);
    if(type===str){
      if(name==="parse"&&hint==="f64")return new Operand("Result:f64",this.call("parse_f64",[text]).code);
      if(name==="parse")return new Operand("Result:"+size,this.call("parse_size",[text]).code);
      if(name==="chars")return new Operand("Chars",text);
      if(name==="as_str"||name==="clone"||name==="to_string"||name==="to_owned")return base;
      if(name==="to_lowercase"){
        this.runtime.fileLowercase=true;
        return this.call("lowercase",[text]);
      }
      if(name==="lines")return new Operand("Lines",text);
      if(name==="split_whitespace")return new Operand("Words",text);
      if(name==="len"||name==="trim"||name==="trim_start")return this.call(name,[text]);
      if(name==="is_empty")return new Operand("bool","("+this.call("len",[text]).code+" == 0usize)");
    }
    throw SyntaxError("unsupported file operation "+type+"."+name);
  }
  private args(group:string,locals:Locals){
    const args:Operand[]=[];
    for(const part of split(this.g.body(group)))args.push(this.expr(part,locals));
    return args;
  }
  private append(handle:string,element:string,value:Operand){
    return this.call("append_"+(element===str?"text":abi(element)),[handle,expectType(value,element)]).code;
  }
  private get(handle:string,element:string,index:string){
    return new Operand(element,this.call(element===str?"vec_get":"get_"+abi(element),[handle,index]).code);
  }
  private vector(group:string,locals:Locals,hint:string){
    const args=this.args(group,locals);
    let element=elementOf(hint)||args[0]?.ty||str;
    if(element==="integer")for(const item of args)if(item.ty!=="integer"){element=item.ty;break;}
    const ty=vectorOf(element);
    let code=this.call("vec_new",[]).code;
    for(const item of args)code=this.append(code,elementOf(ty),item);
    return new Operand(ty,code,"","mut");
  }
  private mapChars(input:Operand,path:Row){
    const name=path.join(""),key=(this.items.imports.get(path[0])??path[0])+path.slice(1).join("");
    const fn=this.localFunction(name)??this.items.functions.get(key);
    if(!(fn instanceof FileFunction))throw SyntaxError("expected fn(char) -> char");
    need(fn.params.size===1&&fn.argumentsList[0]?.at(-1)==="char"&&fn.output[0]==="char",
      "expected fn(char) -> char");
    const symbol=this.fresh(),ty=this.annotation(str);
    const next=this.call("char_next",["input","pos"]).code;
    const add=this.call("buffer_add",["output",fn.symbol+"(ch)"]).code;
    this.adapters+="fn "+symbol+"(input: "+ty+") -> "+ty+" { "+
      "let output = "+this.call("buffer",['""']).code+"; let mut pos = 0usize; "+
      "let n = "+this.call("len",["input"]).code+"; while pos < n { let ch = "+next+"; "+
      add+"; pos += "+this.call("len",["ch"]).code+"; } "+this.call("buffer_text",["output"]).code+" }\n";
    return new Operand("MappedChars",symbol+"("+input.code+")");
  }
  private invoke(path:string,args:Operand[],hint:string){
    path=standardCall(path);
    if(path==="String::new"&&!args.length)return new Operand(str,'""');
    if(path==="String::from"&&args.length===1)return new Operand(str,expectType(args[0],str));
    if(path==="std::path::PathBuf::from"&&args.length===1)return new Operand("PathBuf",pathText(args[0]));
    if(path==="std::path::Path::new"&&args.length===1)return new Operand(pathRef,pathText(args[0]));
    if(path==="std::fs::metadata"&&args.length===1)
      return new Operand("Result:"+metadata,this.call("metadata",[pathText(args[0])]).code);
    if(path==="std::env::args"&&!args.length)return new Operand("Args",this.call("args",[]).code);
    if(path==="std::env::var"&&args.length===1)return new Operand("Env",expectType(args[0],str));
    if(path==="std::process::exit"&&args.length===1)
      return new Operand("!",this.call("exit",[expectType(args[0],"i32")]).code);
    if(path==="std::fs::read_to_string"&&args.length===1)
      return new Operand("Result:"+str,this.call("read_to_string",[pathText(args[0])]).code);
    if(path==="std::fs::read"&&args.length===1)
      return new Operand("Result:Bytes",this.call("read",[pathText(args[0])]).code);
    if(path==="std::fs::File::open"&&args.length===1)
      return new Operand("Result:File",this.call("file_open",[pathText(args[0])]).code);
    if(path==="std::io::BufReader::new"&&args.length===1)
      return new Operand("BufReader",expectType(args[0],"File"));
    if(path==="Vec::new"&&!args.length)return new Operand(elementOf(hint)?hint:vector,this.call("vec_new",[]).code);
    if(path==="std::collections::VecDeque::new"&&!args.length)
      return new Operand(deque,this.call("queue_new",["0usize"]).code);
    if(path==="std::collections::VecDeque::with_capacity"&&args.length===1)
      return new Operand(deque,this.call("queue_new",[expectType(args[0],size)]).code);
    if((path==="Ok"||path==="Err")&&args.length===1){
      const result=this.fn.result;
      need(result.startsWith("Result:"),"expected function returning a Result");
      if(path==="Err")return new Operand(result,this.call("err",[expectType(args[0],str)]).code);
      const ty=result.slice(7),arg=expectType(args[0],ty);
      if(ty==="f64")return new Operand(result,this.call("ok_f64",[arg]).code);
      need(ty==="()"||ty===str||abi(ty)===size,"unsupported result payload");
      return new Operand(result,this.call(ty===str?"ok_text":"ok",[ty==="()"?"0usize":arg]).code);
    }
    const target=this.localFunction(path)??this.items.functions.get(path);
    if(target instanceof FileFunction){
      need(args.length===target.params.size,"E0061 incorrect argument count for "+path);
      const fn=target.bound?target.specialize(args.map(a=>a.ty)):target;
      const params:Row=[];
      for(const [name,type] of fn.params){
        const arg=args.at(params.length)!;
        if(fn.borrowed.get(name)==="&mut")need(arg.place==="&mut","E0308 expected a mutable slice for "+name);
        params.push(type==="Bytes"&&arg.ty==="Vec<u8>"?this.call("vec_bytes",[arg.code]).code:expectType(arg,type));
      }
      return new Operand(fn.result,fn.symbol+"("+params.join(", ")+")");
    }
    throw SyntaxError("unknown file call "+path);
  }
  private record(path:string,body:Row,locals:Locals){
    const name=path==="Self"?this.fn.owner:path;
    const def=this.items.defs.get(name),key=this.items.constructors.get(name);
    need(def&&key,"unresolved record "+name);
    const values:Row=[],slots=new Map<string,string>(),params:Row=[];
    let update=false;
    for(const arg of split(body)){
      const field=arg[0];
      need(!update,"expected ..base last");
      if(field===".."){
        need(body.at(-1)!==",","unexpected comma after ..base");
        update=true;
        // Evaluate the base once after the explicit fields. An adapter
        // reads only missing fields and constructs an independent record.
        const value=this.expr(arg.slice(1),locals,name);
        params.push("base: usize");
        values.push(expectType(value,name));
        continue;
      }
      need(!slots.has(field)&&(arg.length===1||arg[1]===":"),"invalid or duplicate field "+field);
      const ty=this.items.fieldType(name,field);
      const value=this.expr(arg.length===1?arg:arg.slice(2),locals,ty);
      const id="p"+values.length;
      slots.set(field,id);
      params.push(id+": "+this.annotation(ty));
      values.push(expectType(value,ty));
    }
    const order:Row=[];
    let same=!update;
    for(const field of def.fields.keys()){
      let id=slots.get(field);
      if(!id&&update){
        this.items.fieldType(name,field);
        id=this.call(this.items.fieldName(name,field),["base"]).code;
      }
      need(id,"missing field "+field);
      if(id!=="p"+order.length)same=false;
      order.push(id);
    }
    if(!same){
      // Arguments run in source order, including side effects. Only the
      // already evaluated values are reordered for storage.
      const constructor=this.fresh();
      this.adapters+="fn "+constructor+"("+params.join(", ")+") -> usize { "+this.call(key,order).code+" }\n";
      return new Operand(name,constructor+"("+values.join(", ")+")");
    }
    return new Operand(name,this.call(key,values).code);
  }
  private conditional(row:Row,locals:Locals){
    let end=1;
    while(end<row.length&&!row[end].startsWith("{"))end++;
    need(end+3===row.length&&row[end+1]==="else"&&row[end+2].startsWith("{"),"expected if-else expression");
    const condition=this.expr(row.slice(1,end),locals);
    const yes=this.expr(this.g.body(row[end]),locals),no=this.expr(this.g.body(row[end+2]),locals);
    return new Operand(yes.ty,"if "+expectType(condition,"bool")+" { "+yes.code+" } else { "+expectType(no,yes.ty)+" }");
  }
  private tuple(body:Row,locals:Locals,hint:string){
    const fields=split(body),expected=this.items.tuples.get(hint);
    const values:Row=[],types:Row=[];
    for(const field of fields){
      const slot=expected?.at(types.length);
      const value=this.expr(field,locals,slot);
      const ty=slot??(value.ty==="integer"?"i32":value.ty);
      types.push(ty);
      values.push(expectType(value,ty));
    }
    const name=this.items.tuple(types);
    return new Operand(name,this.call(this.items.constructors.get(name)!,values).code);
  }
  private expr(row:Row,locals:Locals,hint="",discard=false,before?:Row):Operand{
    need(row.length,"empty file expression");
    const first=row[0];
    let i=1,base:Operand;
    if(first==="::"&&row[1]==="std"&&row[2]==="::")return this.expr(row.slice(1),locals,hint,discard);
    if(first==="if")return this.conditional(row,locals);
    if(first==="format"&&row[1]==="!"&&row.length===3){
      const args=split(this.g.body(row[2]));
      need(args.length===2&&args[0].length===1&&args[0][0].startsWith('"'),"expected a format string and number");
      const pattern=args[0][0],slot=pattern.indexOf("{}");
      need(slot>=0&&pattern.indexOf("{}",slot+2)<0,"expected a single numeric format argument");
      const number=expectType(this.expr(args[1],locals),size);
      return this.call("format_number",[pattern.slice(0,slot)+'"',number,'"'+pattern.slice(slot+2)]);
    }
    const op=binaryAt(row);
    if(op){
      const sign=row[op],rank=binaryRank(sign);
      const left=this.expr(row.slice(0,op),locals),right=this.expr(row.slice(op+1),locals);
      const ty=left.ty==="integer"?right.ty:left.ty;
      need(compatible(left.ty,ty)&&compatible(right.ty,ty),"E0308 incompatible operands "+left.ty+" "+sign+" "+right.ty);
      if(ty===str&&(sign==="=="||sign==="!=")){
        const eq=this.call("equal",[left.code,right.code]);
        return sign==="=="?eq:new Operand("bool","!"+eq.code);
      }
      need(ty==="bool"?rank<=2:rank>=2&&["u8","integer",size,"i32","u32","f64"].includes(ty),"unsupported operands for "+sign);
      return new Operand(rank<3?"bool":ty,left.code+" "+sign+" "+right.code);
    }
    if(first==="&"){
      const mut=row[1]==="mut";
      const arg=this.expr(row.slice(mut?2:1),locals,mut?"&mut":"");
      if(!elementOf(arg.ty))return arg;
      if(mut)need(arg.place==="mut"||arg.place==="&mut","E0596 expected mutable vector");
      return new Operand(arg.ty,arg.code,"",mut?"&mut":"&");
    }
    if(row.at(-2)==="as"&&row.at(-1)==="u8"){
      const ch=this.expr(row.slice(0,-2),locals);
      return new Operand("u8","("+this.call("char_code",[expectType(ch,str)]).code+" % 256usize)");
    }
    if(row.at(-2)==="as"&&row.at(-1)==="char"){
      const byte=this.expr(row.slice(0,-2),locals);
      return this.call("byte_char",[expectType(byte,"u8")]);
    }
    if(first==="*"){
      const item=this.expr(row.slice(1),locals);
      need(item.ty==="u8"||item.ty===size,"unsupported dereference");
      return item;
    }
    if(first==="!")return new Operand("bool","!"+expectType(this.expr(row.slice(1),locals),"bool"));
    if(first==="-"){
      const rhs=this.expr(row.slice(1),locals),ty=rhs.ty==="f64"?"f64":"i32";
      return new Operand(ty,"-"+expectType(rhs,ty));
    }
    const literal=byteString(first);
    if(literal!==undefined){
      const key="bytes_"+this.runtime.byteLiterals.length;
      this.runtime.byteLiterals.push(literal);
      this.native(key,[],str);
      base=new Operand("Bytes",this.call(key,[]).code);
    }else if(first.startsWith('"')||/^r#*"/.test(first))base=new Operand(str,first);
    else if(first.startsWith("'")&&first.endsWith("'"))base=new Operand(str,'"'+(first==="'\"'"?'\\"':first.slice(1,-1))+'"');
    else if(/^\d/.test(first)){
      const ty=decimalFloat(first)!==undefined?"f64":first.endsWith(size)?size:first.endsWith("u32")?"u32":first.endsWith("i32")?"i32":first.endsWith("u8")?"u8":"integer";
      base=new Operand(ty,ty==="u8"?first.slice(0,-2)+"usize":first);
    }
    else if(first.startsWith("["))base=this.vector(first,locals,hint);
    else if(first==="vec"&&row[1]==="!"&&row[2]?.startsWith("[")){
      base=this.vector(row[2],locals,hint);
      i=3;
    }
    else if(first==="true"||first==="false")base=new Operand("bool",first);
    else if(first.startsWith("(")){
      if(!this.g.body(first).length&&row.length===1)return new Operand("()","()");
      const body=this.g.body(first);
      const range=body.indexOf("..");
      if(range>0&&row[1]==="."&&row[2]==="contains"&&row[3]?.startsWith("(")){
        const inclusive=body[range+1]==="=";
        const lo=this.expr(body.slice(0,range),locals),hi=this.expr(body.slice(range+(inclusive?2:1)),locals);
        const needle=this.expr(this.g.body(row[3]),locals);
        need(needle.ty==="u8"||needle.ty===size,"expected an unsigned range");
        base=this.call("in_range",[expectType(lo,needle.ty),expectType(hi,needle.ty),needle.code,String(inclusive)]);
        i=4;
      }else if(body.includes(","))base=this.tuple(body,locals,hint);
      else{
        const inner=this.expr(body,locals,hint);
        base=new Operand(inner.ty,"("+inner.code+")");
      }
    }else{
      let path=this.localFunction(first)?first:this.items.imports.get(first)??first;
      if(path==="Vec"&&row[i]==="::"&&row[i+1]==="<"){
        const end=close(row,i+1);
        hint=vectorOf(this.items.type(row.slice(i+2,end)));
        i=end+1;
      }
      while(row[i]==="::"&&row[i+1]!=="<"){path+="::"+row[i+1];i+=2;}
      if(row[i]?.startsWith("{"))base=this.record(i===1&&this.items.defs.has(first)?first:path,this.g.body(row[i++]),locals);
      else if(row[i]?.startsWith("("))base=this.invoke(path,this.args(row[i++],locals),hint);
      else{
        const ty=locals.get(first);
        need(ty&&i===1,"unresolved file binding "+first);
        const place=locals.get("borrow "+first)??(locals.has("mut "+first)?"mut":"");
        base=new Operand(ty,locals.get("binding "+first)??(first==="self"?this.prefix+"self":first),"",place);
      }
    }
    while(i<row.length){
      const token=row[i++];
      if(token==="?"){
        // A method following ? must see the projected payload, and only
        // after a failing result has returned through the current function.
        need(base.ty.startsWith("Result:"),"E0277 expected Result");
        need(before&&this.fn.result.startsWith("Result:"),"E0277 cannot propagate a Result here");
        const id=this.fresh(),ty=base.ty.slice(7);
        before.push("let "+id+" = "+base.code+"; if !"+this.call("is_ok",[id]).code+" { return "+id+"; } ");
        base=new Operand(ty,this.project(id,ty));
      }else if(token.startsWith("[")){
        const element=elementOf(base.ty);
        const sub=this.g.body(token),range=sub.indexOf("..");
        if(base.ty==="Bytes"){
          if(range<0)base=new Operand("u8",this.call("byte_get",[base.code,expectType(this.expr(sub,locals),size)]).code);
          else{
            const lo=range?expectType(this.expr(sub.slice(0,range),locals),size):"0usize";
            const args=[base.code,lo];
            if(range+1<sub.length)args.push(expectType(this.expr(sub.slice(range+1),locals),size));
            base=new Operand("Bytes",this.call(args.length===2?"byte_from":"byte_slice",args).code);
          }
          continue;
        }
        if(base.ty==="CharList"&&range<0){
          base=this.call("char_at",[base.code,expectType(this.expr(sub,locals),size)]);
          continue;
        }
        if(base.ty===str&&range>=0){
          const start=range?expectType(this.expr(sub.slice(0,range),locals),size):"0usize";
          const end=range+1<sub.length?expectType(this.expr(sub.slice(range+1),locals),size):this.call("len",[base.code]).code;
          base=this.call("slice",[base.code,start,end]);
          continue;
        }
        need(element,"expected vector");
        if(range>=0){
          const start=range?expectType(this.expr(sub.slice(0,range),locals),size):"0usize";
          const args=[base.code,start];
          if(range+1<sub.length)args.push(expectType(this.expr(sub.slice(range+1),locals),size));
          base=new Operand(base.ty,this.call(args.length===2?"vec_from":"vec_slice",args).code,"",base.place);
        }else base=this.get(base.code,element,expectType(this.expr(sub,locals),size));
      }else if(token==="."){
        const name=row[i++];
        if(base.ty==="Buffer"&&name!=="push"&&name!=="push_str"&&name!=="clear")
          base=this.call("buffer_text",[base.code]);
        if(name==="map"&&base.ty==="Chars"&&row[i]?.startsWith("(")){
          base=this.mapChars(base,this.g.body(row[i++]));
          continue;
        }
        if(name==="map"&&elementOf(base.ty)&&row[i]?.startsWith("(")){
          base=new Operand("Map:"+base.ty,base.code,row[i++]);
          continue;
        }
        if(name==="collect"&&(base.ty==="Chars"||base.ty==="MappedChars")){
          let output=hint;
          if(row[i]==="::"){
            const end=close(row,i+1);
            output=this.items.type(row.slice(i+2,end));
            i=end+1;
          }
          need(row[i]?.startsWith("(")&&!this.g.body(row[i]).length,"expected collect()");
          i++;
          if(base.ty==="MappedChars")need(output===str,"expected String after char map");
          if(output===str)base=new Operand(str,base.code);
          else if(output===vector){
            if(row[i]?.startsWith("[")&&!this.g.body(row[i]).includes(".."))base=new Operand("CharList",base.code);
            else base=new Operand(vector,this.call("char_vec",[base.code]).code);
          }else throw SyntaxError("expected String or Vec<char>");
          continue;
        }
        if(name==="collect"&&row[i]==="::"){
          need(row.slice(i,i+7).join("")==="::<Vec<String>>","expected argument Vec");
          i+=7;
        }
        if(name==="parse"&&row[i]==="::"){
          const type=row[i+2];
          need(row[i+1]==="<"&&(type===size||type==="f64")&&row[i+3]===">","expected parse::<usize> or parse::<f64>");
          hint=type;
          i+=4;
        }
        if(row[i]?.startsWith("("))base=this.method(base,name,this.args(row[i++],locals),discard&&i===row.length,hint);
        else base=new Operand(this.items.fieldType(base.ty,name),this.call(this.items.fieldName(base.ty,name),[base.code]).code);
      }else throw SyntaxError("unexpected file token "+token);
    }
    return base.ty==="Buffer"&&hint!=="&mut"?this.call("buffer_text",[base.code]):base;
  }
  private lineLoop(row:Row,body:Row,locals:Locals){
    if(row[0]==="&")row=row.slice(1);
    need(row[1]==="in","expected a for binding");
    const range=row.indexOf("..",2);
    if(range>=0){
      const first=this.expr(row.slice(2,range),locals),last=this.expr(row.slice(range+1),locals);
      const ty=first.ty==="integer"?last.ty:first.ty;
      need(identifierToken(row[0])&&(ty==="integer"||ty===size||ty==="i32"||ty==="u32"),"expected a numeric range");
      const pos=this.fresh(),limit=this.fresh(),inner=new Map(locals);
      inner.set(row[0],ty);
      const binding=row[0]==="_"?"":"let "+row[0]+" = "+pos+"; ";
      return "let mut "+pos+" = "+expectType(first,ty)+"; let "+limit+" = "+expectType(last,ty)+"; "+
        "while "+pos+" < "+limit+" { "+binding+pos+" += 1; "+this.block(body,inner)+" } ";
    }
    const iter=this.expr(row.slice(2),locals),enumerate=iter.ty==="Enumerated"||iter.ty.startsWith("Enumerated:");
    if(iter.ty==="ReaderBytes"||iter.ty==="ReaderLines"){
      const bytes=iter.ty==="ReaderBytes",name=row[0],source=this.fresh(),slot=this.fresh();
      need(identifierToken(name),"expected a reader binding");
      const nested=new Map(locals);
      nested.set(name,"Result:"+(bytes?"u8":str));
      const next=this.call(bytes?"next_byte":"next_line",[source]).code;
      return "let "+source+" = "+iter.code+"; loop { let "+slot+" = "+next+"; "+
        "if "+slot+" == 0usize { break; } "+(name==="_"?"":"let "+name+" = "+slot+"; ")+
        this.block(body,nested)+" } "+this.call("close_reader",[source]).code+"; ";
    }
    const kind=enumerate?iter.ty.slice(11):iter.ty;
    const binary=kind==="Bytes"||kind==="Chunks";
    const mapped=kind.startsWith("Map:");
    const element=elementOf(mapped?kind.slice(4):kind);
    const list=iter.ty===deque||element;
    need(binary||enumerate||iter.ty==="Lines"||list,"expected a line or vector iterator");
    const names=enumerate?this.g.body(row[0]):row;
    need(!enumerate||names.length===3&&names[1]===",","expected (index, line)");
    const name=names[enumerate?2:0];
    need(identifierToken(name)&&(!enumerate||identifierToken(names[0])),"bad line pattern");
    const nested=new Map(locals),source=this.fresh(),pos=this.fresh(),end=this.fresh();
    const index=enumerate?this.fresh():"";
    nested.set(name,element||str);
    if(enumerate)nested.set(names[0],size);
    let code="let "+source+" = "+iter.code+"; let mut "+pos+" = 0usize; ";
    if(binary){
      const chunks=kind==="Chunks",step=this.fresh(),part=this.fresh();
      nested.set(name,chunks?"Bytes":"u8");
      if(chunks)code+="let "+step+" = "+this.call("width",[iter.step]).code+"; ";
      if(enumerate&&chunks)code+="let mut "+index+" = 0usize; ";
      code+="let "+end+" = "+this.call("len",[source]).code+"; while "+pos+" < "+end+" { ";
      if(enumerate&&names[0]!=="_")code+="let "+names[0]+" = "+(chunks?index:pos)+"; ";
      if(enumerate&&chunks)code+=index+" += 1usize; ";
      if(chunks){
        code+="let "+part+" = "+this.call("chunk",[source,pos,step]).code+"; ";
        if(name!=="_")code+="let "+name+" = "+part+"; ";
        code+=pos+" += "+this.call("len",[part]).code+"; ";
      }else{
        if(name!=="_")code+="let "+name+" = "+this.call("byte_get",[source,pos]).code+"; ";
        code+=pos+" += 1usize; ";
      }
      return code+this.block(body,nested)+" } ";
    }
    if(list){
      code+="while "+pos+" < "+this.call("vec_len",[source]).code+" { ";
      if(mapped){
        // Bind the closure parameter only while resolving its expression.
        // Evaluate the map lazily, including when the for binding is '_'.
        const args=split(this.g.body(iter.step));
        need(args.length===1,"expected one map closure");
        const closure=mapClosure(this.g,args[0]),child=new Map(locals),param=this.fresh();
        child.set(closure.name,element);
        child.set("binding "+closure.name,param);
        const result=this.expr(closure.body,child);
        code+="let "+param+" = "+this.get(source,element,pos).code+"; ";
        code+=(name==="_"?"":"let "+name+" = ")+result.code+"; ";
        nested.set(name,result.ty);
      }else if(name!=="_")code+="let "+name+" = "+(iter.ty===deque?this.call("queue_get",[source,pos]):this.get(source,element,pos)).code+"; ";
      if(enumerate&&names[0]!=="_")code+="let "+names[0]+" = "+pos+"; ";
      return code+pos+" += 1usize; "+this.block(body,nested)+" } ";
    }
    if(enumerate)code+="let mut "+index+" = 0usize; ";
    code+="while "+pos+" < "+this.call("len",[source]).code+" { ";
    code+="let "+end+" = "+this.call("line_end",[source,pos]).code+"; ";
    if(name!=="_")code+="let "+name+" = "+this.call("line",[source,pos,end]).code+"; ";
    // Advance before the user's body, including its continue edges.
    code+=pos+" = "+end+" + 1usize; ";
    if(enumerate){
      if(names[0]!=="_")code+="let "+names[0]+" = "+index+"; ";
      code+=index+" += 1usize; ";
    }
    return code+this.block(body,nested)+" } ";
  }
  // Evaluate the result once. A failing '?' returns the same error to
  // the caller. An unwrap_or_else handler must diverge or yield a value.
  private initializer(row:Row,locals:Locals,out:Row,hint:string){
    const fallback=row.at(-3)==="."&&row.at(-2)==="unwrap_or_else"&&row.at(-1)?.startsWith("(");
    if(!fallback)return this.expr(row,locals,hint,false,out);
    const result=this.expr(row.slice(0,-3),locals,hint,false,out);
    need(result.ty.startsWith("Result:"),"E0277 expected Result");
    const tmp=this.fresh(),payload=result.ty.slice(7);
    out.push("let "+tmp+" = "+result.code+"; if !"+this.call("is_ok",[tmp]).code+" { ");
    const closure=this.g.body(row[row.length-1]),name=closure[1];
    need(closure[0]==="|"&&identifierToken(name)&&closure[2]==="|","expected an error handler");
    const body=closure.length===4&&closure[3].startsWith("{")?this.g.body(closure[3]):closure.slice(3);
    const nested=new Map(locals);
    nested.set(name,str);
    if(name!=="_")out.push("let "+name+" = "+this.call("error",[tmp]).code+"; ");
    // Only a diverging handler may fall through to the success projection.
    const end=body.length-(body.at(-1)===";"?1:0);
    const last=body.slice(body.lastIndexOf(";",end-1)+1,end);
    const exit=this.expr(last,nested);
    need(exit.ty==="!","expected a diverging unwrap_or_else handler");
    out.push(this.block(body.slice(0,end-last.length),nested),exit.code+"; ");
    out.push("} ");
    return new Operand(payload,this.project(tmp,payload));
  }
  private resultBranch(arg:Row,body:Row,locals:Locals){
    need(arg[1]==="Err"&&arg[2]?.startsWith("(")&&arg[3]==="=","expected if let Err");
    const pattern=this.g.body(arg[2]),name=pattern[0];
    need(pattern.length===1&&identifierToken(name),"expected an error binding");
    const result=this.expr(arg.slice(4),locals),tmp=this.fresh();
    need(result.ty.startsWith("Result:"),"expected a Result");
    const nested=new Map(locals);
    nested.set(name,str);
    const binding=name==="_"?"":"let "+name+" = "+this.call("error",[tmp]).code+"; ";
    return "let "+tmp+" = "+result.code+"; if !"+this.call("is_ok",[tmp]).code+" { "+
      binding+this.block(body,nested)+" } ";
  }
  private project(result:string,ty:string){
    if(ty==="f64")return this.call("f64_value",[result]).code;
    return this.call(abi(ty)===str?"text_value":"value",[result]).code;
  }
  private resultLoop(row:Row,body:Row,locals:Locals){
    need(row[1]==="Ok"&&row[2]?.startsWith("(")&&row[3]==="=","expected while let Ok");
    const names=this.g.body(row[2]),and=row.indexOf("&&",4);
    const result=this.expr(row.slice(4,and<0?undefined:and),locals),id=this.fresh();
    need(names.length===1&&identifierToken(names[0])&&result.ty.startsWith("Result:"),"expected one Result binding");
    const inner=new Map(locals),ty=result.ty.slice(7),name=names[0];
    let out="loop { let "+id+" = "+result.code+"; if !"+this.call("is_ok",[id]).code+" { break; } ";
    if(name!=="_"){
      inner.set(name,ty);
      out+="let "+name+" = "+this.project(id,ty)+"; ";
    }
    if(and>=0)out+="if !("+expectType(this.expr(row.slice(and+1),inner),"bool")+") { break; } ";
    return out+this.block(body,inner)+" } ";
  }
  private match(arg:Row,body:Row,locals:Locals){
    const input=this.expr(arg,locals),id=this.fresh(),arms=matchArms(this.g,body);
    const result=input.ty.startsWith("Result:");
    let init="let "+id+" = "+input.code+"; ",out="";
    if(result)need(arms.length===2&&arms[0].pattern[0]!==arms[1].pattern[0],"expected Ok and Err arms");
    else {
      const last=arms[arms.length-1];
      need(last instanceof MatchArm&&last.pattern.length===1&&last.pattern[0]==="_","expected fallback arm");
    }
    let scalar="";
    for(const arm of arms){
      const pattern=arm.pattern,inner=new Map(locals);
      let condition="",binding="";
      if(result){
        const ok=pattern[0]==="Ok";
        need((ok||pattern[0]==="Err")&&pattern.length===2&&pattern[1].startsWith("("),"expected Result pattern");
        const names=this.g.body(pattern[1]),name=names[0];
        need(names.length===1&&identifierToken(name),"expected a Result binding");
        const ty=ok?input.ty.slice(7):str;
        inner.set(name,ty);
        if(arm===arms[0])condition=(ok?"":"!")+this.call("is_ok",[id]).code;
        if(name!=="_")binding="let "+name+" = "+(ok?this.project(id,ty):this.call("error",[id]).code)+"; ";
      }else if(input.ty===str&&pattern[0].startsWith("'")){
        if(!scalar){
          scalar=this.fresh();
          init+="let "+scalar+" = "+this.call("char_code",[id]).code+"; ";
        }
        const tests:Row=[];
        for(const part of charRanges(pattern)){
          need(part instanceof CharRange,"invalid character pattern");
          tests.push(this.call("in_range",[part.low.codePointAt(0)+"usize",part.high.codePointAt(0)+"usize",
            scalar,String(part.inclusive)]).code);
        }
        condition=tests.join(" || ");
      }else if(pattern[0]!=="_"){
        const other=expectType(this.expr(pattern,locals),input.ty);
        condition=input.ty===str?this.call("equal",[id,other]).code:id+" == "+other;
      }
      if(arm!==arms[0])out+="else ";
      if(condition)out+="if "+condition+" ";
      out+="{ "+binding+this.block(arm.body,inner)+" } ";
    }
    return init+out;
  }
  private unpack(name:string,rhs:Operand,locals:Locals){
    const bindings=split(this.g.body(name)),fields=this.items.tuples.get(rhs.ty);
    if(!Array.isArray(fields)||fields.length!==bindings.length)throw SyntaxError("E0308 tuple pattern mismatch");
    const tmp=this.fresh(),code=["let "+tmp+" = "+rhs.code];
    for(let i=0;i<fields.length;i++){
      const pattern=bindings[i],mutable=pattern[0]==="mut",binding=pattern[mutable?1:0];
      need(pattern.length===(mutable?2:1)&&identifierToken(binding),"invalid tuple binding");
      if(binding==="_")continue;
      locals.set(binding,fields[i]);
      const getter=this.items.fieldName(rhs.ty,String(i));
      code.push("let "+(mutable?"mut ":"")+binding+" = "+this.call(getter,[tmp]).code);
    }
    return code.join("; ");
  }
  private print(head:string,group:string,locals:Locals){
    const args=split(this.g.body(group)),text:Row=[];
    if(!args.length)return head+"!()";
    const literal=args[0][0];
    if(!literal.includes(":?")){
      for(const arg of args)text.push(this.expr(arg,locals).code);
    }else{
      let fmt="",index=1;
      for(let i=0;i<literal.length;){
        const c=literal[i++];
        if(c!=="{"){fmt+=c;continue;}
        if(literal[i]==="{"){fmt+="{{";i++;continue;}
        const end=literal.indexOf("}",i);
        need(end>=0,"missing format delimiter");
        const key=literal.slice(i,end),debug=key.endsWith(":?"),name=debug?key.slice(0,-2):key;
        const raw=name?[name]:args[index++];
        need(raw&&(!name||identifierToken(name)),"invalid format placeholder "+key);
        let value=this.expr(raw,locals);
        if(debug){
          if(value.ty===str)value=this.call("quoted",[value.code]);
          else if(value.ty==="argv"||value.ty===vector)value=this.call("vec_debug",[value.code,"0i32"]);
          else if(orderedNumber(elementOf(value.ty)))
            value=this.call("vec_debug",[value.code,elementOf(value.ty)==="i32"?"1i32":"2i32"]);
          else need(orderedNumber(value.ty)||value.ty==="integer"||value.ty==="bool","unsupported Debug type "+value.ty);
        }
        text.push(value.code);
        fmt+="{}";
        i=end+1;
      }
      need(index===args.length,"unused format argument");
      text.unshift(fmt);
    }
    return head+"!("+text.join(", ")+")";
  }
  private statement(stmt:Row,locals:Locals,body:Row,end:number){
    const discard=end>=0;
    const head=stmt[0];
    const macro=head==="let"&&stmt[1]==="_"&&stmt[2]==="="?3:0;
    if(stmt[macro]==="write"&&stmt[macro+1]==="!"&&stmt.length===macro+3){
      const fmt=hexWrite(this.g,stmt[macro+2]);
      const arg=this.expr(fmt.arg,locals);
      need(locals.get(fmt.dest)==="Buffer"&&[size,"u8","integer"].includes(arg.ty),"expected mutable String and unsigned number");
      const parts:Row=[];
      if(fmt.prefix)parts.push(this.call("buffer_add",[fmt.dest,JSON.stringify(fmt.prefix)]).code);
      parts.push(this.call("write_hex",[fmt.dest,arg.code,fmt.width+"usize",String(fmt.upper)]).code);
      if(fmt.suffix)parts.push(this.call("buffer_add",[fmt.dest,JSON.stringify(fmt.suffix)]).code);
      return parts.join("; ")+(discard?"":";");
    }
    if(head==="let"){
      if(!stmt.includes("=")&&stmt.includes(">="))stmt.splice(stmt.indexOf(">="),1,">","=");
      const eq=stmt.indexOf("="),at=stmt[1]==="mut"?2:1,name=stmt[at];
      need(eq>at&&(identifierToken(name)||name.startsWith("(")),"expected let binding");
      const before:Row=[];
      need(at+1===eq||stmt[at+1]===":","expected type");
      const init=stmt.slice(eq+1),spec=stmt.slice(at+2,eq),element=arrayElement(this.g,spec,init);
      let hint=element?vectorOf(element):spec.length?this.items.type(spec,this.fn.owner):"";
      const pushed=hint?undefined:firstPush(this.g,init,name,body,end);
      if(pushed&&(!identifierToken(pushed[0])||locals.has(pushed[0])||pushed[0]==="true"||pushed[0]==="false"))
        hint=vectorOf(this.expr(pushed,locals).ty);
      const rhs=this.initializer(init,locals,before,hint);
      if(hint==="Vec<u8>"&&rhs.ty==="Bytes")hint="Bytes";
      if(hint)expectType(rhs,hint);
      if(name.startsWith("("))return before.join("")+this.unpack(name,rhs,locals);
      if(at===2)locals.set("mut "+name,"true");
      else locals.delete("mut "+name);
      if(rhs.place.startsWith("&"))locals.set("borrow "+name,rhs.place);
      else locals.delete("borrow "+name);
      if(at===2&&rhs.ty===str&&(hint===str||init[0]==="String"||this.items.imports.get(init[0])==="String"||
         init[1]==="::"&&standardCall(init.slice(0,-1).join("")).startsWith("String::"))){
        locals.set(name,"Buffer");
        return before.join("")+"let "+name+" = "+this.call("buffer",[rhs.code]).code;
      }
      const type=hint||rhs.ty,ann=hint&&(hint===size||hint==="u32"||hint==="i32"||hint==="f64")?": "+hint:"";
      need(this.items.defs.has(type)||this.items.tuples.has(type)||elementOf(type)||type===deque||type.startsWith("Option:")||type.startsWith("Result:")||type===str||type==="integer"||type==="bool"||type===size||type==="u32"||type==="i32"||type==="f64"||type==="File"||type==="PathBuf"||type===pathRef||type===metadata||type==="BufReader"||type==="u8"||type==="Bytes","unsupported binding "+type);
      locals.set(name,type);
      return before.join("")+"let "+(at===2?"mut ":"")+name+ann+" = "+rhs.code;
    }
    if(stmt[1]==="!"&&stmt.length===3&&["println","print","eprintln","eprint"].includes(head)){
      // A printing macro in tail position still returns unit. The current
      // rustc statement parser expects a delimiter before the closing brace.
      return this.print(head,stmt[2],locals)+(discard?"":";");
    }
    if(head==="continue"||head==="break"||head==="return"&&stmt.length===1)return head;
    if(head==="return")return "return "+expectType(this.expr(stmt.slice(1),locals),this.fn.result);
    if(stmt[1]==="."&&["+=","-=","="].includes(stmt[3])){
      need(locals.has("mut "+head),"E0594 expected mutable binding "+head);
      const owner=this.expr([head],locals),ty=this.items.fieldType(owner.ty,stmt[2]);
      const key=this.items.fieldName(owner.ty,stmt[2]);
      const arg=expectType(this.expr(stmt.slice(4),locals,ty),ty);
      if(stmt[3]!=="=")need([size,"i32","u32","f64"].includes(ty),"expected numeric field");
      const value=stmt[3]==="="?arg:this.call(key,[owner.code]).code+" "+stmt[3][0]+" ("+arg+")";
      return this.call(key+"_set",[owner.code,value]).code;
    }
    if(["+=","-=","="].includes(stmt[1])&&locals.has(head))
      return head+" "+stmt[1]+" "+this.expr(stmt.slice(2),locals).code;
    const expr=this.expr(stmt,locals,discard?"":this.fn.result,discard);
    return expr.code+(!discard&&(expr.ty==="()"||expr.ty==="!")?";":"");
  }
  private block(row:Row,locals:Locals):string{
    let out="";
    for(let i=0;i<row.length;){
      const head=row[i++];
      if(head===";")continue;
      if(head==="else"){
        out+="else ";
        if(row[i]?.startsWith("{"))out+="{ "+this.block(this.g.body(row[i++]),new Map(locals))+" } ";
        continue;
      }
      if(head==="for"||head==="if"||head==="while"||head==="match"){
        const start=i;
        while(i<row.length&&!row[i].startsWith("{"))i++;
        need(i<row.length,"expected control flow block");
        const arg=row.slice(start,i),body=this.g.body(row[i++]);
        if(head==="for")out+=this.lineLoop(arg,body,locals);
        else if(head==="match")out+=this.match(arg,body,locals);
        else if(head==="while"&&arg[0]==="let")out+=this.resultLoop(arg,body,locals);
        else if(head==="if"&&arg[0]==="let")out+=this.resultBranch(arg,body,locals);
        else out+=head+" "+expectType(this.expr(arg,locals),"bool")+" { "+this.block(body,new Map(locals))+" } ";
        continue;
      }
      const end=row.indexOf(";",i-1),stmt=row.slice(i-1,end<0?undefined:end);
      out+=this.statement(stmt,locals,row,end)+(end<0?" ":"; ");
      i=end<0?row.length:end+1;
    }
    return out;
  }
  private annotation(ty:string){
    return abi(ty)===str?this.prefix+"str":abi(ty);
  }
  lower(){
    let code="";
    for(const fn of this.items.local){
      if(!(fn instanceof FileFunction))throw TypeError("expected file function");
      if(fn.bound)continue;
      this.fn=fn;
      const params:Row=[];
      for(const [key,ty] of fn.params)
        params.push((fn.mutable.has(key)?"mut ":"")+(key==="self"?this.prefix+"self":key)+": "+this.annotation(ty));
      const result=fn.result==="()"?"":" -> "+this.annotation(fn.result);
      const locals=new Map(fn.params);
      for(const name of fn.mutable)locals.set("mut "+name,"true");
      for(const [name,borrow] of fn.borrowed)locals.set("borrow "+name,borrow);
      code+="fn "+fn.symbol+"("+params.join(", ")+")"+result+" { "+this.block(fn.body,locals)+" }\n";
      if(fn.name==="main"&&!fn.parent&&!this.items.tag&&fn.symbol!=="main"){
        need(!params.length&&fn.result==="Result:()","E0580 invalid main signature");
        code+="fn main() { "+this.call("report",[fn.symbol+"()"]).code+"; }\n";
      }
    }
    return this.adapters+code;
  }
}

export function lowerFileProgram(g:Groups,source:string,dispatch:ProgramRuntime,input=""){
  const modules=g.root.includes("mod")?dispatch.loadModules?.(input,source):undefined;
  if(!modules&&!textOperations(g.root)&&!g.root.some((t,i)=>t==="#"&&g.root[i+1]?.startsWith("[")&&g.body(g.root[i+1]).join("")==="test")){
    let uses=false;
    for(const tokens of g.nodes.values())if(textOperations(tokens))uses=true;
    if(!uses&&!(g.root.includes("use")&&orderedOperations(g.flat())))return;
  }
  let prefix="__rust_io_";
  let all=source;
  if(modules)for(const mod of modules)all+=mod.source;
  while(all.includes(prefix))prefix+="_";
  dispatch.filePrefix=prefix;
  if(modules){
    const linked=new Map<string,FileItems>();
    const programs:FileProgram[]=[];
    let out="";
    for(const mod of modules){
      const entry=mod.id==="crate";
      if(!entry)dispatch.fileDependencies.push(mod.file);
      const items=new FileItems(new Groups(mod.source),dispatch,entry?"":"mod"+linked.size+"_");
      items.load(input,linked,mod.imports);
      const program=new FileProgram(items);
      if(!linked.size)program.init();
      programs.push(program);
      linked.set(mod.id,items);
    }
    // Callers select the specializations emitted by their dependencies.
    for(const program of programs.reverse())out=program.lower()+out;
    return out;
  }
  const unit=new FileItems(g,dispatch,"");
  const sibling=unit.load(input);
  const program=new FileProgram(unit);
  program.init();
  const main=program.lower();
  return (sibling?new FileProgram(sibling).lower():"")+main;
}
