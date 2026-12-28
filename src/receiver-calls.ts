import {rangeAny} from "./receiver-pair";
import {chainLoop} from "./receiver-iteration";
import {chainedGuard,namedGuard} from "./receiver-pattern-chain";
import {compareWrapper,optionalCall} from "./receiver-chain";
import {enumChoice,guardedChoice} from "./receiver-local";
import {optionalUse,assignOption} from "./receiver-optional";
import {fresh,indexedPattern,everyEmpty} from "./receiver-indexed";
// Resolve calls on input records without treating method names as global.
// The callee's type variables belong to its defining module, not the caller.
import {parts,type Row} from "./item-syntax";
import {argumentType,conditional,branchBody,ifEnd,scalarAccess,statementEnd,writeScalar} from "./receiver-control";
import type {ReceiverState} from "./receiver-state";
import {contextValue,optionComparable} from "./payload-context";
import {tupleCheck,tuplePredicate,variantBinding} from "./payload-pattern";
import {diverging,matchValue,receiverMatch} from "./payload-receiver";
import {vectorBinding,vectorPush} from "./payload-vectors";
import {optionValue} from "./payload-option";
import {assignLocal,wordMethod,wordOperation,receiverAssert} from "./payload-arithmetic";
import {receiverValue} from "./payload-values";
import {predicate} from "./payload-predicate";
import {flagUpdate} from "./payload-flags";
import {typedIntegerText} from "./package-constants";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {groupEnd,tsName} from "./rust";
import {bind,subst,decl,equal,satisfies,boundTraits,scalar,ty,type Type,type Scope} from "./receiver-types";
import {fieldAt,id,type Operation} from "./receiver-inputs";
import {type Bound,type Signature,type ReceiverGraph} from "./receiver-contract";

export type FunctionPlan=Signature&{vars:Scope;bounds:Bound;associated?:boolean};
type Value={text:string;type:Type;place?:string;member?:boolean;exact?:boolean;mutable?:boolean;storage?:string;owned?:boolean;moved?:boolean;provider?:boolean;predicate?:Type};
const plain=(t:Type):Type=>({...t,borrow:undefined});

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
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
    if(keys.includes(row[i]))return i;
  }
  return -1;
}

