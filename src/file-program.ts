// Target-side text operations. Leave control flow, scalar expressions,
// macros and ordinary calls to rustc. Only the LLVM path projects String
// and line iterators to the current %slice ABI.
import {Groups,split} from "./source-groups";
import {textOperations} from "./file-imports";
import {FileItems,FileFunction,need,abi,str,size,vector,deque,vectorOf,elementOf} from "./file-items";
import {binaryAt,binaryRank,close,firstPush} from "./item-syntax";
import {identifierToken} from "./rust-tokens";
import {ProgramRuntime,FileCall} from "./program-args";

type Row=string[];
type Locals=Map<string,string>;
class Operand{
  constructor(readonly ty:string,readonly code:string){}
}
function compatible(actual:string,expected:string){
  return actual===expected||actual==="integer"&&(expected===size||expected==="i32"||expected==="u32"||expected==="u8")||
    actual==="argv"&&expected===vector||actual===vector&&expected==="argv";
}
function expectType(expr:Operand,ty:string){
  need(compatible(expr.ty,ty),"E0308 expected "+ty+", got "+expr.ty);
  return expr.code;
}
class FileProgram {
  private fn!:FileFunction;
  readonly g:Groups;
  readonly runtime:ProgramRuntime;
  readonly prefix:string;
  private serial=0;
  constructor(readonly items:FileItems){
    if(!(items instanceof FileItems))throw TypeError("expected file items");
    this.g=items.g;
    this.runtime=items.runtime;
    this.prefix=items.runtime.filePrefix;
  }
  fresh(){return this.prefix+(this.serial++);}
  native(name:string,inputs:Row,output:string){
    this.runtime.fileCalls.set(this.prefix+name,new FileCall(inputs,output));
  }
  init(){
    this.native("args",[],size);
    this.native("vec_from",[size,size],size);
    this.native("vec_skip",[size,size],size);
    this.native("vec_slice",[size,size,size],size);
    this.native("vec_join",[size,str],str);
    this.native("read_to_string",[str],size);
    this.native("expect_text",[size,str],str);
    this.native("expect_value",[size,str],size);
    this.native("report",[size],"()");
    this.native("file_open",[str],size);
    this.native("next_byte",[size],size);
    this.native("next_line",[size],size);
    this.native("close_reader",[size],"()");
    this.native("byte_char",[size],str);
    this.native("vec_new",[],size);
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
    this.native("vec_debug",[size],str);
    this.native("quoted",[str],str);
    this.native("parse_size",[str],size);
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
  private method(base:Operand,name:string,args:Operand[],discard:boolean){
    const text=base.code,type=base.ty;
    if(type==="BufReader"&&!args.length&&(name==="bytes"||name==="lines"))
      return new Operand(name==="lines"?"ReaderLines":"ReaderBytes",text);
    const element=elementOf(type);
    if(element){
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
      need(payload===str||abi(payload)===size,"unsupported Result payload "+payload);
      return new Operand(payload,this.call(payload===str?"expect_text":"expect_value",[text,message]).code);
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
      if(name==="parse")return new Operand("Result:"+size,this.call("parse_size",[text]).code);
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
    const args=this.args(group,locals),element=elementOf(hint)||args[0]?.ty||str;
    const ty=vectorOf(element);
    let code=this.call("vec_new",[]).code;
    for(const item of args)code=this.append(code,elementOf(ty),item);
    return new Operand(ty,code);
  }
  private invoke(path:string,args:Operand[],hint:string){
    if(path==="std::env::args"&&!args.length)return new Operand("Args",this.call("args",[]).code);
    if(path==="std::env::var"&&args.length===1)return new Operand("Env",expectType(args[0],str));
    if(path==="std::process::exit"&&args.length===1)
      return new Operand("!",this.call("exit",[expectType(args[0],"i32")]).code);
    if(path==="std::fs::read_to_string"&&args.length===1)
      return new Operand("Result:"+str,this.call("read_to_string",[expectType(args[0],str)]).code);
    if(path==="std::fs::File::open"&&args.length===1)
      return new Operand("Result:File",this.call("file_open",[expectType(args[0],str)]).code);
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
      need(ty==="()"||ty===str||abi(ty)===size,"unsupported result payload");
      return new Operand(result,this.call(ty===str?"ok_text":"ok",[ty==="()"?"0usize":arg]).code);
    }
    const fn=this.items.functions.get(path);
    if(fn instanceof FileFunction){
      need(args.length===fn.params.size,"E0061 incorrect argument count for "+path);
      const params:Row=[];
      for(const type of fn.params.values())params.push(expectType(args.at(params.length)!,type));
      return new Operand(fn.result,fn.symbol+"("+params.join(", ")+")");
    }
    throw SyntaxError("unknown file call "+path);
  }
  private record(path:string,body:Row,locals:Locals){
    const name=path==="Self"?this.fn.owner:path;
    const def=this.items.defs.get(name),key=this.items.constructors.get(name);
    need(def&&key,"unresolved record "+name);
    const args:Row[]=split(body),values:Row=[];
    for(const [field,ty] of def.fields){
      const arg=args.at(values.length);
      need(arg&&arg[0]===field&&(arg.length===1||arg[1]===":"),"expected field "+field+" in declaration order");
      const value=this.expr(arg.length===1?arg:arg.slice(2),locals,this.items.type(ty));
      values.push(expectType(value,this.items.type(ty)));
    }
    need(args.length===values.length,"unexpected field in "+name);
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
  private expr(row:Row,locals:Locals,hint="",discard=false):Operand{
    need(row.length,"empty file expression");
    const first=row[0];
    let i=1,base:Operand;
    if(first==="if")return this.conditional(row,locals);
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
      need(ty==="bool"?rank<=2:rank>=2&&["u8","integer",size,"i32","u32"].includes(ty),"unsupported operands for "+sign);
      return new Operand(rank<3?"bool":ty,left.code+" "+sign+" "+right.code);
    }
    if(first==="&")return this.expr(row.slice(row[1]==="mut"?2:1),locals);
    if(row.at(-2)==="as"&&row.at(-1)==="char"){
      const byte=this.expr(row.slice(0,-2),locals);
      return this.call("byte_char",[expectType(byte,"u8")]);
    }
    if(first==="!")return new Operand("bool","!"+expectType(this.expr(row.slice(1),locals),"bool"));
    if(first==="-")return new Operand("i32","-"+expectType(this.expr(row.slice(1),locals),"i32"));
    if(first.startsWith('"')||/^r#*"/.test(first))base=new Operand(str,first);
    else if(first.startsWith("'")&&first.endsWith("'"))base=new Operand(str,'"'+(first==="'\"'"?'\\"':first.slice(1,-1))+'"');
    else if(/^\d/.test(first)){
      const ty=first.endsWith(size)?size:first.endsWith("u32")?"u32":first.endsWith("i32")?"i32":first.endsWith("u8")?"u8":"integer";
      base=new Operand(ty,ty==="u8"?first.slice(0,-2)+"usize":first);
    }
    else if(first==="vec"&&row[1]==="!"&&row[2]?.startsWith("[")){
      base=this.vector(row[2],locals,hint);
      i=3;
    }
    else if(first==="true"||first==="false")base=new Operand("bool",first);
    else if(first.startsWith("(")){
      if(!this.g.body(first).length&&row.length===1)return new Operand("()","()");
      const body=this.g.body(first);
      if(body.includes(","))base=this.tuple(body,locals,hint);
      else{
        const inner=this.expr(body,locals,hint);
        base=new Operand(inner.ty,"("+inner.code+")");
      }
    }else{
      let path=this.items.imports.get(first)??first;
      if(path==="Vec"&&row[i]==="::"&&row[i+1]==="<"){
        const end=close(row,i+1);
        hint=vectorOf(this.items.type(row.slice(i+2,end)));
        i=end+1;
      }
      while(row[i]==="::"&&row[i+1]!=="<"){path+="::"+row[i+1];i+=2;}
      if(row[i]?.startsWith("{"))base=this.record(path,this.g.body(row[i++]),locals);
      else if(row[i]?.startsWith("("))base=this.invoke(path,this.args(row[i++],locals),hint);
      else{
        const ty=locals.get(first);
        need(ty&&i===1,"unresolved file binding "+first);
        base=new Operand(ty,first);
      }
    }
    while(i<row.length){
      const token=row[i++];
      if(token.startsWith("[")){
        const element=elementOf(base.ty);
        need(element,"expected vector");
        const sub=this.g.body(token),range=sub.indexOf("..");
        if(range>=0){
          const start=range?expectType(this.expr(sub.slice(0,range),locals),size):"0usize";
          const args=[base.code,start];
          if(range+1<sub.length)args.push(expectType(this.expr(sub.slice(range+1),locals),size));
          base=new Operand(base.ty,this.call(args.length===2?"vec_from":"vec_slice",args).code);
        }else base=this.get(base.code,element,expectType(this.expr(sub,locals),size));
      }else if(token==="."){
        const name=row[i++];
        if(name==="collect"&&row[i]==="::"){
          need(row.slice(i,i+7).join("")==="::<Vec<String>>","expected argument Vec");
          i+=7;
        }
        if(name==="parse"&&row[i]==="::"){
          need(row.slice(i,i+4).join("")==="::<usize>","expected parse::<usize>");
          i+=4;
        }
        if(row[i]?.startsWith("("))base=this.method(base,name,this.args(row[i++],locals),discard&&i===row.length);
        else base=new Operand(this.items.fieldType(base.ty,name),this.call(this.items.fieldName(base.ty,name),[base.code]).code);
      }else throw SyntaxError("unexpected file token "+token);
    }
    return base;
  }
  private lineLoop(row:Row,body:Row,locals:Locals){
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
    const element=elementOf(enumerate?iter.ty.slice(11):iter.ty);
    const list=iter.ty===deque||element;
    need(enumerate||iter.ty==="Lines"||list,"expected a line or vector iterator");
    const names=enumerate?this.g.body(row[0]):row;
    need(!enumerate||names.length===3&&names[1]===",","expected (index, line)");
    const name=names[enumerate?2:0];
    need(identifierToken(name)&&(!enumerate||identifierToken(names[0])),"bad line pattern");
    const nested=new Map(locals),source=this.fresh(),pos=this.fresh(),end=this.fresh();
    const index=enumerate?this.fresh():"";
    nested.set(name,element||str);
    if(enumerate)nested.set(names[0],size);
    let code="let "+source+" = "+iter.code+"; let mut "+pos+" = 0usize; ";
    if(list){
      code+="while "+pos+" < "+this.call("vec_len",[source]).code+" { ";
      if(enumerate&&names[0]!=="_")code+="let "+names[0]+" = "+pos+"; ";
      if(name!=="_")code+="let "+name+" = "+(iter.ty===deque?this.call("queue_get",[source,pos]):this.get(source,element,pos)).code+"; ";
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
    const propagate=row.at(-1)==="?";
    const fallback=row.at(-3)==="."&&row.at(-2)==="unwrap_or_else"&&row.at(-1)?.startsWith("(");
    if(!propagate&&!fallback)return this.expr(row,locals,hint);
    const result=this.expr(row.slice(0,propagate?-1:-3),locals);
    need(result.ty.startsWith("Result:"),"E0277 expected Result");
    const tmp=this.fresh(),payload=result.ty.slice(7);
    out.push("let "+tmp+" = "+result.code+"; if !"+this.call("is_ok",[tmp]).code+" { ");
    if(propagate){
      need(this.fn.result.startsWith("Result:"),"E0277 cannot propagate a Result here");
      out.push("return "+tmp+"; ");
    }else{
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
    }
    out.push("} ");
    return new Operand(payload,this.call(payload===str?"text_value":"value",[tmp]).code);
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
  private unpack(name:string,rhs:Operand,locals:Locals){
    const bindings=split(this.g.body(name)),fields=this.items.tuples.get(rhs.ty);
    need(fields&&fields.length===bindings.length,"E0308 tuple pattern mismatch");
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
          else if(value.ty==="argv"||value.ty===vector)value=this.call("vec_debug",[value.code]);
          else need([size,"integer","i32","u32","bool"].includes(value.ty),"unsupported Debug type "+value.ty);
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
    if(head==="let"){
      if(!stmt.includes("=")&&stmt.includes(">="))stmt.splice(stmt.indexOf(">="),1,">","=");
      const eq=stmt.indexOf("="),at=stmt[1]==="mut"?2:1,name=stmt[at];
      need(eq>at&&(identifierToken(name)||name.startsWith("(")),"expected let binding");
      const before:Row=[];
      need(at+1===eq||stmt[at+1]===":","expected type");
      let hint=at+1===eq?"":this.items.type(stmt.slice(at+2,eq),this.fn.owner);
      const init=stmt.slice(eq+1);
      const pushed=hint?undefined:firstPush(this.g,init,name,body,end);
      if(pushed&&(!identifierToken(pushed[0])||locals.has(pushed[0])||pushed[0]==="true"||pushed[0]==="false"))
        hint=vectorOf(this.expr(pushed,locals).ty);
      const rhs=this.initializer(init,locals,before,hint);
      if(hint)expectType(rhs,hint);
      if(name.startsWith("("))return before.join("")+this.unpack(name,rhs,locals);
      const type=hint||rhs.ty,ann=hint&&(hint===size||hint==="u32"||hint==="i32")?": "+hint:"";
      need(this.items.defs.has(type)||this.items.tuples.has(type)||elementOf(type)||type===deque||type.startsWith("Option:")||type.startsWith("Result:")||type===str||type==="integer"||type==="bool"||type===size||type==="u32"||type==="i32"||type==="File"||type==="BufReader"||type==="u8","unsupported binding "+type);
      locals.set(name,type);
      return before.join("")+"let "+(at===2?"mut ":"")+name+ann+" = "+rhs.code;
    }
    if(stmt[1]==="!"&&stmt.length===3&&["println","print","eprintln","eprint"].includes(head)){
      return this.print(head,stmt[2],locals);
    }
    if(head==="continue"||head==="break"||head==="return"&&stmt.length===1)return head;
    if(head==="return")return "return "+expectType(this.expr(stmt.slice(1),locals),this.fn.result);
    if(["+=","-=","="].includes(stmt[1])&&locals.has(head))
      return head+" "+stmt[1]+" "+this.expr(stmt.slice(2),locals).code;
    return this.expr(stmt,locals,discard?"":this.fn.result,discard).code;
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
      if(head==="for"||head==="if"||head==="while"){
        const start=i;
        while(i<row.length&&!row[i].startsWith("{"))i++;
        need(i<row.length,"expected control flow block");
        const arg=row.slice(start,i),body=this.g.body(row[i++]);
        if(head==="for")out+=this.lineLoop(arg,body,locals);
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
    return ty===str?this.prefix+"str":abi(ty);
  }
  lower(){
    let code="";
    for(const fn of this.items.local){
      if(!(fn instanceof FileFunction))throw TypeError("expected file function");
      this.fn=fn;
      const params:Row=[];
      for(const [key,ty] of fn.params)
        params.push((fn.mutable.has(key)?"mut ":"")+key+": "+this.annotation(ty));
      const result=fn.result==="()"?"":" -> "+this.annotation(fn.result);
      code+="fn "+fn.symbol+"("+params.join(", ")+")"+result+" { "+this.block(fn.body,new Map(fn.params))+" }\n";
      if(fn.name==="main"&&!this.items.tag&&fn.symbol!=="main"){
        need(!params.length&&fn.result==="Result:()","E0580 invalid main signature");
        code+="fn main() { "+this.call("report",[fn.symbol+"()"]).code+"; }\n";
      }
    }
    return code;
  }
}

export function lowerFileProgram(g:Groups,source:string,dispatch:ProgramRuntime,input=""){
  if(!textOperations(g.root)){
    let uses=false;
    for(const tokens of g.nodes.values())if(textOperations(tokens))uses=true;
    if(!uses)return;
  }
  let prefix="__rust_io_";
  while(source.includes(prefix))prefix+="_";
  dispatch.filePrefix=prefix;
  const unit=new FileItems(g,dispatch,"");
  const sibling=unit.load(input);
  const program=new FileProgram(unit);
  program.init();
  return (sibling?new FileProgram(sibling).lower():"")+program.lower();
}
