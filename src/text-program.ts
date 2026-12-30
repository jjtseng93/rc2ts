import {ref,type Ref} from "./record-schema";
import {indent} from "./record-code";
import {identifierToken} from "./rust";
import {parts,ident,type Row,type Item} from "./source-items";
import {firstPush,matchArms} from "./item-syntax";
import {charRanges} from "./file-format";
import {type Locals,type TextValue,value,TextExpressions,pathAt} from "./text-expressions";
import {numeric,requireType,textItems,tsType,methodName,localFunction,type TextItems,type Peer,type FunctionInfo} from "./text-items";
import {filePrelude,linesPrelude,printPrelude,resultPrelude,whitespacePrelude,writePrelude,readerPrelude} from "./argument-prelude";
import {dequePrelude,debugPrelude,pathPrelude,strPrelude,ioPrelude,bytesPrelude,assertPrelude,allocPrelude} from "./argument-prelude";
import {floatPrelude,parseFloatPrelude} from "./argument-prelude";
import type {ToolUnit} from "./tool-modules";
import {arrayElement} from "./ordered-slices";

const braces=(rows:Row)=>"{\n"+indent(rows.join("\n"))+"\n}";
const unit=ref("void");

// A source-level call still finishes before the next statement. Propagate
// Bun's asynchronous file reads only along edges that can reach them.
function effects(items:TextItems){
  const fns:FunctionInfo[]=[];
  for(const [name,fn] of items.signatures){
    if(name!==(fn.owner?fn.owner+"::"+methodName(fn.item):fn.item.name))continue;
    fns.push(fn);
  }
  for(const fn of fns){
    if(fn.nested)for(const child of fn.nested.values())fns.push(child);
    const scan=(row:Row)=>{
      for(let i=0;i<row.length;i++){
        if(items.g.nodes.has(row[i])){scan(items.g.body(row[i]));continue;}
        if(!identifierToken(row[i]))continue;
        if(row[i-1]==="."){
          if(row[i+1]?.startsWith("(")){
            for(const [key,method] of items.signatures)
              if(method.receiver&&key.endsWith("::"+row[i]))fn.calls.add(method);
          }
          continue;
        }
        const {path,at}=pathAt(row,i);
        i=at-1;
        if(!row[at]?.startsWith("("))continue;
        const key=items.path(path),callee=localFunction(fn,path.join("::"))??items.signatures.get(key);
        if(callee)fn.calls.add(callee);
        if(key==="std::fs::read_to_string"||key==="std::fs::read")fn.async=true;
      }
    };
    scan(fn.item.body);
  }
  let changed=true;
  while(changed){
    changed=false;
    for(const fn of fns)if(!fn.async&&[...fn.calls].some(other=>other.async))fn.async=changed=true;
  }
}

