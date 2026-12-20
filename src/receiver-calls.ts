// Resolve calls on input records without treating method names as global.
// The callee's type variables belong to its defining module, not the caller.
import {parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {indent} from "./record-code";
import {groupEnd,tsName} from "./rust";
import {bind,decl,equal,scalar,ty,type Type,type Scope} from "./receiver-types";
import {id,type Operation} from "./receiver-inputs";
import {type Bound,type Signature,type ReceiverGraph} from "./receiver-contract";

export type FunctionPlan=Signature&{vars:Scope;bounds:Bound};
type Value={text:string;type:Type;place?:string};
const plain=(t:Type):Type=>({...t,borrow:undefined});

export function subst(t:Type,vars:Scope):Type{
  if(!t.binding&&vars.has(t.name)){
    const value=vars.get(t.name)!;
    return {...value,borrow:t.borrow??value.borrow};
  }
  return {...t,args:t.args.map(a=>subst(a,vars))};
}
function infer(actual:Type,expected:Type,vars:Scope,slots:Scope){
  if(expected.name==="$_")return;
  if(expected.borrow&&actual.borrow!==expected.borrow&&
     !(expected.borrow==="shared"&&actual.borrow==="mut"))throw SyntaxError("mismatched argument borrow");
  if(!expected.binding&&slots.has(expected.name)){
    const value=expected.borrow?plain(actual):actual,old=vars.get(expected.name);
    if(old&&!equal(value,old))throw SyntaxError("incompatible type parameter "+expected.name);
    vars.set(expected.name,value);
    return;
  }
  if(!equal({...actual,args:[],borrow:expected.borrow},{...expected,args:[]})||expected.args.length!==actual.args.length)
    throw SyntaxError("incorrect argument type "+actual.name);
  actual.args.forEach((t,i)=>infer(t,expected.args[i],vars,slots));
}

function split(row:Row,keys:string[]){
  for(let i=0;i<row.length;i++){
    if(row[i]==="("){i=groupEnd(row,i)-1;continue;}
    if(keys.includes(row[i]))return i;
  }
  return -1;
}

export class Calls{
  readonly locals=new Map<string,Value>();
  constructor(readonly graph:ReceiverGraph,readonly plan:FunctionPlan,readonly functions:Map<string,FunctionPlan>){
    for(const [i,p] of plan.fn.params.entries()){
      if(functions.has(p.name))throw SyntaxError("shadowed helper "+p.name);
      this.locals.set(p.name,{text:tsName(p.name),place:p.name,type:plan.params[i]});
    }
  }
  copy(t:Type):boolean{
    if(!t.binding)return scalar(t.name)||t.name.startsWith("$")||!!this.plan.bounds.get(t.name)?.copy;
    return t.binding.owner.prelude("Copy")&&decl(t.binding).attrs.some(a=>a[0]==="derive"&&
      parts(a.slice(2,-1)).some(path=>path.length===1&&path[0]==="Copy"))&&t.args.every(p=>this.copy(p));
  }
  match(actual:Type,expected:Type){
    if(!equal(actual,expected))throw SyntaxError("expected "+expected.name+", got "+actual.name);
  }
  call(row:Row,op:Operation|FunctionPlan,receiver?:Value):Value{
    const args=parts(row,true),fn=op.fn;
    if(args.length!==op.params.length)throw SyntaxError("wrong argument count for "+fn.name);
    const vars:Scope=new Map();
    const slots="vars" in op?op.vars:bind(fn.generics);
    if(receiver){
      if(fn.receiver==="mut"&&receiver.type.borrow!=="mut")throw SyntaxError("mutable receiver required for "+fn.name);
      if(fn.receiver==="value"&&!this.copy(receiver.type))throw SyntaxError("cannot copy "+receiver.type.name);
      const input=this.graph.inputs.shapes.get(id(receiver.type.binding!))!;
      if(input.params.length)for(const [k,v] of bind(input.params,receiver.type.args))vars.set(k,v);
    }
    const borrowed=new Map<string,boolean>();
    const hold=(v:Value,exclusive:boolean)=>{
      if(!v.place)return;
      const old=borrowed.get(v.place);
      if(old||old!==undefined&&exclusive)throw SyntaxError("conflicting borrow of "+v.place);
      borrowed.set(v.place,exclusive);
    };
    if(receiver)hold(receiver,fn.receiver==="mut");
    const codes=args.map((r,i)=>{
      const expected=op.params[i];
      const value=this.expr(r,expected);
      if(value.place)hold(value,expected.borrow==="mut");
      if(!expected.borrow&&value.type.borrow)throw SyntaxError("expected a value");
      infer(value.type,expected,vars,slots);
      return value.text;
    });
    for(const [k,required] of op.bounds){
      const param=vars.get(k),actual=param&&this.plan.bounds.get(param.name);
      if(!actual||!equal(subst(required,vars),actual))throw SyntaxError("unsatisfied bound "+required.name);
    }
    if([...slots.keys()].some(k=>!vars.has(k)))throw SyntaxError("undetermined generic argument");
    const text=(receiver?receiver.text+".":"")+tsName(fn.name)+"("+codes.join(", ")+")";
    return {text,type:subst(op.result,vars)};
  }
  access(row:Row):Value{
    let v=this.locals.get(row[0]);
    if(!v)throw SyntaxError("unknown argument "+row[0]);
    for(let i=1;i<row.length;){
      if(row[i++]!=="."||!v.type.binding)throw SyntaxError("invalid record access");
      const key=row[i++],call=row[i]==="(";
      let t:Type=v.type;
      const seen=new Set<string>();
      for(;;){
        const b=t.binding,keyId=b&&id(b),input=keyId&&this.graph.inputs.shapes.get(keyId);
        if(!input||!keyId||seen.has(keyId))throw SyntaxError("invalid receiver "+t.name);
        seen.add(keyId);
        const vars=bind(input.params,t.args);
        const field=input.fields.get(key),op=input.ops.get(key);
        if(call&&op){
          const end=groupEnd(row,i);
          v=this.call(row.slice(i+1,end-1),op,{...v,type:t});
          i=end;
          break;
        }
        if(!call&&field){
          if(!t.borrow)throw SyntaxError("expected a borrowed receiver field");
          v={text:v.text+"."+key,place:v.place,type:{...subst(field.type,vars),borrow:t.borrow}};
          break;
        }
        if(!input.base)throw SyntaxError("unknown receiver member "+key);
        t={...subst(input.base,vars),borrow:"shared"};
      }
    }
    return v;
  }
  expr(row:Row,expected?:Type):Value{
    if(!row.length)throw SyntaxError("missing receiver expression");
    if(row[0]==="("&&groupEnd(row,0)===row.length){
      const x=this.expr(row.slice(1,-1),expected);
      return {...x,text:"("+x.text+")"};
    }
    for(const keys of [["||"],["&&"],[">","<",">=","<=","==","!="]]){
      const i=split(row,keys);
      if(i<0)continue;
      const pair=(row[i]===">"||row[i]==="<")&&row[i+1]==="=";
      const operator=pair?row[i]+"=":row[i];
      const a=this.expr(row.slice(0,i)),b=this.expr(row.slice(i+1+Number(pair)),a.type);
      if(a.type.borrow||!scalar(a.type.name)||keys.length===1&&a.type.name!=="bool")
        throw SyntaxError("expected scalar predicate");
      this.match(b.type,a.type);
      // Numeric values cross an external method boundary. Keep the call
      // lazy inside && and || and give Bun an exact bigint operand.
      const wide=a.type.name==="i64"||a.type.name==="u64";
      const left=wide?"BigInt("+a.text+")":a.text;
      return {text:left+" "+operator+" "+b.text,type:ty("bool")};
    }
    if(row[0]==="!"){
      const a=this.expr(row.slice(1));
      this.match(a.type,ty("bool"));
      return {text:"!"+a.text,type:a.type};
    }
    if(row.length===1){
      const token=row[0];
      if(token==="true"||token==="false")return {text:token,type:ty("bool")};
      if(token==="None"&&expected?.name==="Option"&&this.graph.ctx.scope.prelude("None"))
        return {text:"null",type:expected};
      if(expected&&!expected.borrow&&scalar(expected.name)&&expected.name!=="bool"){
        const text=typedIntegerText(token,expected.name);
        if(text!==undefined)return {text,type:expected};
      }
    }
    const fn=this.functions.get(row[0]);
    if(fn&&row[1]==="("&&groupEnd(row,1)===row.length)return this.call(row.slice(2,-1),fn);
    return this.access(row);
  }
  block(row:Row,docs:Map<number,Row>,offset=0){
    const result:string[]=[];
    const emit=(i:number,end=i+1)=>{
      for(;i<end;i++)result.push(...docs.get(i+offset)??[]);
    };
    for(let i=0;i<row.length;){
      if(row[i]==="if"){
        const start=row.indexOf("{",i+1);
        if(start<0)throw SyntaxError("expected if body");
        emit(i,start+1);
        const condition=this.expr(row.slice(i+1,start));
        this.match(condition.type,ty("bool"));
        let end=groupEnd(row,start);
        let text="if ("+condition.text+") "+this.block(row.slice(start+1,end-1),docs,offset+start+1);
        if(row[end]==="else"){
          if(row[end+1]!=="{")throw SyntaxError("expected else block");
          emit(end,end+2);
          const close=groupEnd(row,end+1);
          text+=" else "+this.block(row.slice(end+2,close-1),docs,offset+end+2);
          end=close;
        }
        result.push(text);
        i=end;
      }else{
        const end=row.indexOf(";",i);
        if(end<0)throw SyntaxError("expected terminated receiver statement");
        emit(i,end+1);
        if(row[i]==="return"&&i+1===end)result.push("return;");
        else{
          const value=this.expr(row.slice(i,end));
          this.match(value.type,ty("()"));
          result.push(value.text+";");
        }
        i=end+1;
      }
    }
    emit(row.length);
    return "{\n"+result.map(indent).join("\n")+"\n}";
  }
}
