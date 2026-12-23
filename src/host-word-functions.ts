// Standalone numeric functions and their borrowed byte inputs share the
// checked integer domain and named intrinsic imports of block macros.
import {close,functionHeader,parameter,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {recordItems} from "./record-functions";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {decodeRustBytes} from "./unescape";
import {bits,integer,width,WordBindings,WordBody,type Term} from "./host-word-expr";

type Fn={params:Term[];result:Term};
class Functions extends WordBindings{
  readonly functions=new Map<string,Fn>();
  readonly aliases=new Map<string,Term>();
  type(row:Row):Term{
    if(!row.length)return {kind:"unit",type:"()",code:"void"};
    if(row.join(" ")==="& [ u8 ]"&&this.scope.primitive("u8"))
      return {kind:"slice",type:"u8",code:this.use("ByteSlice")};
    if(row.length===1){
      const alias=this.aliases.get(row[0]);
      if(alias)return alias;
      if(integer.test(row[0]))return {kind:"integer",type:row[0],code:this.primitive(row[0])};
    }
    throw SyntaxError("unsupported numeric type");
  }
  declare(name:string){
    if(this.imports.has(name)||this.reserved.has(name)&&name!=="main"||this.functions.has(name)||integer.test(name))
      throw SyntaxError("conflicting numeric declaration");
    this.reserved.add(name);
  }
}

function argument(value:Term,type:Term){
  if(type.kind==="integer")return width(value,type.type).code;
  if(value.kind!==type.kind||value.type!==type.type)throw SyntaxError("argument type mismatch");
  return value.code;
}

function bytesLiteral(token:string){
  if(token.startsWith('b"')&&token.endsWith('"'))return decodeRustBytes(token.slice(2,-1));
  if(token.startsWith("br")){
    const raw=stringToken(token.slice(1));
    if(raw!==undefined&&!/[^\x00-\x7f]/.test(raw))return raw;
  }
  throw SyntaxError("expected an ASCII byte string");
}

class FunctionBody extends WordBody{
  private unsafeCalls=0;
  constructor(readonly fns:Functions,locals:Map<string,Term>){super(fns,locals);}
  private compare(row:Row,unsafe:boolean){
    for(const level of [["||"],["&&"],["<",">","==","!="]]){
      let split=-1;
      for(let i=0;i<row.length;i++){
        if(["(","{","["].includes(row[i]))i=groupEnd(row,i)-1;
        else if(row[i]==="<"&&row[i-1]==="::")i=close(row,i);
        else if(row[i]===">"&&row[i+1]===">")i++;
        else if(level.includes(row[i])){
          if(split!==-1&&level[0]==="<")throw SyntaxError("chained numeric comparison");
          split=i;
        }
      }
      if(split<0)continue;
      let op=row[split],right=split+1;
      if((op==="<"||op===">")&&row[right]==="="){op+="=";right++;}
      const a=this.expr(row.slice(0,split),unsafe),b=this.expr(row.slice(right),unsafe);
      if(op==="&&"||op==="||"){
        if(a.kind!=="bool"||b.kind!=="bool")throw SyntaxError("expected predicates");
      }else{
        const type=a.type||b.type||"i32";
        width(a,type);width(b,type);
        if(op==="=="||op==="!=")op+="=";
      }
      return a.code+" "+op+" "+b.code;
    }
  }
  protected expr(row:Row,unsafe=false,expected?:Term):Term{
    if(!row.length)throw SyntaxError("empty numeric expression");
    const key=row[0],local=this.locals.get(key),id=this.env.imports.get(key);
    if(!unsafe&&key==="unsafe"&&row[1]==="{"&&groupEnd(row,1)===row.length){
      const before=this.unsafeCalls,value=this.expr(row.slice(2,-1),true,expected);
      if(before===this.unsafeCalls)throw SyntaxError("unverified unsafe block");
      return value;
    }
    const test=this.compare(row,unsafe);
    if(test)return {kind:"bool",type:"bool",code:test};
    if(row.length===5&&row[1]==="."&&row[3]==="("&&row[4]===")"){
      if(row[2]==="as_slice"&&key.startsWith("b"))
        return {kind:"slice",type:"u8",code:this.env.use("bytes")+"("+JSON.stringify(bytesLiteral(key))+").as_slice()"};
      if(local?.kind==="slice"&&(row[2]==="len"||row[2]==="as_ptr")){
        const code=this.env.use("ByteSlice")+"."+row[2]+"("+local.code+")";
        return row[2]==="len"?{kind:"integer",type:"usize",code}:{kind:"byte_ptr",type:"u8",code};
      }
    }
    if(!local&&row[1]==="("&&groupEnd(row,1)===row.length){
      const args=parts(row.slice(2,-1),true),fn=this.fns.functions.get(key);
      if(fn&&args.length===fn.params.length){
        const values=args.map((arg,i)=>argument(this.expr(arg,unsafe),fn.params[i]));
        return {...fn.result,code:key+"("+values.join(", ")+")"};
      }
      if(unsafe&&id==="compare_bytes"&&args.length===3){
        const [left,right,n]=args.map(arg=>this.expr(arg,true));
        if(left.kind!=="byte_ptr"||right.kind!=="byte_ptr")throw SyntaxError("expected borrowed byte pointers");
        const call=this.env.use(id,key)+"("+[left.code,right.code,width(n,"usize").code].join(", ")+")";
        this.unsafeCalls++;
        return {kind:"integer",type:"i32",code:call};
      }
    }
    if(unsafe&&!local){
      let name="";
      if(id==="transmute")name=this.env.use(id,key);
      else if(row[1]==="::"&&row[3]==="::"&&row[4]==="transmute"){
        const resolved=this.env.scope.find([key,row[2],row[4]])?.external;
        if(!resolved||!/^(?:std|core)::(?:mem|intrinsics)::transmute$/.test(resolved))
          throw SyntaxError("unexpected transmute path");
        name=this.env.use("transmute");
        row=row.slice(4);
      }
      if(name&&row[1]==="::"&&row[2]==="<"){
        const end=close(row,2),types=parts(row.slice(3,end));
        if(types.length!==2||row[end+1]!=="("||groupEnd(row,end+1)!==row.length)
          throw SyntaxError("expected integer transmute");
        const [src,dest]=types.map(t=>this.fns.type(t));
        if(src.kind!=="integer"||dest.kind!=="integer"||bits(src.type)!==bits(dest.type))
          throw SyntaxError("unequal transmute widths");
        const input=argument(this.expr(row.slice(end+2,-1),true),src);
        const code=name+"<"+src.code+", "+dest.code+">("+input+", "+this.env.primitive(dest.type)+")";
        this.unsafeCalls++;
        return {...dest,code};
      }
    }
    return super.expr(row,unsafe,expected);
  }
  statement(row:Row){
    if(row[0]==="let"&&row[2]==="="){
      const name=typeName(row[1]),previous=this.locals.get(name),id=previous?"$"+previous.code:name;
      if(this.env.imports.has(name)||this.env.reserved.has(name))throw SyntaxError("shadowed numeric declaration");
      let value=this.expr(row.slice(3));
      if(value.kind==="integer"&&!value.type)value=width(value,"i32");
      if(!["integer","slice","bool"].includes(value.kind))throw SyntaxError("invalid numeric binding");
      this.locals.set(name,{...value,code:id});
      return "let "+id+" = "+value.code+";";
    }
    if(row[0]==="assert"&&row[1]==="!"&&row[2]==="("&&groupEnd(row,2)===row.length&&
       this.env.scope.prelude("assert")&&!this.env.scope.macro(["assert"])){
      const test=this.expr(row.slice(3,-1));
      if(test.kind!=="bool")throw SyntaxError("invalid assertion");
      return this.env.use("assert")+"("+test.code+");";
    }
    return super.statement(row);
  }
  body(row:Row,result:Term){
    const code:Row=[];
    let returned=false;
    for(let i=0;i<row.length;){
      if(row[i].startsWith("//")){code.push(row[i++]);continue;}
      if(returned)throw SyntaxError("unreachable numeric code");
      let end=i;
      while(end<row.length&&row[end]!==";")end=["(","[","{"].includes(row[end])?groupEnd(row,end):end+1;
      const stmt=row.slice(i,end).filter(t=>{if(!t.startsWith("//"))return true;code.push(t);return false;});
      if(stmt[0]==="return"||end===row.length){
        const expr=this.expr(stmt[0]==="return"?stmt.slice(1):stmt);
        code.push("return "+argument(expr,result)+";");
        returned=true;
      }else code.push(this.statement(stmt));
      i=end+1;
    }
    if(!returned&&result.kind!=="unit")throw SyntaxError("missing numeric result");
    for(const name of this.locals.keys())if(this.env.imports.has(name))throw SyntaxError("shadowed numeric import");
    return "{\n"+indent(code.join("\n"))+"\n}";
  }
}

export function wordFunctions(tokens:Row,index:RecordIndex,cfg:ReadonlySet<string>){
  const module=recordItems(tokens);
  if(!module||module.items.some(item=>item.vis))return;
  const env=new Functions(index.scope,cfg,module.uses);
  const output=module.items.map(({row,start,comments})=>{
    if(row[start]==="type"&&row[start+2]==="="&&row.at(-1)===";"){
      const name=typeName(row[start+1]),type=env.type(row.slice(start+3,-1));
      if(name==="main"||type.kind!=="integer")throw SyntaxError("expected integer alias");
      env.declare(name);
      env.aliases.set(name,{...type,code:name});
      return ()=>[...comments,"type "+name+" = "+type.code+";"].join("\n");
    }
    const fn=functionHeader(row,start);
    if(!fn||fn.generics.length||fn.predicates.length)throw SyntaxError("unsupported numeric declaration");
    const name=typeName(fn.name),locals=new Map<string,Term>();
    env.declare(name);
    const params=fn.params.map(p=>{
      const arg=parameter(p);
      if(!arg||arg.mutable)throw SyntaxError("expected immutable numeric argument");
      const key=typeName(arg.name),type=env.type(arg.type);
      if(locals.has(key)||env.reserved.has(key)||env.imports.has(key))throw SyntaxError("conflicting numeric argument");
      locals.set(key,{...type,code:key});
      return type;
    });
    const result=env.type(fn.result),inputs=[...locals.keys()].map((key,i)=>key+": "+params[i].code);
    if(name==="main"&&(inputs.length||result.kind!=="unit"))throw SyntaxError("invalid numeric entry");
    env.functions.set(name,{params,result});
    const suffix=result.kind==="unit"?"":": "+result.code;
    return ()=>{
      const body=new FunctionBody(env,locals).body(row.slice(fn.body+1,-1),result);
      return [...comments,"function "+name+"("+inputs.join(", ")+")"+suffix+" "+body].join("\n");
    };
  });
  if(!env.functions.has("main"))return;
  const code=output.map(render=>render());
  if(env.imports.size!==env.used.size)return;
  const names=[...env.imports].map(([key,id])=>id+(key===id?"":" as "+key));
  return [...module.header,'import { '+names.join(", ")+' } from "@rc2ts/host";',"",code.join("\n\n"),...module.footer,"","main();",""].join("\n");
}
