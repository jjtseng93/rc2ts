import {InputContracts} from "./input-contracts";
import {lookupOperation} from "./input-operations";
import {InputPaths} from "./input-paths";
import {constrain,inputType,recordVars,sameBinding,substitutions,type Vars} from "./input-shapes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {decl,equal,formals,method,ty,type Type} from "./receiver-types";
import {indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {declaration,type RecordBinding,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import type {Use} from "./use";

type Value={ts:string;type:Type};
const comment=(s:string)=>s.startsWith("//");

function usize(row:Row){
  if(row.length!==1||!/^(?:0|[1-9][0-9]*)$/.test(row[0])||!Number.isSafeInteger(Number(row[0])))
    throw SyntaxError("expected a non-negative vector index");
  return row[0];
}

// Calls on a shared vector view. Option.map must stay lazy. A method
// invoked on a supplied record is resolved in its own implementation.
class Expressions{
  locals=new Map<string,Type>();
  runtime=new Set<string>(["Vec"]);
  readonly elements=new Map<RecordBinding,string>();
  private callbacks=new Map<string,string>();
  private pending:string[]=[];
  constructor(readonly ctx:RecordIndex,readonly vars:Vars,readonly contracts:InputContracts){}
  private mapper(type:Type,body:string,parameter:string,row:Row){
    if(!type.binding||type.borrow!=="shared")throw SyntaxError("expected a borrowed slice element");
    const annotation=this.elements.get(type.binding);
    if(!annotation)throw SyntaxError("unverified mapper argument");
    const value="("+parameter+": "+annotation+") => "+body;
    let name=this.callbacks.get(value);
    if(!name){
      const call=shape(row,"@receiver.@method(@argument)");
      name="$"+(call?.argument===parameter?call.method:"map");
      while(this.locals.has(name.slice(1))||[...this.callbacks.values()].includes(name))name+="_";
      this.callbacks.set(value,name);
      this.pending.push("const "+name+" = "+value+";");
    }
    return name;
  }
  bind(name:string,value:Type){
    if(this.locals.has(name)||name==="Vec"||name==="usize")throw SyntaxError("shadowed vector input "+name);
    this.locals.set(typeName(name),value);
  }
  value(row:Row){
    const c=new MethodSyntax(row),result=this.chain(c);
    c.done();
    return result;
  }
  chain(c:MethodSyntax):Value{
    const root=c.take(),input=this.locals.get(root);
    if(!input)throw SyntaxError("unknown vector input "+root);
    let ts=root,t=input;
    while(c.accept(".")){
      const key=memberName(c.take()),args=c.group("(");
      if(t.binding){
        const values=parts(args,true).map(arg=>this.value(arg));
        const op=lookupOperation(this.ctx.scope,t,key,this.vars,values.map(v=>v.type),this.contracts.view);
        if(op.fn.receiver!=="shared"||op.args.length!==values.length||op.args.some((a,i)=>!equal(a,values[i].type)))
          throw SyntaxError("expected a shared input operation "+key);
        this.contracts.operation(op);
        ts+="."+key+"("+values.map(v=>v.ts).join(", ")+")";
        t=op.result;
      }else if(t.name==="Vec"&&key==="get"){
        ts+=".get("+usize(args)+")";
        t=ty("Option",[{...t.args[0],borrow:"shared"}]);
      }else if(t.name==="Vec"&&key==="len"&&!args.length){
        ts+=".len()";
        t=ty("usize");
      }else if(t.name==="usize"&&key==="saturating_sub"){
        this.runtime.add("usize");
        ts="usize.saturating_sub("+ts+", "+usize(args)+")";
      }else if(t.name==="Option"&&key==="unwrap"&&!args.length){
        ts+=".unwrap()";
        t=t.args[0];
      }else if(t.name==="Option"&&key==="map"&&args[0]==="|"&&args[2]==="|"){
        const name=memberName(args[1]);
        this.bind(name,t.args[0]);
        const call=this.value(args.slice(3));
        this.locals.delete(name);
        if(!equal(call.type,ty("string")))throw SyntaxError("expected a String map result");
        // A single callable identity for repeated closures also gives
        // Bun AOT one target for the mapper without evaluating it early.
        ts+=".map("+this.mapper(t.args[0],call.ts,name,args.slice(3))+")";
        t=ty("Option",[call.type]);
      }else if(t.name==="Option"&&key==="unwrap_or_default"&&!args.length&&equal(t.args[0],ty("string"))){
        ts+=".unwrap_or_default()";
        t=t.args[0];
      }else throw SyntaxError("unsupported operation "+t.name+"."+key);
    }
    return {ts,type:t};
  }
  body(row:Row,fields:Map<string,string>){
    const c=new MethodSyntax(row),lines:string[]=[];
    while(c.peek()==="let"||comment(c.peek()??"")){
      if(comment(c.peek())){lines.push(c.take());continue;}
      c.need("let");
      const id=typeName(c.take());
      c.need("=");
      const value=this.chain(c);
      c.need(";");
      this.bind(id,value.type);
      lines.push(...this.pending.splice(0),"const "+id+" = "+value.ts+";");
    }
    c.need("Self");
    const content=c.group("{");
    c.done();
    const entries=parts(content,true);
    const {fields:values,base}=recordInitializer(content.filter(t=>!comment(t)),fields.keys());
    if(base)throw SyntaxError("unexpected vector update base");
    const position=lines.length;
    lines.push("return {");
    for(const [i,field] of values.entries()){
      const {ts,type}=this.value(field.value),expected=fields.get(field.key)!;
      const matches=type.binding?sameBinding(this.ctx.scope.find([expected]),type.binding):type.name===expected;
      if(!matches||type.args.length||type.borrow)throw SyntaxError("incorrect field "+field.key);
      lines.push(...entries[i].filter(comment).map(indent),indent((field.shorthand?"":memberName(field.key)+": ")+ts+","));
    }
    if(entries.length>values.length)lines.push(...entries.at(-1)!.filter(comment).map(indent));
    lines.splice(position,0,...this.pending.splice(0));
    lines.push("};");
    return lines;
  }
}

function recordElement(t:Type){
  const b=t.binding;
  if(!b||t.borrow)return false;
  if(b.kind==="struct")return true;
  if(b.kind!=="type")return false;
  // An alias to Option cannot be represented with a null sentinel twice.
  const {row}=decl(b),{end}=formals(b);
  if(row[end]!=="="||row.at(-1)!==";")return false;
  const target=inputType(b.owner,row.slice(end+1,-1),recordVars(b).vars);
  return target.binding?.kind==="struct"&&!target.borrow;
}

export function vectorRecord(tokens:Row,start:number,name:string,fields:Map<string,string>,ctx:RecordIndex,uses:Use[]){
  const open=start+1;
  if(tokens[open]!=="{"||tokens.slice(open+1,open+5).join(" ")!=="pub fn new <")return;
  const end=groupEnd(tokens,open);
  const fn=method(declaration(tokens.slice(open+1,end-1)));
  if(!fn?.body||fn.receiver||fn.result.join(" ")!=="Self"||fn.generics.some(p=>p[0]!=="'")||
      !fn.params.some(p=>p.type[0]==="Vec"))return;
  const scope=ctx.scope;
  if(!scope.prelude("Vec")||!scope.primitive("usize"))throw SyntaxError("unresolved vector prelude");
  const vars=constrain(scope,fn.generics,fn.predicates);
  const contracts=new InputContracts(ctx),expressions=new Expressions(ctx,vars,contracts);
  const selected=new Set<string>(),initializers:string[]=[];
  const params=fn.params.map(p=>{
    if(p.type[0]==="Vec"){
      const g=parametersAt(p.type,1);
      if(g.params.length!==1||g.end!==p.type.length)throw SyntaxError("invalid vector element");
      const row=g.params[0],item=inputType(scope,row,vars);
      if(!item.binding||!recordElement(item))
        throw SyntaxError("expected a non-null vector input");
      expressions.bind(p.name,ty("Vec",[item]));
      contracts.observe(item,vars);
      selected.add(row[0]);
      initializers.push("const "+p.name+" = Vec.as_slice($"+p.name+");");
      const binding=item.binding;
      return (paths:InputPaths)=>{
        const type=paths.type(row,item);
        expressions.elements.set(binding,type);
        return "$"+p.name+": Vec<"+type+">";
      };
    }
    const t=inputType(scope,p.type,vars);
    expressions.bind(p.name,t);
    if(t.borrow==="shared"&&t.binding){
      substitutions(t,vars);
      contracts.observe(t,vars);
      selected.add(p.type[1]);
      return (paths:InputPaths)=>p.name+": "+paths.type(p.type,t);
    }
    if(p.type.length!==1||fields.get(p.name)!==p.type[0]||!t.binding)throw SyntaxError("invalid record argument "+p.name);
    return ()=>p.name+": "+typeName(p.type[0]);
  });
  const paths=new InputPaths(ctx,[uses.filter(u=>selected.has(u.local))]);
  const args=params.map(f=>f(paths));
  const body=expressions.body(fn.body,fields);
  const header="static new"+contracts.generics(vars,paths.bound)+"("+args.join(", ")+"): "+name+" {";
  const lines=[header,...[...initializers,...body].map(indent),"}"];
  contracts.publish();
  const imports=paths.render().map(line=>line.replace(/^import /,"import type "));
  return {end,headerEnd:end-2-fn.body.length,selected,imports,runtime:expressions.runtime,
    code:["export abstract class "+name+" {",...lines.map(indent),"}"].join("\n")};
}
