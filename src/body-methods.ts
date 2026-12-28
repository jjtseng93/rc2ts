// Body checking is deliberately separate from parsing. All operations on
// incoming values must resolve at the declaration, before we emit their TS.
import {unpackRecord} from "./body-bounds";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {BodyInputs,ensure} from "./body-inputs";
import {memberName,typeName} from "./record-fields";
import {plain,type Vars} from "./input-shapes";
import {equal,ty,type Type} from "./receiver-types";
import type {Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";

export type Value={ts:string;type:Type;mutable?:boolean;annotation?:string};
export class BodyMethods{
  readonly locals=new Map<string,Value>();
  constructor(readonly inputs:BodyInputs,readonly vars:Vars,readonly returns:Type){}
  bind(name:string,value:Value){
    ensure(!this.locals.has(name),"rebound value "+name);
    this.locals.set(name,value);
  }
  expr(x:Expr,want?:Type):Value{
    const v=this.value(x,want);
    if(want)ensure(equal(want,v.type),"expected "+want.name+", found "+v.type.name);
    return v;
  }
  protected value(x:Expr,want?:Type):Value{
    switch(x.kind){
      case "path":{
        const {segments,args,qualifier}=x.path;
        const local=segments.length===1&&this.locals.get(segments[0]);
        ensure(local&&!qualifier&&!args[0].length,"unbound value "+segments.join("::"));
        return local;
      }
      case "group":{
        const value=this.expr(x.inner,want);
        return {...value,ts:"("+value.ts+")"};
      }
      case "tuple":{
        if(!x.items.length)return {type:ty("()"),ts:"undefined"};
        const values=x.items.map((v,i)=>this.expr(v,want?.args[i]));
        return {type:ty("tuple",values.map(v=>v.type)),ts:"["+values.map(v=>v.ts).join(", ")+"]"};
      }
      case "unary":{
        const v=this.expr(x.value);
        if(x.op==="*"&&v.type.borrow)return {...v,type:plain(v.type)};
        if(x.op==="&"&&!v.type.borrow)return {...v,type:{...v.type,borrow:"shared"},mutable:false};
        break;
      }
      case "field":{
        const base=this.expr(x.base);
        ensure(!x.types.length,"field type arguments");
        if(!base.type.binding&&base.type.name==="tuple"&&/^(0|[1-9]\d*)$/.test(x.key)){
          const t=base.type.args[Number(x.key)];
          ensure(t,"tuple index");
          return {type:t,ts:base.ts+"["+x.key+"]",mutable:base.mutable};
        }
        const key=memberName(x.key),type=this.inputs.field(base.type,key,this.vars);
        return {type,ts:base.ts+"."+key,mutable:base.mutable&&type.borrow!=="shared"};
      }
      case "call":{
        const f=x.callee;
        ensure(f.kind==="field"&&!f.types.length,"unsupported call");
        const base=this.expr(f.base),values=x.args.map(a=>this.expr(a)),key=memberName(f.key);
        const type=this.inputs.call(base.type,key,values.map(v=>v.type),this.vars,!!base.mutable,want);
        return {type,mutable:type.borrow==="mut",ts:base.ts+"."+key+"("+values.map(v=>v.ts).join(", ")+")"};
      }
    }
    throw SyntaxError("unsupported body expression "+x.kind);
  }
  statements(list:Statement[],terminal=true){
    const lines:Row=[];
    let complete=false;
    for(const [i,s] of list.entries()){
      ensure(!complete&&s.attrs.every(a=>metadataAttribute(a)),"unreachable or attributed statement");
      if(s.kind==="let"){
        ensure(!s.annotation&&!s.otherwise&&s.value,"unsupported binding");
        const value=this.expr(s.value);
        if(s.pattern.length>1){
          const slots=unpackRecord(this.inputs,this.vars,s.pattern,value.type);
          for(const {name,type} of slots)if(type)this.bind(name,{ts:name,type,mutable:type.borrow==="mut"});
          lines.push("let { "+slots.map(v=>v.ts).join(", ")+" } = "+value.ts+";");
          continue;
        }
        const name=typeName(s.pattern[0]);
        this.bind(name,{ts:name,type:value.type,mutable:value.type.borrow==="mut"});
        lines.push("let "+name+(value.annotation?": "+value.annotation:"")+" = "+value.ts+";");
      }else if(s.kind==="expr"){
        const tail=terminal&&!s.semi&&i+1===list.length,x=s.value;
        if(x.kind==="jump"&&x.op==="return"&&x.value){
          lines.push("return "+this.expr(x.value,this.returns).ts+";");complete=true;
        }else{
          const v=this.expr(x,tail?this.returns:undefined);
          lines.push((tail&&v.type.name!=="()"?"return ":"")+v.ts+";");
          complete=tail;
        }
      }else throw SyntaxError("unsupported local declaration");
    }
    ensure(terminal?complete||this.returns.name==="()":!complete,"unexpected end of function");
    return lines.join("\n");
  }
  body(row:Row){return this.statements(new BodyReader(row).read());}
}