class TextFunction extends TextExpressions {
  private counter=0;
  propagate(init:TextValue,out?:Row){
    if(this.fn.result.name!=="Result"||init.type.name!=="Result")throw SyntaxError("E0277 ? requires Result");
    requireType(init.type.args[1],this.fn.result.args[1]);
    if(this.fn.item.name==="main"&&!this.fn.owner)return value(init.type.args[0],init.code+".try()");
    if(!out)throw SyntaxError("expected a Result initializer");
    const key="$"+this.counter++;
    out.push("let "+key+" = "+init.code+";","if ("+key+".error !== null) return $residual("+key+");");
    return value(init.type.args[0],key+".unwrap()");
  }
  private bind(locals:Locals,name:string,type:Ref,mutable=false){
    name=ident(name);
    let out=name;
    // A Rust let may shadow its initializer's input, including a parameter.
    if(locals.has(name))out=locals.get(name)!.code+"$";
    else if(this.items.aliases.has(name)||this.items.functions.has(name))out+="$";
    locals.set(name,value(type,out,mutable));
    return out;
  }
  closure(locals:Locals,row:Row,input:Ref,output:Ref){
    if(row[0]!=="|"||row[2]!=="|"||row.length<4)throw SyntaxError("expected a single closure argument");
    const child=new Map(locals),arg=this.bind(child,row[1],input);
    if(row[3].startsWith("{")&&row.length===4)return arg+" => "+this.block(child,this.items.g.body(row[3]),output);
    const result=this.expr(child,row.slice(3));
    requireType(result.type,output);
    return arg+" => "+result.code;
  }
  private letStatement(locals:Locals,row:Row,out:Row,body:Row,end:number){
    if(!row.includes("=")&&row.includes(">="))row.splice(row.indexOf(">="),1,">","=");
    const eq=row.indexOf("="),mut=row[1]==="mut",at=mut?2:1;
    if(eq<=at||eq!==at+1&&row[at+1]!==":")throw SyntaxError("expected let binding");
    const rhs=row.slice(eq+1),spec=row.slice(at+2,eq);
    const element=arrayElement(this.items.g,spec,rhs);
    let declared=element?ref("Vec",[ref(element)]):spec.length?this.items.readType(spec,this.fn.owner):undefined;
    if(row[at]==="_"&&rhs[0]==="write"&&rhs[1]==="!"&&rhs.length===3&&!declared){
      out.push(this.expr(locals,rhs).code+";");
      return;
    }
    const pushed=declared?undefined:firstPush(this.items.g,rhs,row[at],body,end);
    const hint=pushed&&(!identifierToken(pushed[0])||locals.has(pushed[0])||pushed[0]==="true"||pushed[0]==="false")?
      ref("Vec",[this.expr(locals,pushed).type]):declared;
    const init=this.expr(locals,rhs,hint,out);
    // An immutable Vec<u8> read from a file can keep Bun's byte storage.
    // Subsequent borrows therefore stay zero-copy.
    if(declared?.name==="Vec"&&declared.args[0].name==="u8"&&init.type.name==="[]"&&init.type.args[0].name==="u8")
      declared=init.type;
    if(declared)requireType(init.type,declared);
    if(row[at].startsWith("(")){
      const names=parts(this.items.g.body(row[at]));
      if(init.type.name!=="()"||names.length!==init.type.args.length)throw SyntaxError("E0308 tuple pattern");
      const ids=names.map((p,i)=>{
        if(p.length!==1)throw SyntaxError("expected tuple binding");
        return this.bind(locals,p[0],init.type.args[i],mut);
      });
      out.push("let ["+ids.join(", ")+"] = "+init.code+";");
      return;
    }
    const name=this.bind(locals,row[at],declared??init.type,init.type.name==="$Slice"?!!init.mutable:mut);
    if(mut&&init.tuple){
      // Fixed fields keep arithmetic on tuple slots monomorphic in AOT.
      const tuple=ref("$Tuple",(declared??init.type).args);
      const fields=init.tuple.map((field,i)=>"_"+i+": "+field.code);
      locals.set(row[at],value(tuple,name,true));
      out.push("let "+name+" = { "+fields.join(", ")+" };");
      return;
    }
    if(mut&&(declared??init.type).name==="string"){
      locals.set(row[at],{...value("string",name+".text",true),cell:name});
      const binding=this.items.stringBinding;
      out.push("let "+name+" = "+binding+(init.code==="String()" ? ".new()" : ".from("+(init.owned??init.code)+")")+";");
      return;
    }
    out.push("let "+name+(declared?": "+tsType(declared):"")+" = "+init.code+";");
  }
  private branch(locals:Locals,row:Row,i:number):{code:string;end:number}{
    const g=this.items.g;
    const at=row.findIndex((t,k)=>k>i&&t.startsWith("{"));
    if(at<0)throw SyntaxError("expected block");
    const inner=new Map(locals),arg=row.slice(i+1,at),body=g.body(row[at]);
    if(row[i]==="for"){
      if(arg[0]==="&")arg.shift();
      if(arg[1]!=="in")throw SyntaxError("expected for pattern in iterator");
      const range=arg.indexOf("..",2);
      if(range>=0){
        const start=this.expr(locals,arg.slice(2,range)),end=this.expr(locals,arg.slice(range+1));
        if(!numeric(start.type))throw SyntaxError("expected numeric range");
        requireType(end.type,start.type);
        const id=this.bind(inner,arg[0],start.type.name==="number"?end.type:start.type);
        return {code:"for (const "+id+" of $range("+start.code+", "+end.code+")) "+this.block(inner,body,unit),end:at+1};
      }
      const iter=this.expr(locals,arg.slice(2));
      let variable:string;
      if(iter.type.name==="Enumerated"&&arg[0].startsWith("(")){
        const tuple=g.body(arg[0]);
        if(tuple.length!==3||tuple[1]!==",")throw SyntaxError("expected index and value");
        variable="["+this.bind(inner,tuple[0],ref("usize"))+", "+this.bind(inner,tuple[2],iter.type.args[0]??ref("str"))+"]";
      }else{
        const element=iter.type.name==="Lines"?ref("str"):iter.type.name==="Args"?ref("string"):
          ["Vec","[]","$Slice","Iter","SliceIter","VecDeque","Chunks","ByteIter"].includes(iter.type.name)?iter.type.args[0]:undefined;
        if(!element)throw SyntaxError("unsupported for iterator");
        variable=this.bind(inner,arg[0],element);
      }
      const bytes=(iter.type.name==="[]"||iter.type.name==="ByteIter")&&iter.type.args[0]?.name==="u8";
      if(bytes)this.items.native.add("bytes");
      const iterable=bytes?"$bytes("+iter.code+")":iter.code;
      return {code:"for (const "+variable+" of "+iterable+") "+this.block(inner,body,unit),end:at+1};
    }
    let condition:string,prefix="";
    if(arg[0]==="let"){
      if(row[i]==="while"&&arg[1]==="Ok"&&arg[2]?.startsWith("(")&&arg[3]==="="){
        const and=arg.indexOf("&&",4),name=g.body(arg[2]);
        const input=this.expr(locals,arg.slice(4,and<0?undefined:and));
        if(name.length!==1||input.type.name!=="Result")throw SyntaxError("expected one Result binding");
        const id=this.bind(inner,name[0],input.type.args[0]);
        let condition="("+id+" = "+input.code+".value) !== undefined";
        if(and>=0){
          const guard=this.expr(inner,arg.slice(and+1));
          requireType(guard.type,ref("bool"));
          condition+=" && ("+guard.code+")";
        }
        return {code:braces(["let "+id+";","while ("+condition+") "+this.block(inner,body,unit)]),end:at+1};
      }
      if(row[i]!=="if"||arg[1]!=="Err"||!arg[2]?.startsWith("(")||g.body(arg[2]).length!==1||arg[3]!=="=")
        throw SyntaxError("expected if let Err");
      const input=this.expr(locals,arg.slice(4));
      if(input.type.name!=="Result")throw SyntaxError("expected Result");
      const id=this.bind(inner,g.body(arg[2])[0],input.type.args[1]);
      this.items.native.add("result");
      prefix="let "+id+" = $err("+input.code+");\n";
      condition=id+" !== null";
    }else{
      const test=this.expr(locals,arg);
      requireType(test.type,ref("bool"));
      condition=test.code;
    }
    let code=row[i]+" ("+condition+") "+this.block(inner,body,unit),end=at+1;
    if(row[i]==="if"&&row[end]==="else"){
      if(row[end+1]==="if"){
        const branch=this.branch(locals,row,end+1);
        code+=" else "+branch.code;
        end=branch.end;
      }else{
        code+=" else "+this.block(new Map(locals),g.body(row[end+1]),unit);
        end+=2;
      }
    }
    return {code:prefix?braces([prefix+code]):code,end};
  }
  private match(locals:Locals,row:Row,i:number,result:Ref){
    const g=this.items.g,at=row.findIndex((t,k)=>k>i&&t.startsWith("{"));
    if(at<0)throw SyntaxError("expected match block");
    const input=this.expr(locals,row.slice(i+1,at));
    const arms=matchArms(g,g.body(row[at])),out:Row=[];
    if(input.type.name==="Result"){
      if(arms.length!==2||arms[0].pattern[0]===arms[1].pattern[0])throw SyntaxError("expected Ok and Err arms");
      const tmp="$"+this.counter++;
      out.push("const "+tmp+" = "+input.code+";");
      for(const arm of arms){
        const [variant,pattern]=arm.pattern;
        if((variant!=="Ok"&&variant!=="Err")||arm.pattern.length!==2||g.body(pattern).length!==1)throw SyntaxError("expected Result pattern");
        const success=variant==="Ok",child=new Map(locals),name=this.bind(child,g.body(pattern)[0],input.type.args[success?0:1]);
        const branch=arm===arms[0]?"if ("+tmp+(success?".is_ok()":".is_err()")+")":"else";
        const binding="let "+name+" = "+tmp+(success?".value!;":".error!;");
        out.push(branch+" "+this.block(child,arm.body,unit,[binding]));
      }
      return {code:braces(out),end:at+1};
    }
    if(arms.at(-1)?.pattern.join("")!=="_")throw SyntaxError("expected fallback match arm");
    if(input.type.name==="char"){
      const returning=result.name!=="void"&&at+1===row.length;
      const ch=identifierToken(input.code)?input.code:"$"+this.counter++;
      if(ch!==input.code)out.push("const "+ch+" = "+input.code+";");
      for(const arm of arms){
        const fallback=arm.pattern[0]==="_";
        if(fallback&&arm!==arms.at(-1))throw SyntaxError("expected final fallback");
        const test=fallback?"":charRanges(arm.pattern).map(range=>{
          const quote=(s:string)=>s==="'"||s.includes("\\")||s<" "?JSON.stringify(s):"'"+s+"'";
          return range.low===range.high?ch+" === "+quote(range.low):
            "$inRange("+ch+", "+quote(range.low)+", "+quote(range.high)+(range.inclusive?"":", false")+")";
        }).join(" || ");
        const body=this.block(new Map(locals),arm.body,returning?result:unit);
        const branch=returning&&!arm.block?body.slice(1,-1).trim():body;
        out.push((arm!==arms[0]&&!returning?"else ":"")+(test?"if ("+test+") ":"")+branch);
      }
      return {code:out.join("\n"),end:at+1,returning};
    }
    if(arms.length===2&&arms[0].pattern[0]!=="_"){
      const pattern=this.expr(locals,arms[0].pattern);
      requireType(pattern.type,input.type);
      const yes=this.block(new Map(locals),arms[0].body,unit),no=this.block(new Map(locals),arms[1].body,unit);
      return {code:"if ("+input.code+" === "+pattern.code+") "+yes+" else "+no,end:at+1};
    }
    for(const arm of arms){
      let label="default";
      if(arm.pattern[0]!=="_"){
        const literal=this.expr(locals,arm.pattern);
        requireType(literal.type,input.type);
        label="case "+literal.code;
      }
      const code=this.block(new Map(locals),arm.body,unit);
      out.push(label+": "+(arm.block||arm.body.includes(";")?code:code.slice(1,-1).trim())+" break;");
    }
    return {code:"switch ("+input.code+") "+braces(out),end:at+1};
  }
  block(locals:Locals,row:Row,result:Ref,out:Row=[]):string{
    let returns=false;
    for(let i=0;i<row.length;){
      const head=row[i];
      if(head===";"){i++;continue;}
      if(head==="match"){
        const branch=this.match(locals,row,i,result);
        if(branch.returning)returns=true;
        i=branch.end;out.push(branch.code);continue;
      }
      if(head==="for"||head==="while"||head==="if"){
        const branch=this.branch(locals,row,i);
        i=branch.end;out.push(branch.code);continue;
      }
      const end=row.indexOf(";",i),stmt=row.slice(i,end<0?undefined:end);
      if(head==="let")this.letStatement(locals,stmt,out,row,end);
      else if(["+=","-=","="].includes(stmt[1])||stmt[1]==="."&&["+=","-=","="].includes(stmt[3])){
        const op=stmt[1]==="."?3:1;
        const local=this.expr(locals,stmt.slice(0,op));
        if(!local.mutable||stmt[op]!=="="&&!numeric(local.type)&&local.type.name!=="f64")throw SyntaxError("E0384 expected mutable binding");
        const rhs=this.expr(locals,stmt.slice(op+1),local.type);
        requireType(rhs.type,local.type);
        out.push(local.code+" "+stmt[op]+" "+rhs.code+";");
      }else if((head==="assert_eq"||head==="assert")&&stmt[1]==="!"&&stmt.length===3){
        const args=parts(this.items.g.body(stmt[2]),true).map(p=>this.expr(locals,p,head==="assert"?ref("bool"):undefined));
        if(args.length!==(head==="assert"?1:2))throw SyntaxError("wrong assertion arity");
        requireType(args[0].type,head==="assert"?ref("bool"):args[1].type);
        this.items.native.add("assert");
        out.push(head+"("+args.map(a=>a.code).join(", ")+");");
      }else if((head==="break"||head==="continue")&&stmt.length===1)out.push(head+";");
      else if(head==="return"&&stmt.length===1){
        requireType(unit,this.fn.result);
        returns=true;out.push("return;");
      }else{
        const expr=this.expr(locals,head==="return"?stmt.slice(1):stmt);
        const returning=head==="return"||result.name!=="void"&&(end<0||expr.type.name==="never");
        if(returning){
          requireType(expr.type,head==="return"?this.fn.result:result);
          returns=true;
        }
        out.push((returning?"return ":"")+expr.code+";");
      }
      i=end<0?row.length:end+1;
    }
    if(!returns&&result.name!=="void")throw SyntaxError("missing return value");
    return braces(out);
  }
  render():string{
    const {item,params,owner,async,result}=this.fn,locals:Locals=new Map();
    if(this.fn.receiver)locals.set("self",value(owner,"self",this.fn.receiver.mutable));
    const args=params.map(p=>this.bind(locals,p.name,p.type,p.mutable)+": "+tsType(p.type));
    const type=tsType(result),generic=this.fn.bound?"<"+this.fn.bound+" extends number>":"";
    const signature=(owner?this.fn.receiver?"":"static ":item.vis==="pub"?"export ":"")+(async?"async ":"")+
      (owner?methodName(item):"function "+item.name)+generic+"("+args.join(", ")+")"+
      (result.name==="void"?"":": "+(async?"Promise<"+type+">":type));
    const prefix=this.fn.receiver?["const self = this;"]:[];
    if(this.fn.nested)for(const fn of this.fn.nested.values())prefix.push(new TextFunction(this.items,fn).render());
    return signature+" "+this.block(locals,item.body,result,prefix);
  }
}
function render(items:TextItems,embedded=false){
  effects(items);
  const output=[...items.imports];
  for(const item of items.items){
    if(item.kind==="fn")output.push(new TextFunction(items,items.signatures.get(item.name)!).render());
    else if(item.kind==="struct"){
      const fields=[...items.fields.get(item.name)!].map(([k,t])=>k+"!: "+tsType(t)+";");
      const methods=item.methods.map(m=>new TextFunction(items,items.signatures.get(item.name+"::"+methodName(m))!).render());
      output.push((item.vis==="pub"?"export ":"")+"class "+item.name+" "+braces([...fields,...methods]));
    }
  }
  const entry=items.signatures.get("main");
  for(const group of items.tests){
    if(!group.name){
      for(const item of group.items){
        try{
          output.push(new TextFunction(items,{item,params:[],owner:"",result:unit,async:false,calls:new Set()}).render());
        }catch(error){
          if(!(error instanceof SyntaxError)||!entry)throw error;
          output.push("// #[test] "+item.name+" omitted from the binary");
        }
      }
      continue;
    }
    const fns=group.items.map(item=>new TextFunction(items,{item,params:[],owner:"",result:unit,async:false,calls:new Set(),inputs:group.inputs}).render());
    const header=group.inputs?.signatures.size?group.inputs.header(group.name):
      embedded||entry?"function "+group.name+"()":"if (import.meta.main)";
    output.push(header+" "+braces([...fns,...group.items.map(t=>t.name+"();")]));
  }
  if(entry){
    const result=entry.result.name==="Result"&&entry.result.args[0].name==="void";
    if(entry.params.length||entry.result.name!=="void"&&!result)throw SyntaxError("unsupported main signature");
    output.push(result?"await $main(main);":(entry.async?"await ":"")+"main();");
  }
  return output.join("\n\n")+"\n";
}
function prelude(native:Set<string>){
  return [native.has("env")?filePrelude:native.has("file")||native.has("result")||native.has("reader")?ioPrelude:"",linesPrelude,
    native.has("alloc")?allocPrelude:"",native.has("reader")?readerPrelude:"",
    native.has("bytes")?bytesPrelude:"",native.has("assert")?assertPrelude:"",
    native.has("path")?pathPrelude:"",native.has("slice")?strPrelude:"",
    native.has("deque")?dequePrelude:"",native.has("debug")&&!native.has("env")?debugPrelude:"",
    native.has("parseFloat")?parseFloatPrelude:"",native.has("float")?floatPrelude:"",
    native.has("result")?resultPrelude:"",native.has("print")?printPrelude:"",
    native.has("write")?writePrelude:"",
    native.has("whitespace")?whitespacePrelude:""].filter(Boolean).join("\n\n")+"\n\n";
}

