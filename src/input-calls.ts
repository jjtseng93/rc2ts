// Lower both function and method bodies against the same typed operations.
// Do not create a provider from an unknown call or guess an output type
// from how a value happens to be used.
import {type Row,parts} from "./item-syntax";
import type {RecordScope} from "./record-index";
import {equal,type Type} from "./receiver-types";
import {memberName,typeName} from "./record-fields";
import {indent} from "./record-code";
import {MethodSyntax} from "./method-syntax";
import {type Vars} from "./input-shapes";
import {lookupOperation,readField} from "./input-operations";
import {type InputContracts} from "./input-contracts";

type Value={ts:string;type:Type;mutable:boolean};
export class InputCalls{
  private locals=new Map<string,Value>();
  constructor(private scope:RecordScope,private vars:Vars,private contracts:InputContracts){}
  bind(key:string,type:Type,mutable=false){
    typeName(key);
    if(this.locals.has(key)||["this","super","constructor","__proto__"].includes(key))
      throw SyntaxError("invalid input binding "+key);
    this.locals.set(key,{ts:key,type,mutable:mutable||type.borrow==="mut"});
  }
  private access(c:MethodSyntax,value:Value):Value{
    const key=memberName(c.take()),target=value.ts+"."+key;
    if(c.peek()!=="("){
      const field=readField(this.scope,value.type,key,this.vars);
      this.contracts.field(field);
      return {ts:target,type:field.actual,mutable:value.mutable&&field.actual.borrow!=="shared"};
    }
    const call=lookupOperation(this.scope,value.type,key,this.vars);
    if(call.fn.receiver==="mut"&&!value.mutable)throw SyntaxError("expected a mutable receiver "+key);
    const list=c.group("("),args=parts(list,true);
    if(args.length!==call.args.length||args.some(a=>!a.length))throw SyntaxError("wrong argument count for "+key);
    const values=args.map((row,i)=>{
      const arg=new MethodSyntax(row),actual=this.value(arg);
      arg.done();
      if(!equal(call.args[i],actual.type))
        throw SyntaxError("wrong argument "+(i+1)+" to "+key);
      return actual.ts;
    });
    const text=list.at(-1)===","?"\n"+values.map(v=>indent(v+",")).join("\n")+"\n":values.join(", ");
    this.contracts.operation(call);
    return {ts:target+"("+text+")",type:call.result,mutable:call.result.borrow==="mut"};
  }
  private value(c:MethodSyntax):Value{
    const borrowed=c.accept("&"),mutable=borrowed&&c.accept("mut");
    const first=c.take(),local=this.locals.get(first);
    if(!local)throw SyntaxError("unknown input "+first);
    let value=local;
    while(c.accept("."))value=this.access(c,value);
    if(!borrowed)return value;
    if(value.type.borrow||mutable&&!value.mutable)throw SyntaxError("invalid reference "+first);
    return {...value,type:{...value.type,borrow:mutable?"mut":"shared"},mutable};
  }
  body(row:Row,returns:Type){
    const c=new MethodSyntax(row),lines:string[]=[];
    let found=false;
    while(c.peek()!==undefined){
      if(c.accept("let")){
        const mutable=c.accept("mut"),local=typeName(c.take());
        c.need("=");
        const expr=this.value(c);
        c.need(";");
        this.bind(local,expr.type,mutable);
        lines.push("let "+local+" = "+expr.ts+";");
        continue;
      }
      const explicit=c.accept("return"),value=this.value(c);
      if(c.accept(";")&&!explicit){
        lines.push(value.ts+";");
        continue;
      }
      c.done();
      if(!equal(returns,value.type))throw SyntaxError("incorrect input method result");
      lines.push((explicit||returns.name!=="()"?"return ":"")+value.ts+";");
      found=true;
    }
    if(!found&&returns.name!=="()")throw SyntaxError("missing tail value");
    return lines.join("\n");
  }
}
