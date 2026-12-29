// Target-side text operations. Leave control flow, scalar expressions,
// macros and ordinary calls to rustc. Only the LLVM path projects String
// and line iterators to the current %slice ABI.
import {Groups,split} from "./source-groups";
import {readDirective,type Directives} from "./use";
import {identifierToken} from "./rust-tokens";
import {ProgramRuntime,FileCall} from "./program-args";

type Row=string[];
type Locals=Map<string,string>;
const str="&str",size="usize";
class Operand{
  constructor(readonly ty:string,readonly code:string){}
}
function need(ok:unknown,message:string):asserts ok{
  if(!ok)throw SyntaxError(message);
}
function compatible(actual:string,expected:string){
  return actual===expected||actual==="integer"&&(expected===size||expected==="i32"||expected==="u32");
}
function expectType(expr:Operand,ty:string){
  need(compatible(expr.ty,ty),"E0308 expected "+ty+", got "+expr.ty);
  return expr.code;
}
class FileProgram {
  readonly imports=new Map<string,string>();
  private serial=0;
  constructor(readonly g:Groups,readonly runtime:ProgramRuntime,readonly prefix:string){
    if(!(g instanceof Groups)||!(runtime instanceof ProgramRuntime))throw TypeError("bad program input");
  }
  fresh(){return this.prefix+(this.serial++);}
  native(name:string,inputs:Row,output:string){
    this.runtime.fileCalls.set(this.prefix+name,new FileCall(inputs,output));
  }
  init(){
    this.runtime.filePrefix=this.prefix;
    this.native("argc",[],size);
    this.native("arg",[size],str);
    this.native("read_to_string",[str,str],str);
    this.native("len",[str],size);
    this.native("line_end",[str,size],size);
    this.native("line",[str,size,size],str);
    this.native("contains",[str,str],"bool");
    this.native("starts_with",[str,str],"bool");
    this.native("trim",[str],str);
    this.native("trim_start",[str],str);
    this.native("words",[str],size);
  }
  private call(name:string,args:Row){
    const symbol=this.prefix+name,signature=this.runtime.fileCalls.get(symbol);
    if(!signature||args.length!==signature.inputs.length)throw SyntaxError("bad runtime call "+name);
    return new Operand(signature.output,symbol+"("+args.join(", ")+")");
  }
  private method(base:Operand,name:string,args:Operand[]){
    const text=base.code,type=base.ty;
    if(type==="Args"&&name==="collect"&&!args.length)return new Operand("argv",this.call("argc",[]).code);
    if(type==="Read"&&(name==="unwrap"||name==="expect")){
      need(args.length===(name==="unwrap"?0:1),"bad file result arguments");
      const message=name==="unwrap"?'"called Result::unwrap() on an Err value"':expectType(args[0],str);
      return this.call("read_to_string",[text,message]);
    }
    if(type===str&&args.length===1&&(name==="contains"||name==="starts_with"))
      return this.call(name,[text,expectType(args[0],str)]);
    need(!args.length,"unexpected arguments to "+name);
    if(type==="argv"&&name==="len")return new Operand(size,text);
    if(type==="Lines"&&name==="enumerate")return new Operand("Enumerated",text);
    if(type==="Words"&&name==="count")return this.call("words",[text]);
    if(type===str){
      if(name==="as_str"||name==="clone"||name==="to_string"||name==="to_owned")return base;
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
  private invoke(path:string,args:Operand[]){
    if(path==="std::env::args"&&!args.length)return new Operand("Args","");
    if(path==="std::fs::read_to_string"&&args.length===1)return new Operand("Read",expectType(args[0],str));
    throw SyntaxError("unknown file call "+path);
  }
  private expr(row:Row,locals:Locals):Operand{
    need(row.length,"empty file expression");
    const first=row[0];
    let i=1,base:Operand;
    if(first==="&")return this.expr(row.slice(1),locals);
    if(first==="!")return new Operand("bool","!"+expectType(this.expr(row.slice(1),locals),"bool"));
    if(first.startsWith('"')||/^r#*"/.test(first))base=new Operand(str,first);
    else if(/^\d/.test(first))base=new Operand(first.endsWith(size)?size:"integer",first);
    else if(first==="true"||first==="false")base=new Operand("bool",first);
    else if(first.startsWith("(")){
      const inner=this.expr(this.g.body(first),locals);
      base=new Operand(inner.ty,"("+inner.code+")");
    }else{
      let path=this.imports.get(first)??first;
      while(row[i]==="::"&&row[i+1]!=="<"){path+="::"+row[i+1];i+=2;}
      if(row[i]?.startsWith("("))base=this.invoke(path,this.args(row[i++],locals));
      else{
        const ty=locals.get(first);
        need(ty&&i===1,"unresolved file binding "+first);
        base=new Operand(ty,first);
      }
    }
    while(i<row.length){
      const token=row[i++];
      if(token.startsWith("[")){
        const index=expectType(this.expr(this.g.body(token),locals),size);
        need(base.ty==="argv","expected argument vector");
        base=this.call("arg",[index]);
      }else if(token==="."){
        const name=row[i++];
        if(name==="collect"&&row[i]==="::"){
          need(row.slice(i,i+7).join("")==="::<Vec<String>>","expected argument Vec");
          i+=7;
        }
        need(row[i]?.startsWith("("),"expected method "+name);
        base=this.method(base,name,this.args(row[i++],locals));
      }else{
        need(["+","-","*","/","%","==","!=","<",">","<=",">=","&&","||"].includes(token),"unexpected file token "+token);
        const right=this.expr(row.slice(i),locals);
        const arithmetic=["+","-","*","/","%"].includes(token);
        return new Operand(arithmetic?(base.ty==="integer"?right.ty:base.ty):"bool",base.code+" "+token+" "+right.code);
      }
    }
    return base;
  }
  private lineLoop(row:Row,body:Row,locals:Locals){
    need(row[1]==="in","expected a for binding");
    const iter=this.expr(row.slice(2),locals),enumerate=iter.ty==="Enumerated";
    need(enumerate||iter.ty==="Lines","expected a line iterator");
    const names=enumerate?this.g.body(row[0]):row;
    need(!enumerate||names.length===3&&names[1]===",","expected (index, line)");
    const name=names[enumerate?2:0];
    need(identifierToken(name)&&(!enumerate||identifierToken(names[0])),"bad line pattern");
    const nested=new Map(locals),source=this.fresh(),pos=this.fresh(),end=this.fresh();
    const index=enumerate?this.fresh():"";
    nested.set(name,str);
    if(enumerate)nested.set(names[0],size);
    let code="let "+source+" = "+iter.code+"; let mut "+pos+" = 0usize; ";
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
  private statement(stmt:Row,locals:Locals){
    const head=stmt[0];
    if(head==="let"){
      if(!stmt.includes("=")&&stmt.includes(">="))stmt.splice(stmt.indexOf(">="),1,">","=");
      const eq=stmt.indexOf("="),at=stmt[1]==="mut"?2:1,name=stmt[at];
      need(eq>at&&identifierToken(name),"expected let binding");
      const rhs=this.expr(stmt.slice(eq+1),locals);
      let type=rhs.ty,ann="";
      if(at+1!==eq){
        const hint=stmt.slice(at+2,eq).join("");
        need(stmt[at+1]===":","expected type");
        if(type==="argv")need(hint==="Vec<String>","expected Vec<String>");
        else if(type===str)need(hint==="String"||hint===str||hint==="&String","expected text type");
        else {need(compatible(type,hint),"invalid type "+hint);type=hint;ann=": "+hint;}
      }
      need(type==="argv"||type===str||type==="integer"||type==="bool"||type===size||type==="u32"||type==="i32","unsupported binding "+type);
      locals.set(name,type);
      return "let "+(at===2?"mut ":"")+name+ann+" = "+rhs.code;
    }
    if(stmt[1]==="!"&&stmt.length===3&&["println","print","eprintln","eprint"].includes(head)){
      const args=split(this.g.body(stmt[2])),text:Row=[];
      for(const arg of args)text.push(this.expr(arg,locals).code);
      return head+"!("+text.join(", ")+")";
    }
    if(head==="continue"||head==="break"||head==="return"&&stmt.length===1)return head;
    if(["+=","-=","="].includes(stmt[1])&&locals.has(head))
      return head+" "+stmt[1]+" "+this.expr(stmt.slice(2),locals).code;
    return this.expr(stmt,locals).code;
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
        else out+=head+" "+expectType(this.expr(arg,locals),"bool")+" { "+this.block(body,new Map(locals))+" } ";
        continue;
      }
      const end=row.indexOf(";",i-1),stmt=row.slice(i-1,end<0?undefined:end);
      out+=this.statement(stmt,locals)+(end<0?" ":"; ");
      i=end<0?row.length:end+1;
    }
    return out;
  }
  lower(){
    const directives:Directives={uses:[],modules:[]},root=this.g.root;
    let main="";
    for(let i=0;i<root.length;){
      if(root.at(i)==="use"){
        const end=Number(root.indexOf(";",i+1));
        need(end>=0,"expected ; after use");
        readDirective(this.g.flat(root.slice(i,end+1)),0,directives);
        i=end+1;
      }else if(root.at(i)==="fn"&&root[i+1]==="main"&&root[i+3]?.startsWith("{")&&!main){
        main=root[i+3];i+=4;
      }else throw SyntaxError("unsupported file program item "+root.at(i));
    }
    for(const use of directives.uses){
      const path=use.path.join("::").replace(/^::/,"");
      need(!use.glob&&!this.imports.has(use.local)&&use.local!=="std"&&
        ["std::env","std::fs","std::env::args","std::fs::read_to_string"].includes(path),"unsupported file import "+path);
      this.imports.set(use.local,path);
    }
    this.init();
    return "fn main() { "+this.block(this.g.body(main),new Map())+" }";
  }
}

export function lowerFileProgram(g:Groups,source:string,dispatch:ProgramRuntime){
  if(!g.root.includes("read_to_string")){
    let uses=false;
    for(const tokens of g.nodes.values())if(tokens.includes("read_to_string"))uses=true;
    if(!uses)return;
  }
  let prefix="__rust_io_";
  while(source.includes(prefix))prefix+="_";
  return new FileProgram(g,dispatch,prefix).lower();
}