export type LibrarySource={name:string;source:string;spec?:string};
export function textModules(units:ToolUnit[],cfg:ReadonlySet<string>,specifier?:(file:string,dep:string)=>string){
  const output=new Map<string,string>(),peers=new Map<string,Peer&{file:string}>();
  const shared=new Set<string>(),blocks:Row=[];
  for(const unit of units){
    const items=textItems(unit.source,cfg),bindings=new Map<string,Peer>();
    for(const [name,id] of unit.imports){
      const peer=peers.get(id);
      if(!peer)throw SyntaxError("unresolved module "+id);
      bindings.set(name,{...peer,spec:specifier?.(unit.file,peer.file)});
    }
    items.link(undefined,bindings);
    const entry=unit.id==="crate",body=render(items,!entry),name="$module"+peers.size;
    peers.set(unit.id,{name,items,file:unit.file});
    if(specifier)output.set(unit.file,prelude(items.native)+body);
    else{
      for(const feature of items.native)shared.add(feature);
      if(!entry)blocks.push("namespace "+name+" {\n"+indent(body.trimEnd())+"\n}\n\n");
      else output.set(unit.file,prelude(shared)+blocks.join("")+body);
    }
  }
  return output;
}
export function textProgram(source:string,cfg:ReadonlySet<string>,library?:(name:string)=>LibrarySource|undefined){
  const items=textItems(source,cfg);
  let peer:Peer|undefined;
  const foreign=items.uses.find(u=>!["std","","alloc","core"].includes(u.path[0]));
  if(foreign&&library){
    const sibling=library(foreign.path[0]);
    if(sibling){
      const lib=textItems(sibling.source,cfg);
      lib.link();
      if(lib.functions.has("main"))throw SyntaxError("unexpected library main");
      if(sibling.spec)effects(lib);
      peer={items:lib,name:sibling.name,spec:sibling.spec};
    }
  }
  items.link(peer);
  const prefix=peer&&!peer.spec?"namespace "+peer.name+" {\n"+indent(render(peer.items,true).trimEnd())+"\n}\n\n":"";
  const code=render(items);
  if(prefix)for(const part of peer!.items.native)items.native.add(part);
  return prelude(items.native)+prefix+code;
}
