// Checked adapters on input values. No arbitrary method is assumed to
// be a collection, and a borrowed slice never escapes as an owned Vec.
import {type Row,parts} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {type RecordScope} from "./record-index";
import {equal,ty,types,type Type} from "./receiver-types";
import {memberName,typeName} from "./record-fields";
import {sameBinding,type Vars} from "./input-shapes";
import {readField} from "./input-operations";
import {type InputContracts,supplied} from "./input-contracts";
import {type InputPaths} from "./input-paths";
import {byValue,indexAlias,recordKeys} from "./host-inputs";

export type Value={ts:string;type:Type;mutable:boolean;tail?:string;loan?:boolean};
type Expr=(row:Row,key?:string,type?:Type)=>Value;
type Taken=(key:string)=>boolean;
export class InputLoops{
  constructor(private scope:RecordScope,private vars:Vars,private contracts:InputContracts,readonly paths:InputPaths){}
  initial(c:MethodSyntax,dest:Type,taken:Taken){
    const [local,colon,name]=c.rest();
    if(colon!=="::"||name!=="default"||!indexAlias(dest))return;
    if(!sameBinding(this.scope.find([local]),dest.binding!)||!this.scope.prelude("Default")||taken(local))
      throw SyntaxError("unknown map constructor");
    c.need(local,"::","default","(",")");
    return {type:dest,ts:"new "+local+types(dest.args.map(t=>supplied(t,this.paths.bound)))+"()",mutable:true};
  }
  private record(row:Row,target:Type,expr:Expr){
    const c=new MethodSyntax(row),key=typeName(c.take()),b=target.binding;
    if(!b||target.borrow||!sameBinding(this.scope.find([key]),b))throw SyntaxError("wrong map value");
    const keys=recordKeys(b,this.scope),entries:string[]=[];
    for(const part of parts(c.group("{"),true)){
      const field=memberName(part[0]);
      if(!keys.delete(field)||part.length!==1&&part[1]!==":")throw SyntaxError("invalid initializer "+field);
      const value=expr(part.length===1?part:part.slice(2));
      const info=readField(this.scope,target,field,this.vars);
      if(!equal(info.actual,value.type)||value.loan&&!byValue(value.type))throw SyntaxError("wrong value of "+field);
      this.contracts.field(info);
      entries.push(part.length===1?value.ts:field+": "+value.ts);
    }
    c.done();
    if(keys.size)throw SyntaxError("incomplete record "+b.name);
    return "{ "+entries.join(", ")+" }";
  }
  access(c:MethodSyntax,value:Value,key:string,expr:Expr,taken:Taken):Value|undefined{
    const t=value.type;
    if(key==="insert"&&indexAlias(t)){
      const args=parts(c.group("("),true);
      if(args.length!==2||!value.mutable||value.loan)throw SyntaxError("expected a mutable map");
      const k=expr(args[0]);
      if(!equal(k.type,t.args[0])||k.loan&&!byValue(k.type))throw SyntaxError("incorrect key");
      const v=args[1][1]==="{"?this.record(args[1],t.args[1],expr):undefined;
      const other=v?undefined:expr(args[1]);
      if(other&&(!equal(other.type,t.args[1])||other.loan&&!byValue(other.type)))throw SyntaxError("incorrect entry");
      return {ts:value.ts+".insert("+k.ts+", "+(v??other!.ts)+")",type:ty("Option",[t.args[1]]),mutable:false};
    }
    if(key!=="iter"||t.binding||!["[]","Vec<>"].includes(t.name))return;
    if(taken("iter")||!this.scope.prelude("Iterator")||t.args[0].borrow)
      throw SyntaxError("expected an unshadowed shared iterator");
    c.need("(",")",".","map");
    const closure=new MethodSyntax(c.group("("));
    closure.need("|");
    const name=typeName(closure.take());
    closure.need("|");
    if(name==="iter")throw SyntaxError("shadowed adapter");
    const mapped=expr(closure.rest(),name,{...t.args[0],borrow:"shared"});
    if(mapped.type.borrow||mapped.loan&&!byValue(mapped.type))throw SyntaxError("borrowed iterator result");
    c.need(".","collect","(",")");
    this.paths.adapters.add("iter");
    return {ts:"iter("+value.ts+").map("+name+" => "+mapped.ts+").collect()",
      type:ty("Vec<>",[mapped.type]),mutable:false};
  }
  item(t:Type){
    if(t.binding||!this.scope.prelude("IntoIterator"))throw SyntaxError("unverified iterable");
    if(!t.borrow&&t.name==="impl Iterator")return t.args[0];
    if(t.borrow==="shared"&&["Vec<>","[]"].includes(t.name)&&!t.args[0].borrow)
      return {...t.args[0],borrow:"shared" as const};
    throw SyntaxError("unverified iterator item");
  }
  private pattern(c:MethodSyntax){
    const path=[typeName(c.take())];
    while(c.accept("::"))path.push(typeName(c.take()));
    if(path.length<2)throw SyntaxError("expected a qualified enum variant");
    const key=path.pop()!,b=this.scope.find(path);
    const resolved=this.scope.variant([...path,key]);
    if(!b||b.kind!=="enum"||!b.owner.local||b.owner===this.scope||resolved?.owner!==b.owner||
       resolved.name!==b.name||resolved.variant!==key)throw SyntaxError("expected an external enum");
    const type=this.paths.pattern(path,b);
    return {b,key,type};
  }
  test(c:MethodSyntax,expr:Expr,taken:Taken){
    const negated=c.accept("!");
    c.need("matches","!");
    if(!this.scope.prelude("matches")||taken("matches"))throw SyntaxError("unsupported matches macro");
    const args=parts(c.group("("),true);
    if(args.length!==2)throw SyntaxError("expected a single pattern");
    const value=expr(args[0]),pattern=new MethodSyntax(args[1]),{b,key,type}=this.pattern(pattern);
    pattern.done();
    if(!sameBinding(value.type.binding,b)||value.type.args.length||value.type.borrow)
      throw SyntaxError("incorrect pattern type");
    this.contracts.variant(value.type,this.vars,key,false);
    return "("+value.ts+" as "+type+").tag"+(negated?" !== ":" === ")+JSON.stringify(key);
  }
  destructure(c:MethodSyntax,read:(c:MethodSyntax)=>Value,temporary:(field:string)=>string){
    const {b,key,type}=this.pattern(c);
    const fields=parts(c.group("{"));
    c.need("=");
    const value=read(c),t=value.type;
    if(!sameBinding(t.binding,b)||t.borrow||value.ts.includes("(")||!byValue(t))
      throw SyntaxError("expected a stable enum value");
    if(t.args.some(a=>!a.name.startsWith("$")))throw SyntaxError("expected lifetime arguments");
    const props=this.contracts.variant(t,this.vars,key,true),bindings=new Map<string,Type>();
    for(const field of fields){
      const k=typeName(field[0]),type=props.get(k);
      if(field.length!==1||!type||bindings.has(k))throw SyntaxError("invalid pattern field "+k);
      bindings.set(k,type);
    }
    if(bindings.size!==props.size)throw SyntaxError("missing pattern field");
    const local=temporary(value.ts.split(".").at(-1)!);
    if(bindings.has(local))throw SyntaxError("shadowed discriminant binding");
    const typed=type+types(t.args.map(a=>supplied(a,this.paths.bound)));
    const binding="let "+local+": "+typed+" = "+value.ts+";";
    const declaration="let { "+[...bindings.keys()].join(", ")+" } = "+local+";";
    return {binding,condition:local+".tag === "+JSON.stringify(key),declaration,bindings};
  }
}
