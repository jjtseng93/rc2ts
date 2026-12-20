// Typed expressions used inside fallible record constructors. Resolve
// inherent methods in the defining Rust module, even for private fields.
import {functionHeader,parts,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {indent,type Expression} from "./record-code";
import {memberName,pathAt} from "./record-fields";
import {RecordFunctions,signature,type FunctionItem} from "./record-functions";
import {attributes} from "./record-index";
import {builtin,ref,sameType,underlying,type Ref,type Definition,type RecordSchema} from "./record-schema";
import {groupEnd,tsName} from "./rust";

export type RecordCalls={
  classes?:ReadonlyMap<string,ReadonlySet<string>>;
  method:(type:Definition,name:string)=>FunctionItem;
  constant:(type:Definition,name:string)=>Ref;
};

function operator(row:Row,ops:string[]){
  for(let i=0;i<row.length;i++){
    if(ops.includes(row[i]))return i;
    if(["(","[","{"].includes(row[i]))i=groupEnd(row,i)-1;
  }
  return -1;
}

export class ResultBody extends RecordFunctions{
  // NonZero<u64>::trailing_zeros returns 0..=63. Keep the proof on
  // that value; a general u32 cannot be used as an unchecked u8.
  private counts=new Set<Ref>();
  constructor(schema:RecordSchema,env:ReadonlyMap<string,string>,readonly fn:FunctionItem,
      readonly calls:RecordCalls,owner?:Definition){
    super(schema,fn.scope,env,owner);
  }
  body(row:Row,result?:Ref):string{
    if(!result)return super.body(row);
    const lines:string[]=[],helpers:FunctionItem[]=[];
    let i=0;
    while(i<row.length){
      const {attrs,end}=attributes(row,i);
      const at=end+(row[end]==="const"?1:0);
      if(row[at]!=="fn")break;
      if(!attrs.every(a=>metadataAttribute(a)))throw SyntaxError("unsupported nested helper attribute");
      const h=functionHeader(row,at);
      if(!h)throw SyntaxError("invalid nested function");
      const next=groupEnd(row,h.body);
      const fn=signature(this.schema,this.scope,row.slice(i,next),at-i,"");
      if(this.functions.has(fn.name)||this.locals.has(fn.name))throw SyntaxError("duplicate helper "+fn.name);
      this.functions.set(fn.name,fn);
      helpers.push(fn);
      i=next;
    }
    for(const helper of helpers){
      const child=new ResultBody(this.schema,this.env,helper,this.calls);
      child.imports=this.imports;
      child.functions=this.functions;
      lines.push(child.emit(helper));
    }
    const body=row.slice(i);
    lines.push(body.includes("?")?this.propagate(body,result):super.body(body,result));
    return lines.join("\n");
  }
  // In a single-argument tail call, ok_or(error)? evaluates both operands
  // once in order. On None the outer callee and the suffix must not run.
  private propagate(row:Row,result:Ref){
    const outer=pathAt(row);
    if(result.name!=="Result"||result.def||row[outer.end]!=="("||groupEnd(row,outer.end)!==row.length)
      throw SyntaxError("unsupported propagation context");
    const args=parts(row.slice(outer.end+1,-1),true);
    if(args.length!==1||row.filter(t=>t==="?").length!==1||this.locals.has(outer.path[0]))
      throw SyntaxError("expected direct tail call for propagation");
    const arg=args[0],q=operator(arg,["?"]),i=arg.indexOf("ok_or");
    if(i<=1||arg[i-1]!=="."||arg[i+1]!=="("||groupEnd(arg,i+1)!==q)
      throw SyntaxError("expected an ok_or call");
    const value=this.expr(arg.slice(0,i-1)),t=underlying(value.type);
    const errors=parts(arg.slice(i+2,q-1),true);
    if(t.def||t.name!=="Option"||errors.length!==1||underlying(t.args[0]).name==="Option")
      throw SyntaxError("expected Option for propagation");
    const error=this.expr(errors[0],result.args[1]);
    let name="value";
    while(this.locals.has(name)||row.includes(name))name="_"+name;
    this.locals.set(name,{type:t.args[0],code:"$value"});
    const call=this.expr([...row.slice(0,outer.end+1),name,...arg.slice(q+1),")"],result);
    return ["const $value = "+value.code+";","const $error = "+error.code+";",
      "return $value === null ? "+this.use("Err",true)+"($error) : "+call.code+";"].join("\n");
  }
  statement(row:Row):string{
    if(row[0]==="return")return "return "+this.expr(row.slice(1),this.fn.result).code+";";
    if(row[0]!=="let"||row[1]!=="Some")return super.statement(row);
    const key=memberName(row[3]),at=operator(row,["else"]);
    if(row[2]!=="("||row[4]!==")"||row[5]!=="="||!this.scope.prelude("Some")||
        at<7||row[at+1]!=="{"||groupEnd(row,at+1)!==row.length||row[at+2]!=="return"||row.at(-2)!==";")
      throw SyntaxError("expected let Some with returning else");
    const value=this.expr(row.slice(6,at)),option=underlying(value.type);
    if(option.name!=="Option"||option.def||underlying(option.args[0]).name==="Option")
      throw SyntaxError("expected non-nested Option");
    const fail=this.statement(row.slice(at+2,-2));
    const prior=this.locals.get(key),code=prior?"$"+prior.code:tsName(key);
    this.locals.set(key,{code,type:option.args[0]});
    return "const "+code+" = "+value.code+";\nif ("+code+" === null) {\n"+indent(fail)+"\n}";
  }
  condition(row:Row):string{
    const op=operator(row,[">","<",">=","<="]);
    if(op<0)return super.condition(row);
    const left=this.expr(row.slice(0,op));
    if(!/^u(8|16|32|64)$/.test(left.type.name)||left.type.def)throw SyntaxError("expected unsigned comparison");
    return left.code+" "+row[op]+" "+this.expr(row.slice(op+1),left.type).code;
  }
  invoke(path:Row,args:Row[],call:boolean,expected?:Ref):Expression{
    const id=path.at(-1)!;
    if(call&&path.length===1&&expected?.name==="Result"&&!expected.def&&["Ok","Err"].includes(id)&&
        !this.locals.has(id)&&!this.functions.has(id)&&this.scope.prelude(id)&&args.length===1){
      const val=this.expr(args[0],expected.args[id==="Ok"?0:1]);
      // Keep a distinct success shape across nested fallible constructors.
      const call=id==="Ok"?"new "+this.use("OkValue",true):this.use(id,true);
      return {code:call+"("+val.code+")",type:expected};
    }
    if(call&&path.length>1){
      const prefix=path.slice(0,-1),b=this.receiver(prefix);
      if(id==="new"&&b&&builtin(b)==="NonZero"&&args.length===1){
        const val=this.expr(args[0],ref("u64"));
        const input=this.calls.classes?this.use("u64",true)+".check("+val.code+")":val.code;
        return {type:ref("Option",[ref("NonZero",[val.type])]),
          code:this.use("NonZero",true,undefined,prefix.at(-1)!)+".new("+input+")"};
      }
      if(b?.kind==="struct"&&b.owner===this.scope){
        const def=this.schema.include(b),fn=this.calls.method(def,id);
        if(!this.scope.accessible(fn.scope,fn.vis))throw SyntaxError("private member "+id);
        return this.call(fn,this.name(def,true,prefix.at(-1)!)+"."+tsName(id),args);
      }
    }
    return super.invoke(path,args,call,expected);
  }
  literal(def:Definition,name:string,body:Row){
    const value=super.literal(def,name,body);
    if(!this.calls.classes?.has(def.name))return value;
    if(!value.literal||def!==this.self)throw SyntaxError("expected a local class initializer");
    return {type:value.type,code:"new "+def.name+"("+value.literal+")",literal:undefined};
  }
  expr(row:Row,expected?:Ref):Expression{
    const value=this.checked(row,expected);
    if(!value)return super.expr(row,expected);
    if(expected&&!sameType(value.type,expected))throw SyntaxError("unexpected checked expression type");
    return value;
  }
  private checked(row:Row,expected?:Ref):Expression|undefined{
    const t=expected&&underlying(expected);
    if(t?.name==="u64"&&!t.def&&row.length===3&&row[1]==="/"){
      const left=this.expr([row[0]],t),right=this.expr([row[2]],t);
      return {type:t,code:"BigInt("+left.code+") / "+right.code};
    }
    if(t?.name==="u64"&&!t.def&&row.length===4&&row[1]==="<"&&row[2]==="<"){
      const left=this.expr([row[0]],t),count=this.expr([row[3]]);
      if(!this.counts.has(count.type)||!["0n","1n"].includes(left.code))throw SyntaxError("unproven u64 shift");
      return {type:t,code:"("+left.code+" << BigInt("+count.code+"))"};
    }
    if(row.length===3&&row[1]==="as"&&row[2]==="u8"&&this.scope.prelude("u8")){
      const value=this.expr([row[0]]);
      if(!this.counts.has(value.type))throw SyntaxError("unproven narrowing cast");
      return {type:ref("u8"),code:value.code+" as "+this.use("u8")};
    }
    const dot=operator(row,["."]);
    if(dot<1)return;
    if(row.length===dot+2&&row[1]==="::"){
      const {path,end}=pathAt(row);
      if(end!==dot)return;
      const def=this.binding(path.slice(0,-1)),id=path.at(-1)!;
      const type=this.calls.constant(def,id),field=type.def?.fields?.get(row[dot+1]);
      if(!field||!this.scope.accessible(def.owner,field.vis))throw SyntaxError("missing associated field");
      return {type:field.ref,code:this.name(def)+"."+id+"."+field.name};
    }
    let end=dot;
    while(row[end]==="."&&row[end+2]==="("){
      const close=groupEnd(row,end+2);
      if(close===row.length)break;
      end=close;
    }
    if(row[end]!=="."||row[end+2]!=="("||groupEnd(row,end+2)!==row.length)return;
    const method=memberName(row[end+1]),args=parts(row.slice(end+3,-1),true);
    if(method==="then_some"&&args.length===1&&t?.name==="Option"&&!t.def&&underlying(t.args[0]).name!=="Option"){
      const test=this.expr(row.slice(0,end),ref("bool")),value=this.expr(args[0],t.args[0]);
      return {type:t,code:this.use("then_some",true)+"("+test.code+", "+value.code+")"};
    }
    const local=this.locals.get(row[0]);
    if(end!==1||!local)return;
    if(method==="is_multiple_of"&&sameType(local.type,ref("u64"))&&args.length===1)
      return {type:ref("bool"),code:this.use("u64",true)+".is_multiple_of("+local.code+", "+this.expr(args[0],local.type).code+")"};
    if(!args.length&&sameType(local.type,ref("NonZero",[ref("u64")]))){
      if(method==="get")return {type:ref("u64"),code:local.code+".get()"};
      if(method==="trailing_zeros"){
        const count=ref("u32");
        this.counts.add(count);
        return {type:count,code:local.code+".trailing_zeros()"};
      }
    }
    const def=underlying(local.type).def;
    if(!def?.fields)return;
    const fn=this.calls.method(def,method);
    if(fn.params[0]?.name!=="self")throw SyntaxError("missing value receiver");
    if(this.calls.classes?.has(def.name)){
      if(fn.params.length!==1||args.length||!this.calls.classes.get(def.name)!.has(method))
        throw SyntaxError("unsupported class accessor "+method);
      return {type:fn.result,code:local.code+"."+tsName(method)+"()"};
    }
    return this.call(fn,this.name(def)+"."+tsName(method),[[row[0]],...args]);
  }
}