export class Calls{
  readonly locals=new Map<string,Value>();
  state?:ReceiverState;
  loops=0;
  constructor(readonly graph:ReceiverGraph,readonly plan:FunctionPlan,readonly functions:Map<string,FunctionPlan>){
    for(const [i,p] of plan.fn.params.entries()){
      if(functions.has(p.name))throw SyntaxError("shadowed helper "+p.name);
      const type=plan.params[i];
      if(p.mutable&&(type.borrow||!type.binding||!this.copy(type)))throw SyntaxError("expected a mutable Copy argument");
      this.locals.set(p.name,{text:tsName(p.name),place:p.name,type,mutable:p.mutable});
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
      if(expected.borrow&&value.member)throw SyntaxError("expected an explicit member borrow");
      if(value.place)hold(value,expected.borrow==="mut");
      if(!expected.borrow&&value.type.borrow)throw SyntaxError("expected a value");
      infer(value.type,expected,vars,slots);
      if(value.owned&&!expected.borrow)value.moved=true;
      return value.text;
    });
    if("into" in op&&op.into){
      const actual=vars.get(op.params[0].name);
      if(!actual||!op.into.some(t=>equal(t,actual)))throw SyntaxError("missing conversion for "+fn.name);
    }
    for(const [k,required] of op.bounds){
      const param=vars.get(k),actual=param&&this.plan.bounds.get(param.name);
      if(!actual)throw SyntaxError("missing bound "+required.name);
      // A type or lifetime may occur only in a where predicate. Resolve
      // its slots from the matching trait on the actual parameter.
      const missing=new Map([...slots].filter(([key])=>!vars.has(key)));
      if(missing.size)for(const trait of boundTraits(required)){
        const binding=trait.binding;
        const provided=boundTraits(actual).find(t=>binding&&t.binding&&id(binding)===id(t.binding));
        if(provided)infer(provided,subst(trait,vars),vars,missing);
      }
      if(!satisfies(actual,required,vars))throw SyntaxError("unsatisfied bound "+required.name);
    }
    if([...slots.keys()].some(k=>!vars.has(k)))throw SyntaxError("undetermined generic argument");
    if(receiver&&op.result.name==="Option"&&op.result.args[0]?.name==="(,)"){
      const b=receiver.type.binding!,name=fresh(this,fn.name),p=this.graph.section(b.owner);
      if(!p.functions.has(name))throw SyntaxError("missing search function");
      this.graph.caller.request(b,name,p.spec,name);
      this.graph.caller.qualified.add(name);
      return {text:name+"("+[receiver.text,...codes].join(", ")+")",type:subst(op.result,vars)};
    }
    const text=(receiver?receiver.text+".":"associated" in op&&op.associated?op.fn.receiver?"this.":"Self.":"")+tsName(fn.name)+"("+codes.join(", ")+")";
    return {text,type:subst(op.result,vars)};
  }
  access(row:Row):Value{
    let v=this.locals.get(row[0]);
    if(!v||v.moved)throw SyntaxError("missing or moved argument "+row[0]);
    if(row.length>1&&v.type.borrow==="mut"&&this.state?.scalarRecord(v.type))v={...v,text:v.text+".v"};
    for(let i=1;i<row.length;){
      if(row[i++]!=="."||!v.type.binding)throw SyntaxError("invalid record access "+row.join(""));
      const key=row[i++],call=row[i]==="(";
      let t:Type=v.type;
      const seen=new Set<string>();
      for(;;){
        const b=t.binding,keyId=b&&id(b),input=keyId&&this.graph.inputs.shapes.get(keyId);
        const method=keyId&&this.graph.factories.enums.tables.get(keyId)?.methods?.get(key);
        if(call&&method&&b&&row[i+1]===")"&&this.copy(t)){
          const name=b.name+"_"+key;
          this.graph.caller.request(b,name,this.graph.section(b.owner).spec,name);
          this.graph.caller.qualified.add(name);
          v={text:name+"("+v.text+")",type:method};i+=2;break;
        }
        const fieldType=keyId&&this.graph.factories.models.get(keyId)?.fields.get(key);
        if(!input&&fieldType&&!call&&this.copy(t)){
          v={text:v.text+"."+key,type:fieldType};break;
        }
        if(!input||!keyId||seen.has(keyId))throw SyntaxError("invalid receiver "+t.name);
        seen.add(keyId);
        const vars=bind(input.params,t.args);
        const field=input.fields.get(key),op=input.ops.get(key);
        if(field?.boxedSlice)throw SyntaxError("boxed slice requires iteration");
        if(call&&!op&&(key==="max"||key==="min")&&this.graph.operators.get(keyId)?.ord){
          const end=groupEnd(row,i),args=parts(row.slice(i+1,end-1),true),type=plain(t);
          if(args.length!==1||!this.copy(t))throw SyntaxError("invalid ordering arguments");
          const other=this.expr(args[0],type);
          this.match(other.type,type);
          v={text:v.text+"."+key+"("+other.text+")",type};
          i=end;break;
        }
        if(call&&op){
          const end=groupEnd(row,i);
          v=this.call(row.slice(i+1,end-1),op,{...v,type:t});
          i=end;
          break;
        }
        if(!call&&field){
          if(!t.borrow&&!this.copy(t))throw SyntaxError("expected a borrowed or Copy receiver field");
          const next=subst(field.type,vars);
          if(seen.size>1&&!equal(fieldAt(v.type,key,this.graph.ctx.scope),next))
            throw SyntaxError("shadowed receiver field "+key);
          v={text:v.text+"."+key,place:v.place??row[0],type:{...next,borrow:t.borrow??"shared"},member:true};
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
    const empty=rangeAny(this,row)??everyEmpty(this,row)??optionalUse(this,row);
    if(empty)return empty;
    if(row[0]==="match")return enumChoice(this,row,expected)??matchValue(this,row,expected);
    if(row[0]==="if")return conditional(this,row,expected);
    if(row[0]==="matches"&&row[1]==="!"&&row[2]==="("&&groupEnd(row,2)===row.length)return tuplePredicate(this,row);
    if(row[0]==="("&&groupEnd(row,0)===row.length){
      const x=this.expr(row.slice(1,-1),expected);
      return {...x,text:"("+x.text+")"};
    }
    for(const keys of [["||"],["&&"],[">","<",">=","<=","==","!="]]){
      const i=split(row,keys);
      if(i<0)continue;
      const pair=(row[i]===">"||row[i]==="<")&&row[i+1]==="=";
      const operator=pair?row[i]+"=":row[i];
      const a=this.expr(row.slice(0,i)),choice=row.slice(i+1+Number(pair)),owner=a.type.binding;
      const info=owner&&this.graph.factories.enums.tables.get(id(owner)),unit=info?.cases.get(choice[2]);
      if(["==","!="].includes(operator)&&info?.mode==="tuple"&&choice[1]==="::"&&choice[3]==="("&&groupEnd(choice,3)===choice.length){
        const test=tupleCheck(this,a,choice,true);
        return operator==="=="?test:{...test,text:"!"+test.text};
      }
      const comparison=compareWrapper(this,a,choice,operator);
      if(comparison)return comparison;
      const b=this.expr(choice,a.type);
      const singleton=owner&&choice.length===3&&choice[1]==="::"&&(info?.mode==="ordinal"||info?.mode==="named"&&info.unitValues)&&
        unit&&!unit.fields&&!unit.tuple&&owner.owner.prelude("PartialEq")&&decl(owner).attrs.some(r=>r[0]==="derive"&&
          parts(r.slice(2,-1)).some(path=>path.length===1&&path[0]==="PartialEq"));
      const unitComparable=owner&&info?.mode==="unit"&&owner.owner.prelude("PartialEq")&&decl(owner).attrs.some(a=>
        a[0]==="derive"&&parts(a.slice(2,-1)).some(x=>x.length===1&&x[0]==="PartialEq"));
      const strict=["==","!="].includes(operator)&&(singleton||unitComparable||optionComparable(this.graph,a.type));
      if(a.type.borrow||!scalar(a.type.name)&&!strict||keys.length===1&&a.type.name!=="bool")
        throw SyntaxError("expected scalar predicate");
      this.match(b.type,a.type);
      // Numeric values cross an external method boundary. Keep the call
      // lazy inside && and || and give Bun an exact bigint operand.
      const wide=a.type.name==="i64"||a.type.name==="u64";
      const left=wide&&!a.exact?"BigInt("+a.text+")":a.text;
      return {text:left+" "+operator+(strict?"=":"")+" "+b.text,type:ty("bool")};
    }
    const arithmetic=wordOperation(this,row,expected);
    if(arithmetic)return arithmetic;
    if(row[0]==="!"){
      const a=this.expr(row.slice(1));
      this.match(a.type,ty("bool"));
      return {text:"!"+a.text,type:a.type};
    }
    if(row.length>4&&row.slice(-4).join("")===".into()"&&expected&&!expected.binding&&!expected.borrow&&
      this.graph.ctx.scope.prelude("Into")){
      const v=this.expr(row.slice(0,-4));
      if(!v.type.binding&&!v.type.borrow&&["u8","u16","u32"].includes(v.type.name)&&expected.name==="u64")
        return {text:"BigInt("+v.text+")",type:expected,exact:true};
    }
    if(row.length===1){
      const token=row[0],variant=this.graph.localVariants.get(token);
      if(variant&&!this.locals.has(token))return {text:token,type:ty(variant.name,[],variant)};
      if(token==="true"||token==="false")return {text:token,type:ty("bool")};
      if(token==="None"&&expected?.name==="Option"&&this.graph.ctx.scope.prelude("None")){
        if(expected===this.plan.result){
          this.graph.caller.compat.add("None");
          return {text:"None",type:expected};
        }
        return {text:"null",type:expected};
      }
      if(expected&&!expected.borrow&&scalar(expected.name)&&expected.name!=="bool"){
        const text=typedIntegerText(token,expected.name);
        if(text!==undefined)return {text,type:expected,exact:expected.name==="u64"};
      }
    }
    const member=optionalCall(this,row,expected)??wordMethod(this,row)??vectorPush(this,row)??this.state?.member(row,this.plan)??scalarAccess(this,row)??contextValue(this,row,expected);
    if(member)return member;
    if(row.length===1&&this.state?.constants.has(row[0]))return this.state.constants.get(row[0])!;
    if(row[0]==="&"){
      const mut=row[1]==="mut",v=this.access(row.slice(mut?2:1));
      if(mut&&v.storage&&row.length===3)return {text:v.storage,type:{...v.type,borrow:"mut"},place:v.storage};
      if(!v.place||!v.member||!v.type.borrow||mut&&v.type.borrow!=="mut")throw SyntaxError("invalid receiver borrow");
      return {...v,member:false,type:{...v.type,borrow:mut?"mut":"shared"}};
    }
    if(row[0]==="self"&&row[1]==="."&&row[3]==="("&&groupEnd(row,3)===row.length){
      const target=this.functions.get("Self::"+row[2]);
      if(!this.plan.fn.receiver||target?.fn.receiver!=="shared")throw SyntaxError("unknown instance helper");
      return this.call(row.slice(4,-1),target);
    }
    if(row[0]==="Self"&&row[1]==="::"&&row[3]==="("&&groupEnd(row,3)===row.length){
      const associated=this.functions.get("Self::"+row[2]);
      if(!associated||associated.fn.receiver||!this.plan.fn.receiver&&!this.plan.associated)throw SyntaxError("unknown associated helper "+row[2]);
      return this.call(row.slice(4,-1),associated);
    }
    if(row[0]==="u8"&&row[1]==="::"&&row[2]==="from"&&row[3]==="("&&groupEnd(row,3)===row.length){
      if(this.locals.has("u8")||this.functions.has("u8")||!this.graph.ctx.scope.primitive("u8")||
         !this.graph.ctx.scope.prelude("From"))throw SyntaxError("unresolved byte conversion");
      const arg=this.expr(row.slice(4,-1),ty("bool"));
      this.match(arg.type,ty("bool"));
      this.graph.caller.compat.add("u8");
      return {text:"u8.from("+arg.text+")",type:ty("u8")};
    }
    const constructor=receiverValue(this,row);
    if(constructor)return constructor;
    if(row[1]==="::"&&row[3]==="("&&groupEnd(row,3)===row.length){
      const b=this.graph.ctx.scope.find([row[0]]),model=b&&this.graph.factories.models.get(id(b));
      const ctor=model?.constructors.get(row[2]),args=parts(row.slice(4,-1),true);
      if(!ctor||!b||this.locals.has(row[0])||args.length!==ctor.params.length)
        throw SyntaxError("unsupported receiver factory "+row.slice(0,3).join(""));
      const target=this.graph.text(this.graph.caller,ty(row[0],[],b));
      let member=row[2];
      const values=args.map((arg,i)=>{
        const value=this.expr(arg,ctor.params[i]);
        const conversion=model?.conversion;
        if(member==="from"&&args.length===1&&conversion&&equal(value.type,conversion.type))member=conversion.alias;
        else this.match(value.type,ctor.params[i]);
        return value.text;
      });
      return {text:target+"."+member+"("+values.join(", ")+")",type:ctor.result};
    }
    const predicate=this.locals.get(row[0])?.predicate;
    if(predicate){
      if(row[1]!=="("||groupEnd(row,1)!==row.length)throw SyntaxError("expected a predicate invocation");
      const args=parts(row.slice(2,-1),true);
      if(args.length!==1)throw SyntaxError("incorrect predicate arity");
      const value=this.expr(args[0],predicate);
      this.match(value.type,predicate);
      return {text:row[0]+"("+value.text+")",type:ty("bool")};
    }
    const fn=this.functions.get(row[0]);
    if(fn&&row[1]==="("&&groupEnd(row,1)===row.length)return this.call(row.slice(2,-1),fn);
    const result=this.access(row);
    return result.member&&expected&&!expected.borrow&&this.copy(result.type)?{...result,type:plain(result.type)}:result;
  }
  branch(row:Row,i:number,docs:Map<number,Row>,offset:number,tail=false):{text:string;end:number;comments:Row}{
    const start=branchBody(row,i),comments:Row=[];
    if(start<0)throw SyntaxError("expected if body");
    for(let j=i;j<=start;j++)comments.push(...docs.get(offset+j)??[]);
    const binding=row[i+1]==="let"?this.letBinding(row.slice(i+2,start)):undefined;
    const condition=binding?.test??this.expr(row.slice(i+1,start));
    this.match(condition.type,ty("bool"));
    let end=groupEnd(row,start);
    const owned=[...this.locals.values()].filter(v=>v.owned&&!v.moved);
    let text="if ("+condition.text+") "+this.block(row.slice(start+1,end-1),docs,offset+start+1,tail);
    if(binding&&"names" in binding){
      for(const name of binding.names)this.locals.delete(name);
      if(binding.extract)text=text.replace("{\n","{\n    "+binding.extract+"\n");
    }else if(binding?.name)this.locals.delete(binding.name);
    if(tail&&row[end]!=="else")throw SyntaxError("missing returning else");
    if(row[end]==="else"){
      // Both arms see the same available values. A move on either path
      // invalidates a later use after the join.
      const consumed=owned.filter(v=>v.moved);
      for(const v of consumed)v.moved=false;
      comments.push(...docs.get(end+offset)??[]);
      if(row[end+1]==="if"){
        const next=this.branch(row,end+1,docs,offset,tail);
        comments.push(...next.comments);
        text+=" else "+next.text;
        end=next.end;
      }else{
        if(row[end+1]!=="{")throw SyntaxError("expected else block");
        comments.push(...docs.get(end+1+offset)??[]);
        const close=groupEnd(row,end+1);
        text+=" else "+this.block(row.slice(end+2,close-1),docs,offset+end+2,tail);
        end=close;
      }
      for(const v of consumed)v.moved=true;
    }
    if(binding?.init){
      text=binding.init+"\n"+text;
      if(i!==0||end!==row.length)text="{\n"+indent(text)+"\n}";
    }
    return {text,end,comments};
  }
  letBinding(row:Row){
    const eq=split(row,["="]),and=split(row,["&&"]);
    if(eq<1||and>=0&&and<eq||split(row,["||"])>=0)throw SyntaxError("invalid let chain");
    const head=and<0?row:row.slice(0,and);
    const indexed=indexedPattern(this,head.slice(0,eq),head.slice(eq+1));
    if(indexed){
      if(and>=0)throw SyntaxError("unsupported indexed guard");
      return indexed;
    }
    if(and>=0&&row[and+1]==="let")return chainedGuard(this,head,eq,row.slice(and+1));
    const binding=row[0]==="Some"?this.optionBinding(head):namedGuard(this,head.slice(0,eq),head.slice(eq+1))
      ??variantBinding(this,head.slice(0,eq),head.slice(eq+1));
    if(and>=0){
      const guard=this.expr(row.slice(and+1));
      this.match(guard.type,ty("bool"));
      binding.test.text+=" && ("+guard.text+")";
    }
    return binding;
  }
  optionBinding(row:Row){
    if(this.locals.has("Some")||this.functions.has("Some")||row[0]!=="Some"||row[1]!=="("||row[3]!==")"||row[4]!=="="||!this.graph.ctx.scope.prelude("Some"))
      throw SyntaxError("expected Some(value) in if let");
    const name=typeName(row[2]);
    if(this.locals.has(name)||this.functions.has(name)||this.state?.constants.has(name)||
       this.graph.ctx.scope.find([name])||["BigInt","self","this"].includes(name))
      throw SyntaxError("unsupported if let binding "+name);
    const value=this.expr(row.slice(5)),inner=value.type.args[0];
    if(value.type.name!=="Option"||value.type.binding||value.type.borrow||!inner||inner.name==="Option"&&!inner.binding)
      throw SyntaxError("expected an option");
    this.locals.set(name,{text:name,type:inner});
    // These payloads are always objects. An ordinal zero must still
    // be distinguished from None for other Option representations.
    const key=inner.binding&&id(inner.binding);
    if(key&&(this.graph.payloads.inputs.has(key)||this.graph.factories.models.has(key)))
      return {name,init:"let "+name+" = "+value.text+";",test:{text:name,type:ty("bool")}};
    return {name,init:"const "+name+" = "+value.text+";",test:{text:name+" !== null",type:ty("bool")}};
  }
  block(row:Row,docs:Map<number,Row>,offset=0,tail=offset===0&&this.plan.result.name!=="()",retain=false){
    const bound:string[]=[];
    const result:string[]=[];
    const emit=(i:number,end=i+1)=>{
      for(;i<end;i++)result.push(...docs.get(i+offset)??[]);
    };
    for(let i=0;i<row.length;){
      if(row[i]==="for"){
        let start=i+5;
        while(start<row.length&&row[start]!=="{")start++;
        const chain=chainLoop(this,row.slice(i,start));
        if(chain){
          const end=groupEnd(row,start),key=chain.name;
          this.locals.set(key,{text:key,type:chain.type,place:key});
          emit(i,start+1);
          this.loops++;
          const body=this.block(row.slice(start+1,end-1),docs,offset+start+1,false);
          this.loops--;this.locals.delete(key);
          result.push("for (const "+key+" of "+chain.source+") "+body);
          i=end;continue;
        }
        if(row[i+2]!=="in"||row[i+3]!=="0"||row[i+4]!==".."||start>=row.length||this.loops)
          throw SyntaxError("expected a bounded range");
        const key=fresh(this,row[i+1]),limit=this.expr(row.slice(i+5,start));
        this.match(limit.type,ty("usize"));
        const end=groupEnd(row,start);
        this.locals.set(key,{text:key,type:ty("usize")});
        emit(i,start+1);
        this.loops++;
        const body=this.block(row.slice(start+1,end-1),docs,offset+start+1,false);
        this.loops--;
        this.locals.delete(key);
        result.push("for (let "+key+" = 0, $end = "+limit.text+"; "+key+" < $end; "+key+"++) "+body);
        i=end;
      }else if(row[i]==="loop"){
        if(row[i+1]!=="{"||groupEnd(row,i+1)!==row.length)throw SyntaxError("expected a final loop");
        emit(i,i+2);
        this.loops++;
        result.push("while (true) "+this.block(row.slice(i+2,-1),docs,offset+i+2,false));
        this.loops--;
        tail=false;
        break;
      }else if(row[i]==="continue"&&row[i+1]===";"&&this.loops&&i+2===row.length){
        emit(i,i+2);
        result.push("continue;");
        tail=false;
        break;
      }else if(row[i]==="return"&&row[i+1]==="match"&&row.at(-1)===";"){
        const arm=receiverMatch(this,row.slice(0,-1),i+1,docs,offset,true);
        if(!arm.returns)throw SyntaxError("expected a final returned match");
        emit(i);
        result.push(arm.text);
        emit(row.length-1);
        tail=false;
        break;
      }else if(row[i]==="match"){
        if(tail){
          const value=enumChoice(this,row.slice(i),this.plan.result);
          if(value){
            emit(i,row.length);
            result.push("return "+value.text+";");
            tail=false;break;
          }
        }
        const arm=receiverMatch(this,row,i,docs,offset,tail);
        result.push(arm.text);
        i=arm.end;if(arm.returns)tail=false;
      }else if(row[i]==="if"){
        const returning=tail&&ifEnd(row,i)===row.length;
        const {comments,text,end}=this.branch(row,i,docs,offset,returning);
        if(returning)tail=false;
        result.push(...comments,text);
        i=end;
        if(row[i]===";"){emit(i);i++;}
      }else{
        const end=statementEnd(row,i);
        if(end<0){
          if(!tail&&row[i]==="*"&&row[i+2]==="+"&&row[i+3]==="="){
            emit(i,row.length);
            result.push(writeScalar(this,row.slice(i)));
            break;
          }
          const diagnostic=diverging(this,row.slice(i));
          if(diagnostic){
            emit(i,row.length);result.push(diagnostic+";");tail=false;break;
          }
          const expected=tail?this.plan.result:ty("()");
          const value=this.expr(row.slice(i),expected);
          this.match(value.type,expected);
          emit(i,row.length);
          result.push((tail?"return ":"")+value.text+";");tail=false;
          break;
        }
        const closure=row[i]==="let"&&row[i+3]==="|";
        emit(i,closure?i+6:end+1);
        if(row[i]==="let"){
          const binding=row.slice(i+1,end),fallback=binding.indexOf("else");
          if(fallback>=0&&!binding.includes("&&")&&binding[fallback+1]==="{"&&groupEnd(binding,fallback+1)===binding.length&&
             binding[fallback+2]==="return"&&binding[fallback+4]===";"&&binding.length===fallback+6){
            const value=this.expr([binding[fallback+3]],this.plan.result);
            this.match(value.type,this.plan.result);
            const match=this.letBinding(binding.slice(0,fallback));
            if(!("name" in match)||!match.name)throw SyntaxError("expected a binding in let else");
            bound.push(match.name);
            const failed=binding[0]==="Some"?match.name+" === null":"!("+match.test.text+")";
            result.push(match.init,"if ("+failed+") { return "+value.text+"; }");
            i=end+1;
            continue;
          }
          const mutable=row[i+1]==="mut",at=i+1+Number(mutable),name=typeName(row[at]);
          if(row[at+1]!=="="||this.locals.has(name)||this.state?.constants.has(name)||this.functions.has(name)||["BigInt","self","this"].includes(name))
            throw SyntaxError("unsupported receiver binding "+name);
          if(mutable&&end===at+3&&row[at+2]==="None"&&this.plan.result.name==="Option"&&
             !this.plan.result.binding&&this.plan.result.args[0]?.binding&&this.copy(this.plan.result.args[0])&&
             this.graph.ctx.scope.prelude("None")&&!this.locals.has("None")&&!this.functions.has("None")){
            const type=this.plan.result;
            fresh(this,name);
            this.locals.set(name,{text:name,type,mutable});
            bound.push(name);
            this.graph.caller.compat.add("Option");
            this.graph.caller.compat.add("None");
            result.push("let "+name+": Option<"+this.graph.text(this.graph.caller,type.args[0])+"> = None;");
            i=end+1;
            continue;
          }
          if(closure){
            const closure=predicate(this,name,row.slice(at+2,end),docs,offset+at+2);
            this.locals.set(name,{text:name,type:ty("Fn"),predicate:closure.input});
            result.push(closure.text);
            bound.push(name);
            i=end+1;
            continue;
          }
          const vector=mutable?vectorBinding(this,row,name,at+2,end):undefined;
          const optional=optionValue(this,row.slice(at+2,end),name);
          if(optional)result.push(optional.init);
          const choice=guardedChoice(this,row.slice(at+2,end),"$"+name);
          if(choice)result.push(choice.init);
          const value:Value=vector??optional??choice??this.expr(row.slice(at+2,end),argumentType(this,row,at,end));
          const type=value.provider?value.type:plain(value.type);
          const model=type.binding&&this.graph.factories.models.get(id(type.binding));
          const owned=!!(model&&!value.type.borrow&&(mutable&&row[at+3]==="::"&&model.constructors.has(row[at+4])||
            row[at+3]==="("&&this.functions.has(row[at+2])));
          if(mutable&&!vector&&!owned&&(type.binding||!["bool","u64"].includes(type.name)))
            throw SyntaxError("unsupported mutable binding "+name);
          if(!vector&&!owned&&!value.provider&&(!this.copy(plain(value.type))||value.type.borrow&&(!value.place||row[at+3]!==".")))
            throw SyntaxError("uncopyable field "+name);
          const cell=mutable&&!vector&&row.some((v,k)=>k>end&&v===name&&row[k-1]==="mut"&&row[k-2]==="&");
          if(cell&&(!this.state||type.name!=="u64"||this.locals.has("MutU64")||name==="MutU64"))
            throw SyntaxError("unsupported local borrow "+name);
          const storage=cell?name:undefined;
          this.locals.set(name,{text:cell?name+".v":name,type,mutable,storage,owned,provider:value.provider,place:value.provider?value.place:storage});
          bound.push(name);
          const initializer=cell?this.state!.cell(type,value.text):value.text;
          const annotation=model&&row[at+3]==="{"?": "+this.graph.text(this.graph.caller,type):"";
          result.push("let "+name+annotation+" = "+initializer+";");
        }else if(row[i]==="return"){
          if(i+1===end){
            this.match(this.plan.result,ty("()"));
            result.push("return;");
          }else{
            const value=this.expr(row.slice(i+1,end),this.plan.result);
            this.match(value.type,this.plan.result);
            result.push("return "+value.text+";");
          }
          if(end+1===row.length)tail=false;
        }else if(row[i]==="*")result.push(writeScalar(this,row.slice(i,end)));
        else if(["=","+","-"].includes(row[i+1]))result.push(assignOption(this,row.slice(i,end))??assignLocal(this,row.slice(i,end)));
        else{
          const panic=diverging(this,row.slice(i,end));
          const value=panic?{text:panic,type:ty("()")}:receiverAssert(this,row.slice(i,end))??flagUpdate(this,row.slice(i,end))??this.expr(row.slice(i,end));
          const effect=this.functions.get(row[i])?.params.some(p=>p.borrow==="mut");
          if(!effect||row[i+1]!=="("||groupEnd(row,i+1)!==end)this.match(value.type,ty("()"));
          result.push(value.text+";");
        }
        i=end+1;
      }
    }
    if(tail)throw SyntaxError("missing return value");
    emit(row.length);
    if(!retain)for(const key of bound)this.locals.delete(key);
    return "{\n"+result.map(indent).join("\n")+"\n}";
  }
}
