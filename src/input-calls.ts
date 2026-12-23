// Lower both function and method bodies against the same typed operations.
// Do not create a provider from an unknown call or guess an output type
// from how a value happens to be used.
import {type Row,parts} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import {equal,scalar,ty,type Type} from "./receiver-types";
import {memberName,typeName} from "./record-fields";
import {indent} from "./record-code";
import {MethodSyntax} from "./method-syntax";
import {recordVars,sameBinding,type Vars} from "./input-shapes";
import {lookupOperation,readField} from "./input-operations";
import {type InputContracts} from "./input-contracts";
import {type Value,InputLoops} from "./host-iterator";
import {byValue} from "./host-inputs";
import {id} from "./receiver-inputs";

export class InputCalls{
  private locals=new Map<string,Value>();
  private reassignable=new Set<string>();
  private temporaries=new Set<string>();
  private masks?:ReadonlyMap<string,RecordBinding>;
  constructor(private scope:RecordScope,private vars:Vars,private contracts:InputContracts,private runtime:Set<string>,private debugAssertions:boolean,
    private variants?:ReadonlyMap<string,ReadonlyMap<string,Type>>,private loops?:InputLoops){}
  bind(key:string,type:Type,mutable=false){
    typeName(key);
    if(this.taken(key)||this.loops?.paths.adapters.has(key)||["this","super","constructor","__proto__"].includes(key))
      throw SyntaxError("invalid input binding "+key);
    if(mutable&&!type.borrow&&!type.binding&&scalar(type.name))this.reassignable.add(key);
    this.locals.set(key,{ts:key,type,mutable:type.borrow?type.borrow==="mut":mutable});
  }
  bindThis(type:Type,masks:ReadonlyMap<string,RecordBinding>){
    this.bind("self",type);
    this.locals.get("self")!.ts="this";
    this.masks=masks;
  }
  private taken=(key:string)=>this.locals.has(key)||this.runtime.has(key)||this.temporaries.has(key);
  private expr=(row:Row,key?:string,t?:Type)=>{
    if(key&&t)this.bind(key,t);
    const result=this.branch(row);
    if(key)this.locals.delete(key);
    return result;
  };
  private access(c:MethodSyntax,value:Value):Value{
    const key=memberName(c.take()),target=value.ts+"."+key;
    if(c.peek()!=="("){
      const field=readField(this.scope,value.type,key,this.vars);
      this.contracts.field(field);
      return {ts:target,type:field.actual,mutable:value.mutable&&field.actual.borrow!=="shared",
        loan:!!value.loan||!!value.type.borrow};
    }
    // Only the defining module emits a checked mask class. A similarly
    // named field or another module's flags may have a different layout.
    const b=value.type.binding;
    if(b&&this.masks?.has(b.name)&&sameBinding(this.masks.get(b.name),b)){
      if(key!=="contains"||!b.flags?.contains||value.type.args.length)throw SyntaxError("unverified flag operation "+key);
      const arg=new MethodSyntax(c.group("(")),terms:string[]=[];
      do{
        const name=typeName(arg.take());
        arg.need("::");
        const field=memberName(arg.take());
        if(name!==b.name||this.taken(name)||this.vars.types.has(name)||!sameBinding(this.scope.find([name]),b)||!b.flags.members.has(field))
          throw SyntaxError("unknown flag "+name+"::"+field);
        terms.push(name+"."+field);
      }while(arg.accept("|"));
      arg.accept(",");
      arg.done();
      if(terms.length>1&&!b.flags.bitOr)throw SyntaxError("unverified BitOr for "+b.name);
      return {ts:target+"("+terms.join(" | ")+")",type:ty("bool"),mutable:false};
    }
    const adapted=this.loops?.access(c,value,key,this.expr,this.taken);
    if(adapted)return adapted;
    const list=c.group("("),args=parts(list,true).map(row=>this.branch(row));
    const call=lookupOperation(this.scope,value.type,key,this.vars,args.map(v=>v.type),this.contracts.view,!!this.loops);
    if(this.loops){
      if(call.fn.receiver==="value"&&(value.loan||value.type.borrow)&&!byValue({...value.type,borrow:undefined}))
        throw SyntaxError("move through a shared input");
      if(call.result.name==="impl Iterator"||!call.fn.body&&call.b.kind==="struct")
        this.loops.paths.receivers.add(id(call.b));
    }
    if(call.fn.receiver==="mut"&&!value.mutable)throw SyntaxError("expected a mutable receiver "+key);
    if(args.length!==call.args.length)throw SyntaxError("wrong argument count for "+key);
    const values=args.map((actual,i)=>{
      if(!equal(call.args[i],actual.type)||this.loops&&actual.loan&&!byValue(actual.type))
        throw SyntaxError("wrong argument "+(i+1)+" to "+key);
      return actual.ts;
    });
    const text=list.at(-1)===","?"\n"+values.map(v=>indent(v+",")).join("\n")+"\n":values.join(", ");
    this.contracts.operation(call);
    return {ts:target+"("+text+")",type:call.result,mutable:call.result.borrow==="mut"};
  }
  private logical(c:MethodSyntax){
    const first=this.value(c);
    if(c.peek()!=="&&"&&c.peek()!=="||")return first;
    if(!equal(first.type,ty("bool")))throw SyntaxError("expected bool before "+c.peek());
    let ts=first.ts;
    while(c.peek()==="&&"||c.peek()==="||"){
      const op=c.take(),right=this.value(c);
      if(!equal(right.type,ty("bool")))throw SyntaxError("expected bool after "+op);
      ts+=" "+op+" "+right.ts;
    }
    return {ts,type:first.type,mutable:false};
  }
  private branch(row:Row){
    const c=new MethodSyntax(row),result=this.logical(c);
    c.done();
    return result;
  }
  private some(c:MethodSyntax){
    c.need("let","Some","(");
    const key=typeName(c.take());
    c.need(")","=");
    const source=this.value(c),t=source.type;
    if(this.locals.has("Some")||!this.scope.prelude("Some")||t.name!=="Option"||t.binding||t.borrow||t.args.length!==1||
       t.args[0].name==="Option"&&!t.args[0].binding)
      throw SyntaxError("expected an optional input");
    // Named-field records are always objects. Integers, false and the
    // empty string are valid Some values and require an explicit null test.
    const b=t.args[0].binding,record=b?.kind==="struct"&&!b.indexType?recordVars(b):undefined;
    return {key,source,inner:t.args[0],object:record&&record.row[record.open]==="{"};
  }
  private optional(c:MethodSyntax):Value{
    const {key,source,inner,object}=this.some(c);
    this.bind(key,inner);
    const some=this.branch(c.group("{"));
    this.locals.delete(key);
    c.need("else");
    const none=this.branch(c.group("{"));
    if(!equal(some.type,none.type))throw SyntaxError("mismatched branches for "+key);
    const test=object?key:key+" !== null";
    const tail="let "+key+" = "+source.ts+";\nif ("+test+") {\n"+indent("return "+some.ts+";")+
      "\n} else {\n"+indent("return "+none.ts+";")+"\n}";
    return {ts:"(() => {\n"+indent(tail)+"\n})()",tail,type:some.type,mutable:some.type.borrow==="mut"};
  }
  private matches(row:Row):Value{
    if(!this.scope.prelude("matches")||this.locals.has("matches"))
      throw SyntaxError("shadowed matches macro");
    const c=new MethodSyntax(row),input=this.value(c),b=input.type.binding;
    // The guard can read the discriminated payload again. Never duplicate
    // a call, evaluate a projection through a reference, or project another
    // provider's enum using the representation of this module.
    if(!b||b.kind!=="enum"||b.owner!==this.scope||input.type.borrow||input.ts.includes("("))
      throw SyntaxError("expected a local variant on a stable place");
    c.need(",");
    const name=typeName(c.take());
    if(!sameBinding(this.scope.find([name]),b))throw SyntaxError("different pattern type");
    c.need("::");
    const key=memberName(c.take()),payload=this.variants?.get(b.name)?.get(key);
    if(!payload)throw SyntaxError("unknown tuple variant "+key);
    const tag=JSON.stringify(key)+" in "+input.ts;
    c.need("(");
    const variable=c.take();
    c.accept(",");
    c.need(")");
    let guard="";
    if(variable!=="_"){
      typeName(variable);
      c.need("if");
      const left=c.take(),op=c.take(),right=c.take();
      const local=this.locals.get(left===variable?right:left);
      if((left===variable)===(right===variable)||!local||!equal(local.type,payload)||
        (payload.binding?!payload.binding.symbolType:!scalar(payload.name)&&payload.name!=="string")||
        !["==","!="].includes(op))
        throw SyntaxError("unsupported pattern guard");
      const value=input.ts+"."+key;
      guard=" && "+(left===variable?value:local.ts)+(op==="=="?" === ":" !== ")+(right===variable?value:local.ts);
    }
    c.accept(",");
    c.done();
    return {ts:"("+tag+guard+")",tail:"return "+tag+guard+";",type:ty("bool"),mutable:false};
  }
  private value(c:MethodSyntax):Value{
    if(this.variants&&c.accept("matches","!"))return this.matches(c.group("("));
    if(c.accept("if")){
      if(c.peek()==="let")return this.optional(c);
      const condition=this.logical(c);
      if(!equal(condition.type,ty("bool")))throw SyntaxError("expected bool in if");
      const yes=this.branch(c.group("{"));
      c.need("else");
      const no=this.branch(c.group("{"));
      if(!equal(yes.type,no.type))throw SyntaxError("mismatched if arms");
      const tail="if ("+condition.ts+") {\n"+indent("return "+yes.ts+";")+"\n} else {\n"+indent("return "+no.ts+";")+"\n}";
      return {ts:"("+condition.ts+" ? "+yes.ts+" : "+no.ts+")",tail,type:yes.type,mutable:yes.mutable&&no.mutable};
    }
    if(c.peek()==="("){
      const value=this.branch(c.group("("));
      return {...value,ts:"("+value.ts+")"};
    }
    if(c.accept("!")){
      const value=this.value(c);
      if(!equal(value.type,ty("bool")))throw SyntaxError("expected bool in negation");
      return {ts:"!"+value.ts,type:value.type,mutable:false};
    }
    if(c.peek()==="true"||c.peek()==="false")return {ts:c.take(),type:ty("bool"),mutable:false};
    const borrowed=c.accept("&"),mutable=borrowed&&c.accept("mut");
    const first=c.take(),local=this.locals.get(first);
    if(!local)throw SyntaxError("unknown input "+first);
    let value=local;
    while(c.accept("."))value=this.access(c,value);
    if(!borrowed)return value;
    if(value.type.borrow||mutable&&!value.mutable)throw SyntaxError("invalid reference "+first);
    return {...value,type:{...value.type,borrow:mutable?"mut":"shared"},mutable};
  }
  body(row:Row,returns:Type,notes:(end:number)=>Row,end=";",inside=false):string{
    const c=new MethodSyntax(row),lines:string[]=[];
    const emit=(ts:string)=>lines.push(...notes(row.length-c.rest().length),ts);
    const block=(head:string,bindings:Map<string,Type>,first?:string)=>{
      const before=new Map(this.locals),assignments=new Set(this.reassignable);
      for(const [key,t] of bindings)this.bind(key,t);
      const start=row.length-c.rest().length+1,prefix=notes(start);
      const body=this.body(c.group("{"),ty("()"),at=>notes(start+at),end,true);
      this.locals=before;
      this.reassignable=assignments;
      lines.push(...prefix,head+" {\n"+indent(first?first+"\n"+body:body)+"\n}");
    };
    let found=false;
    while(c.peek()!==undefined){
      if(this.loops&&c.accept("for")){
        const key=typeName(c.take());
        c.need("in");
        const sequence=this.value(c),item=this.loops.item(sequence.type);
        block("for (const "+key+" of "+sequence.ts+")",new Map([[key,item]]));
        continue;
      }
      if(this.loops&&inside&&c.accept("continue",";")){
        emit("continue;");
        continue;
      }
      if(this.loops&&inside&&c.accept("if")){
        if(c.accept("let")){
          const {binding,condition,declaration,bindings}=this.loops.destructure(c,q=>this.value(q),field=>{
            let name=typeName(field);
            while(this.taken(name)||this.loops?.paths.adapters.has(name))name+="$";
            this.temporaries.add(name);
            return name;
          });
          emit(binding);
          block("if ("+condition+")",bindings,declaration);
        }else{
          const test=this.loops.test(c,this.expr,this.taken);
          block("if ("+test+")",new Map());
        }
        continue;
      }
      if(!inside&&c.peek()==="if"){
        const row=c.rest();
        if(row[1]!=="let"&&row[row.indexOf("{")+1]==="return"){
          c.need("if");
          const test=this.logical(c),then=new MethodSyntax(c.group("{"));
          then.need("return");
          const value=this.logical(then);
          then.accept(";");
          then.done();
          if(!equal(test.type,ty("bool"))||!equal(returns,value.type))
            throw SyntaxError("invalid conditional return");
          emit("if ("+test.ts+") {\n"+indent("return "+value.ts+end)+"\n}");
          continue;
        }
      }
      if(c.accept("debug_assert","!")){
        if(!this.debugAssertions||!this.scope.prelude("debug_assert")||this.locals.has("debug_assert"))throw SyntaxError("unverified debug_assert");
        const cond=this.branch(c.group("("));
        if(!equal(cond.type,ty("bool")))throw SyntaxError("expected bool in debug_assert");
        c.need(";");
        this.runtime.add("debug_assert");
        emit("debug_assert("+cond.ts+");");
        continue;
      }
      if(c.peek()==="let"&&c.rest()[1]==="Some"&&c.rest()[2]==="("){
        const {key,source,inner,object}=this.some(c);
        c.need("else");
        const fallback=new MethodSyntax(c.group("{"));
        fallback.need("return");
        const alt=this.logical(fallback);
        fallback.accept(";");
        fallback.done();
        c.need(";");
        if(!equal(returns,alt.type))throw SyntaxError("wrong let-else return type");
        this.bind(key,inner);
        emit("let "+key+" = "+source.ts+end+"\nif ("+(object?"!"+key:key+" === null")+") return "+alt.ts+end);
        continue;
      }
      if(c.accept("let")){
        const mutable=c.accept("mut"),local=typeName(c.take());
        c.need("=");
        const expr=this.loops?.initial(c,returns,this.taken)??this.logical(c);
        c.need(";");
        if(this.loops&&"loan" in expr&&expr.loan&&!byValue(expr.type))throw SyntaxError("move from a borrowed field");
        this.bind(local,expr.type,mutable);
        emit("let "+local+" = "+expr.ts+";");
        continue;
      }
      if(c.rest()[1]==="="){
        const key=c.take(),local=this.locals.get(key);
        if(!local||!this.reassignable.has(key))throw SyntaxError("immutable scalar "+key);
        c.need("=");
        const value=this.logical(c);
        if(!equal(local.type,value.type))throw SyntaxError("invalid assignment to "+key);
        c.need(";");
        emit(local.ts+" = "+value.ts+";");
        continue;
      }
      if(inside&&c.peek()==="return")throw SyntaxError("unsupported loop return");
      const explicit=c.accept("return"),value=this.logical(c);
      if(c.accept(";")&&!explicit){
        emit((!end&&value.ts.startsWith("(")?";":"")+value.ts+";");
        continue;
      }
      c.done();
      if(!equal(returns,value.type))throw SyntaxError("incorrect input method result");
      const result=value.tail??(explicit||returns.name!=="()"?"return ":"")+value.ts+";";
      emit(end?result:result.replace(/;$/,""));
      found=true;
    }
    if(!found&&returns.name!=="()")throw SyntaxError("missing tail value");
    return [...lines,...notes(row.length+1)].join("\n");
  }
}
