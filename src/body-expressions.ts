// The Rust expression tree is the source of the emitted TS. Keep the
// receiver and argument expressions in source order, including arguments
// which are borrowed, shadowed, or discarded.
import {cowTarget,cowView,recordCowTarget} from "./body-cow";
import {recordComparison} from "./body-record-enums";
import {ioResult} from "./body-io";
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import type {BlockItems} from "./body-block-items";
import type {RecordBinding} from "./record-index";
import {EvaluationOrder} from "./body-evaluation";
import {compareUnit} from "./body-enum-input";
import {readerBinding,readerIteration,readerLocal,readerLoop,readerMove,readerResult} from "./body-readers";
import {splitBindings} from "./body-slice";
import {enumMatches} from "./body-enum-matches";
import {exhaustiveSlice,matchInput,matchLetElse,matchPattern,type MatchArm,type MatchOps,type MatchPath} from "./body-match";
import {readPattern,readPatternParameter,type Pattern} from "./body-pattern";
import {parts,type Row} from "./item-syntax";
import {ensure} from "./body-inputs";
import {castNumber,compareInteger,expectInteger,integerLocal,pendingInteger,rustLiteral,scalarBinary} from "./body-operators";
import {coerceIterator,collectionHint,exact,inferred,iteratorMethod,rangeCursor,textIndex} from "./body-iter";
import {boundedRange,orderedEnd,recordEnd} from "./body-ranges";
import {flowType} from "./body-control-flow";
import {iteration} from "./body-iterator-bounds";
import {boxed,construct,emptyInitializer,inferEmpty,noneValue,ownedString,unboxed,collectionDeclaration,vectorMacro} from "./body-construct";
import {copy,type InferredTerm} from "./body-inference";
import {forwardedInput} from "./body-into";
import {coerceContainer,containerCall,containerMethod,containerVector,containerView,handleResult,leaseResult,
  pointerTarget,underLease,type ContainerContext} from "./body-container-calls";
import {boxedSignature,callSignature,checkCallKind} from "./body-callables";
import {functionItem,tableUpdate} from "./body-fn-table";
import {BodyValues,ident,integer,big,numeric,bool,same,compatible,unit,value,never,borrowed,
  term,plain,show,argumentsOf,substitute,unify,parameterId,type Term,type Variables,type Signature,type Value} from "./body-values";
import {identifierName} from "./rust-tokens";
import {indent} from "./record-code";
import {types} from "./receiver-types";
import type {Case,Shape} from "./body-declarations";

export const brace=(lines:Row)=>lines.length?"{\n"+indent(lines.join("\n"))+"\n}":"{}";
const group=(v:Expr,s:string)=>["binary","unary","closure","cast","if","match"].includes(v.kind)?"("+s+")":s;
const write=(v:Value)=>v.write?.()??v.ts;
function failField(key:string):never{throw SyntaxError("unsupported container member "+key);}
function nested(base:Value,next:Value,render:(s:string)=>string):Value{
  return base.write?{...next,write:()=>render(write(base))}:next;
}
const scalar=(s:string)=>["char","bool","str","String"].includes(s)||numeric(s);
function coerceSlice(v:Value,t:Term){
  const a=v.type;
  if(t.name==="array"&&a.name==="array")ensure(!a.borrow||t.borrow,"borrowed array is not an owned array");
  if(t.name==="slice"&&t.borrow&&!t.def&&!t.binding&&!t.parameter&&a.borrow&&!a.pointee&&
      !a.def&&!a.binding&&!a.parameter&&(a.name==="Vec"||a.name==="array")){
    ensure(t.borrow!=="mut"||a.borrow==="mut","immutable slice source");
    return {...v,type:borrowed(term("slice",a.args[0]),t.borrow)};
  }
  return v;
}
function checked(v:Value,t?:Term){
  if(t?.callKind)checkCallKind(v.type,t);
  if(t){
    if(t.borrow&&v.type.borrow&&boxed(v.type)&&!boxed(t))v={...v,type:unboxed(v.type)};
    v=coerceSlice(v,t);
    if(t.borrow==="shared"&&ownedString(v.type)&&v.type.borrow&&
       (ownedString(t)||t.name==="str"&&!t.def&&!t.binding&&!t.parameter))
      return value(t,v.ts+(v.type.borrow==="mut"?".text":""));
    inferEmpty(v.type,t);
    if(t.name==="fn"&&t.callbackRegions?.length&&!t.callKind)exact(v.type,t);
    else compatible(v.type,t);
  }
  return v;
}
function spelled(shape:Shape){
  return shape.form==="struct"?shape.fields.map(f=>f.name):shape.form==="tuple"?shape.fields.length:undefined;
}
export function parseArg(r:Row){
  const s=new BodyReader(r).read();
  ensure(s.length===1&&s[0].kind==="expr"&&!s[0].semi,"expected a macro expression");
  return s[0].value;
}
function unitEnum(t:Term){
  return t.def?.kind==="enum"&&t.def.cases.every(c=>c.form==="unit");
}
function variant(t:Term,name:string):Case|undefined{
  return t.def?.kind==="enum"?t.def.cases.find(c=>c.name===name):undefined;
}
// Only a top-level conjunction introduces bindings visible to its right.
// Keep ordinary boolean expressions intact, including any nested disjunction.
function conditions(test:Expr){
  const items:Expr[]=[];
  function collect(x:Expr){
    if(x.kind==="binary"&&x.op==="&&"){collect(x.lhs);collect(x.rhs);}
    else items.push(x);
  }
  collect(test);
  return items.some(x=>x.kind==="bind")?items:[test];
}
type Destination={name?:string;type?:Term};
// A local closure may get its parameter types from a later direct call.
// Forks share the same binding object, but shadowing creates a new one.
const delayedClosures=new WeakMap<Value,(args:Term[])=>void>();
export class BodyExpressions{
  private readonly order=new EvaluationOrder();
  items?:BlockItems;
  readonly locals=new Map<string,Value>();
  readonly names=new Set<string>();
  private counter={next:0};
  readonly inside={loop:0,expression:false};
  private tail?:Destination;
  private readerFrame={};
  private consumed=new Set<Value>();
  private returning?:Destination;
  constructor(readonly space:BodyValues,readonly vars:Variables,readonly result:Term){}
  protected constructorName(key:string,_t:Term){return this.space.helper(key);}
  protected create(result:Term){return new BodyExpressions(this.space,this.vars,result);}
  protected fork(result=this.result){
    const branch=this.create(result);
    branch.items=this.items;
    // A branch may emit its first input in the enclosing statement list.
    // Sibling conditions must not redeclare that temporary.
    branch.counter=this.counter;
    branch.readerFrame=this.readerFrame;
    branch.consumed=new Set(this.consumed);
    for(const [name,v] of this.locals)branch.locals.set(name,v);
    for(const name of this.names)branch.names.add(name);
    branch.inside.loop=this.inside.loop;
    branch.inside.expression=this.inside.expression;
    branch.tail=this.tail;
    branch.returning=this.returning;
    return branch;
  }
  private expected(){
    return this.tail?this.tail.type:this.result;
  }
  fresh(){
    let id:string;
    do{id="$"+this.counter.next++;}while(!this.available(id));
    this.names.add(id);
    return id;
  }
  protected available(id:string){
    return !this.names.has(id)&&!this.space.used.has(id)&&!this.space.helpers.has(id);
  }
  local(name:string){
    let key=ident(name);
    while(!this.available(key))key="$"+key;
    return key;
  }
  bind(name:string,v:Value){
    this.names.add(v.ts);
    this.locals.set(identifierName(name),v);
    return v.ts;
  }
  private findType(p:Path,want?:Term):Term{
    const name=p.segments.join("::");
    ensure(!p.qualifier,"qualified type "+name);
    if(name==="Self"){
      const self=this.vars.get(name);
      ensure(self,"Self outside impl");
      return self;
    }
    if(want?.name===name&&!p.args.some(a=>a.length))return plain(want);
    if(want?.binding&&want.qualifiedName===p.segments.map(ident).join(".")&&!p.args.some(a=>a.length))
      return plain(want);
    return this.space.named(p.segments,p.args.flat().map(a=>this.space.annotation(a,this.vars)),this.vars);
  }
  private patternPath(p:Path,t:Term):MatchPath|undefined{
    const names=p.segments,name=names.at(-1)!;
    ensure(!p.qualifier&&p.args.every(a=>!a.length),"qualified pattern "+name);
    const imported=this.items?.imports.resolve(p,this,t);
    if(imported){
      compatible(plain(t),imported.type);
      ensure(!this.space.numericCases?.(t),"mixed enum block alias needs a value provider");
      return imported.numeric?{kind:"constant",ts:imported.read()}:
        {kind:"variant",tag:JSON.stringify(imported.entry.name),fields:spelled(imported.entry)};
    }
    if(t.binding&&(t.def?.kind==="enum"||t.def?.kind==="type")){
      const v=this.space.inputVariant(t,names);
      const mixed=v&&this.space.numericCases?.(t);
      if(v&&mixed)return {kind:"variant",mixed:true,fields:spelled(v),
        tag:v.name===mixed.payload?String(mixed.tag):mixed.name+"."+v.name};
      if(v&&this.space.recordCases?.(t)?.ordered&&t.def.kind==="enum")
        return {kind:"variant",fields:spelled(v),tag:String(t.def.cases.indexOf(v))};
      if(v)return unitEnum(t)?{kind:"constant",ts:(this.space.recordCases?.(t)?.local??t.qualifiedName??ident(t.name))+"."+v.name}:
        {kind:"variant",tag:JSON.stringify(v.name),fields:spelled(v)};
      ensure(t.def.kind!=="enum"||names.length===1,"unverified external variant "+names.join("::"));
    }
    if(t.binding&&t.def?.kind==="struct"&&(names.length>1||this.space.ctx.scope.find(names)?.kind==="struct")){
      const resolved=this.space.named(names,t.args,this.vars);
      compatible(plain(t),resolved);
      return {kind:"struct",fields:spelled(t.def)};
    }
    if(names.length===1){
      if(name==="None"||name==="Some"||name==="Ok"||name==="Err"){
        ensure(this.space.ctx.scope.prelude(name),"shadowed constructor "+name);
        ensure((name==="None"||name==="Some"?t.name==="Option":t.name==="Result"),"pattern type "+name);
        return {kind:name==="None"?"none":name==="Some"?"some":name==="Ok"?"ok":"err"};
      }
      const item=this.items?.constants.get(name);
      if(item){
        ensure(item.ready,"forward reference to a block constant "+name);
        compatible(item.type,t);
        return {kind:"constant",ts:item.local};
      }
      if(this.space.constants.has(name)){
        compatible(this.space.constants.get(name)!,t);
        return {kind:"constant",ts:ident(name)};
      }
      if(!t.binding&&(t.name===name||name==="Self"&&this.vars.get(name)?.name===t.name)&&t.def?.kind==="struct")
        return {kind:"struct",fields:spelled(t.def)};
      const prior=this.space.ctx.scope.find(names);
      ensure(!prior||prior.kind==="mod"||prior.kind==="type"||prior.kind==="trait"||prior.kind==="enum",
        "unhandled pattern binding "+name);
      return;
    }
    const en=this.findType({segments:names.slice(0,-1),args:p.args.slice(0,-1)},t);
    compatible(t,en);
    const v=variant(t,name);
    ensure(v,"missing variant "+name);
    return unitEnum(t)?{kind:"constant",ts:ident(t.name)+"."+name}:
      {kind:"variant",tag:JSON.stringify(name),fields:spelled(v)};
  }
  ops():MatchOps<Term>{
    return {
      fresh:()=>this.fresh(),equal:same,compact:true,
      compare:(v,op,rhs)=>v.type.name==="char"&&op!=="==="?
        v.ts+".codePointAt(0)! "+op+" "+rhs+".codePointAt(0)!":undefined,
      resolve:(p,t)=>this.patternPath(p,t),
      literal:(word,negative,type)=>checked(rustLiteral(word,type,negative),type).ts,
      field:(t,k,path)=>{
        const name=path?.segments.at(-1);
        const imported=path&&this.items?.imports.resolve(path,this,t);
        const selected=imported?.entry??(path&&t.binding?this.space.inputVariant(t,path.segments):name?variant(t,name):undefined);
        const field=name==="Some"&&t.name==="Option"||name==="Ok"&&t.name==="Result"?{type:t.args[0]}:
          name==="Err"&&t.name==="Result"?{type:t.args[1]}:
          this.space.field(t,String(k),selected?.fields);
        return t.borrow?{...field,type:borrowed(field.type,t.borrow)}:field;
      },
      bind:(name,p,source)=>{
        const mutable=p.mutable;
        const type=p.byRef?borrowed(source.type,p.mutable?"mut":"shared"):source.type;
        if(p.byRef&&mutable){
          ensure(source.mutable&&!scalar(type.name),"mutable scalar alias");
          return {...value(type,source.ts,true),alias:true};
        }
        return value(type,this.local(name),mutable||type.borrow==="mut");
      },
      tuple:t=>{ensure(t.name==="tuple"||t.name==="()","tuple expected");return t.args.length;},
      slice:t=>{
        ensure(["slice","array"].includes(t.name),"expected an array or slice pattern");
        const project=(item:Term)=>t.borrow?borrowed(item,t.borrow):item;
        return {element:project(t.args[0]),rest:project(term("slice",t.args[0])),length:t.length};
      },
      deref:(v,m)=>{
        ensure(v.type.borrow&&(!m||v.type.borrow==="mut"),"invalid reference pattern");
        return value(plain(v.type),v.ts,m);
      }
    };
  }
  protected install(arm:MatchArm<Term>){
    for(const [name,v] of arm.bindings)this.bind(name,v);
    return arm.declarations;
  }
  // A direct tuple of plain bindings can be received in place. Nested
  // patterns and aliases still need the stable temporary in the body.
  private parameter(p:Pattern,init:Value,prologue:Row){
    if(p.kind!=="tuple"){
      if(p.kind!=="wild")prologue.push(...this.pattern(p,init));
      return init.ts;
    }
    const plan=matchPattern(p,init,this.ops()),arm=plan.arms[0];
    ensure(plan.arms.length===1&&arm.condition==="true","refutable parameter pattern");
    const declarations=this.install(arm);
    if(!plan.setup.length&&arm.tuple)return arm.tuple;
    prologue.push(...plan.setup,...declarations);
    return init.ts;
  }
  pattern(p:Pattern,init:Value,annotation?:Term){
    if(p.kind==="binding"&&!p.sub&&!p.byRef&&!p.pinned){
      const id=this.local(p.name);
      if(p.mutable&&ownedString(init.type)&&!init.type.borrow){
        const cls=this.space.helper("$String");
        this.names.add(id);
        this.bind(p.name,{...value(init.type,id+".text",true),stringPlace:id});
        const storage=init.stringPlace??cls+(init.ts==='""'?".new()":".from("+init.ts+")");
        return ["let "+id+" = "+storage+";"];
      }
      this.bind(p.name,value(init.type,id,p.mutable||init.type.borrow==="mut"));
      return ["let "+id+(annotation?": "+this.space.spelling(annotation):"")+" = "+init.ts+";"];
    }
    if(p.kind==="wild")return [init.ts+";"];
    const plan=matchPattern(p,init,this.ops());
    ensure(plan.arms.length===1&&plan.arms[0].condition==="true","refutable local pattern");
    return [...plan.setup,...this.install(plan.arms[0])];
  }
  // A local variable occupies the Rust value namespace. A module with
  // the same name is still visible in a qualified path. Only use it when
  // the local's emitted JS binding does not shadow the actual import.
  protected shadowed(p:Path){
    const name=p.segments[0],local=this.locals.get(name);
    return !!local&&(p.segments.length===1||local.ts===ident(name)||this.space.ctx.scope.find([name])?.kind!=="mod");
  }
  protected path(p:Path,want?:Term):Value{
    const key=p.segments.join("::");
    ensure(p.segments.length===1||!this.shadowed(p),"shadowed namespace "+p.segments[0]);
    const none=noneValue(this.space,this.vars,p,want);
    if(none)return none;
    ensure(!p.qualifier&&!p.args.some(a=>a.length),"unhandled value type arguments "+key);
    const local=this.locals.get(identifierName(key));
    if(local){
      ensure(!delayedClosures.has(local),"need a direct call to infer closure "+key);
      if(want)expectInteger(local,want);
      readerMove(p,local,this.inside.loop,this.readerFrame);
      return local;
    }
    const imported=this.items?.imports.resolve(p,this,want);
    if(imported){
      ensure(imported.entry.form==="unit","payload required "+key);
      return value(imported.type,imported.read());
    }
    const item=this.items?.constants.get(key);
    if(item){
      ensure(item.ready,"forward reference to a block constant "+key);
      return value(item.type,item.local);
    }
    const block=this.items?.functions.get(key);
    if(block){
      ensure(!block.sig.fn.params.length,"generic local function value "+key);
      return value(term("fn",...block.sig.args,block.sig.result),block.local);
    }
    const constant=this.space.constants.get(key);
    if(constant)return value(constant,ident(key)+(this.space.copiedConstants.has(key)?".clone()":""));
    const fn=this.space.functions.get(key);
    if(want?.name==="fn"&&want.callbackRegions?.length&&!want.callKind&&!want.borrow){
      if(fn)return value(functionItem(fn,want),ident(key));
      const service=this.space.inputFunction(p.segments);
      if(service)return value(functionItem(service.signature,want),service.local);
    }
    if(fn&&!fn.fn.params.length)return value(term("fn",...fn.args,fn.result),ident(key));
    if(key==="None"&&this.space.ctx.scope.prelude(key)){
      ensure(want?.name==="Option","missing Option target");
      return value(want,this.space.helper(key));
    }
    const external=this.space.inputConstant?.(p.segments);
    if(external)return external;
    if(p.segments.length>1&&this.space.ctx.scope.find(p.segments)?.kind!=="struct"){
      const type=this.findType({segments:p.segments.slice(0,-1),args:p.args.slice(0,-1)},want);
      const id=p.segments.at(-1)!;
      const v=type.binding?this.space.inputVariant(type,p.segments):variant(type,id);
      ensure(v?.form==="unit","unresolved constant "+key);
      const mixed=this.space.numericCases?.(type);
      if(mixed)return value(type,mixed.name+"."+v.name);
      if(type.binding&&!unitEnum(type)){
        const ctor=this.space.inputConstructor(type,p.segments.slice(0,-1),v);
        ensure(ctor,"missing unit variant "+key);
        return value(type,ctor);
      }
      return value(type,(type.qualifiedName??ident(type.name))+"."+id);
    }
    const type=this.findType(p,want);
    ensure(type.def?.kind==="struct"&&type.def.form==="unit","unresolved name "+key);
    const ctor=type.binding?this.space.inputConstructor(type,p.segments):"new "+ident(type.name);
    ensure(ctor,"missing unit struct "+key);
    return value(type,ctor+"()");
  }
  protected witnesses(_sig:Signature,_concrete:Variables):Row{return [];}
  protected arguments(fn:Signature,args:Expr[],out:Row,want?:Term,concrete:Variables=new Map()){
    ensure(fn.args.length===args.length,"E0061 argument count for "+fn.fn.name);
    const generics=new Set([...fn.fn.params.map(parameterId),...fn.inputRegions??[]]);
    const infer=(t:Term):boolean=>!!(t.parameter&&generics.has(t.name)&&!concrete.has(t.name))||t.args.some(infer);
    if(want&&infer(fn.result))unify(concrete,fn.result,want);
    const provided:Term[]=[];
    const values=args.map((v,i)=>{
      const expected=substitute(fn.args[i],concrete);
      const iterator=fn.args[i].iteration;
      if(iterator){
        const arg=this.expr(v,out);
        const formal=substitute(iterator,concrete);
        const found=coerceIterator(this.space,arg,formal);
        unify(concrete,fn.args[i],arg.type);
        if(fn.verify)provided.push(arg.type);
        return found.ts;
      }
      const callable=callSignature(fn.args[i],fn.vars);
      if(callable){
        const pattern=substitute(callable,concrete);
        const inputs=pattern.args.slice(0,-1),ret=pattern.args.at(-1)!;
        const hint=inputs.some(infer)?undefined:infer(ret)?{...pattern,args:[...inputs,term("_")]}:pattern;
        const arg=this.expr(v,out,v.kind==="closure"?hint:undefined);
        const actual=callSignature(arg.type,this.vars);
        ensure(actual,"non-callable argument "+i+" to "+fn.fn.name);
        checkCallKind(actual,pattern);
        if(infer(callable))unify(concrete,callable,actual);
        // Reapply inference to the signature, never to its substituted
        // form. An outer O can have the same name as the receiver's O.
        compatible(actual,substitute(callable,concrete));
        if(fn.args[i].parameter)unify(concrete,fn.args[i],arg.type);
        if(fn.verify)provided.push(arg.type);
        return arg.ts;
      }
      if(fn.forwardInputs&&fn.verify&&forwardedInput(fn.conversions?.get(i))){
        const input=this.expr(v,out);
        // Only a literal proves 'static here. Never extend a borrow from
        // an arbitrary parameter to meet a From<&'static str> requirement.
        const type:InferredTerm=v.kind==="literal"&&input.type.name==="str"&&input.type.borrow==="shared"?
          {...input.type,lifetime:{...term("$static"),region:true}}:input.type;
        provided.push(type);
        return input.ts;
      }
      const arg=infer(expected)?coerceSlice(this.expr(v,out),expected):
        this.expr(v,out,expected,false,undefined,fn.conversions?.get(i));
      // Only a method receiver gets an implicit mutable borrow. A normal
      // function argument must already be &mut, even for a writable place.
      ensure(expected.borrow!=="mut"||arg.type.borrow==="mut","E0308 expected mutable reference for "+fn.fn.name);
      if(infer(expected))unify(concrete,expected,arg.type,generics);
      if(fn.verify)provided.push(arg.type);
      return arg.ts;
    });
    ensure(!infer(fn.result),"E0282 missing generic argument to "+fn.fn.name);
    fn.verify?.(concrete,provided);
    values.push(...this.witnesses(fn,concrete));
    return {args:"("+values.join(", ")+")",result:substitute(fn.result,concrete)};
  }
  // A tuple constructor and a function whose lifetime appears only in
  // its result need a destination type. Instantiate the callback's local
  // binders at this call. An input-derived lifetime must instead travel
  // through the callee's own argument inference.
  private callbackContext(x:Expr,param:Term,regions:ReadonlySet<string>):Term|undefined{
    if(x.kind==="group")return this.callbackContext(x.inner,param,regions);
    const path=x.kind==="call"&&x.callee.kind==="path"?x.callee.path:x.kind==="struct"?x.path:undefined;
    if(!path||path.qualifier||path.args.some(g=>g.length))return;
    const key=path.segments.join("::");
    if(this.locals.has(key))return;
    const fn=this.items?.functions.get(key)?.sig??this.space.functions.get(key);
    if(fn){
      const free=new Set(fn.fn.params.filter(p=>p.kind==="lifetime").map(parameterId));
      const mark=(t:Term)=>{if(t.parameter)free.delete(t.name);t.args.forEach(mark);};
      fn.args.forEach(mark);
      const accepts=(t:Term,result:Term):boolean=>t.parameter&&regions.has(t.name)?
        !!result.parameter&&free.has(result.name):
        t.args.length===result.args.length&&t.args.every((a,i)=>accepts(a,result.args[i]));
      if(!accepts(param,fn.result))return;
    }else if(param.def?.kind!=="struct"||param.name!==key&&param.qualifiedName!==path.segments.map(ident).join("."))return;
    return substitute(param,new Map(Array.from(regions,k=>[k,{...term("$_"),region:true}])));
  }
  private invoke(callback:Value,args:Expr[],out:Row,name:string,local:boolean){
    const infer=delayedClosures.get(callback);
    if(infer&&callback.type.name==="closure"){
      ensure(local,"non-local closure inference");
      const initial=callback.type,actual=args.map(x=>this.expr(x,out));
      ensure(callback.type===initial,"nested call to unresolved closure "+name);
      infer(actual.map(v=>v.type));
      return value(callback.type.args.at(-1)!,callback.ts+"("+actual.map(v=>v.ts).join(", ")+")");
    }
    const type=callSignature(callback.type,this.vars)??boxedSignature(this.space,callback.type);
    ensure(type&&type.args.length===args.length+1,"non-callable "+name);
    if(type.callKind==="FnMut")ensure(callback.mutable&&callback.type.borrow!=="shared","immutable callback "+name);
    if(type.callKind==="FnOnce"){
      ensure(local&&!callback.type.borrow&&!this.consumed.has(callback)&&!this.inside.loop,"reused consuming callback "+name);
      this.consumed.add(callback);
    }
    const regions=new Set(type.callbackRegions);
    const bound=(t:Term):boolean=>!!t.parameter&&regions.has(t.name)||t.args.some(bound);
    const inferred:Variables=new Map();
    const inputs=args.map((v,i)=>{
      const param=type.args[i],late=regions.size>0&&bound(param);
      const arg=late?coerceSlice(this.expr(v,out,this.callbackContext(v,param,regions)),param):this.expr(v,out,param);
      if(infer)exact(arg.type,param);
      if(late){
        unify(inferred,param,arg.type,regions);
        if(!type.callKind)exact(arg.type,substitute(param,inferred));
      }
      ensure(param.borrow!=="mut"||arg.type.borrow==="mut","expected mutable callback argument "+i);
      return arg.ts;
    });
    const result=type.args.at(-1)!;
    return value(regions.size?substitute(result,inferred):result,callback.ts+"("+inputs.join(", ")+")");
  }
  protected call(p:Path,args:Expr[],out:Row,want?:Term):Value{
    const names=p.segments,key=names.join("::"),n=names.at(-1)!;
    ensure(names.length===1||!this.shadowed(p),"shadowed callable namespace "+names[0]);
    const standard=construct(this.space,this.vars,p,args,out,want,(x,o,t)=>this.expr(x,o,t));
    if(standard)return standard;
    const fish=p.args.at(-1)!.map(a=>this.space.annotation(a,this.vars));
    ensure(!p.qualifier,"qualified call "+key);
    const built=containerCall(this.space,p,args,this.vars,want,(x,t,loan)=>this.expr(x,out,t,false,loan?"pointer":undefined));
    if(built)return built;
    const local=this.locals.get(key);
    if(local){
      ensure(!fish.length,"unexpected callback parameters");
      return this.invoke(local,args,out,key,true);
    }
    const imported=this.items?.imports.resolve(p,this,want);
    if(imported){
      const {entry,type}=imported;
      ensure(entry.form==="tuple"&&entry.fields.length===args.length,"tuple constructor "+key);
      const list=args.map((v,i)=>this.expr(v,out,this.space.field(type,String(i),entry.fields).type).ts);
      return value(type,imported.read()+"("+list.join(", ")+")");
    }
    const block=this.items?.functions.get(key);
    const target=block?.sig??this.space.functions.get(key);
    ensure(!this.items?.constants.has(key),"block constant is not callable "+key);
    const service=target||names[0]==="Self"||this.space.local.has(names[0])?undefined:this.space.inputFunction(names);
    const fn=target??service?.signature;
    if(fn){
      const typed=new Map<string,Term>();
      if(fish.length){
        ensure(fish.length===fn.fn.params.length,"E0107 type argument count");
        fn.fn.params.forEach((p,i)=>typed.set(parameterId(p),fish[i]));
      }
      const a=this.arguments(fn,args,out,want,typed);
      return value(a.result,(block?.local??service?.local??ident(key))+types(fish.map(t=>this.space.spelling(t)))+a.args);
    }
    if(!fish.length&&["Ok","Err","Some"].includes(key)&&this.space.ctx.scope.prelude(key)){
      const opt=key==="Some",err=key==="Err";
      ensure(args.length===1,"constructor "+key+" expects one argument");
      ensure(!want||want.name===(opt?"Option":"Result"),"unexpected "+key);
      const arg=this.expr(args[0],out,want?.args[err?1:0]);
      ensure(!opt||!["Option","()"].includes(arg.type.name),"ambiguous nullable Option");
      const t=want??(opt?term("Option",arg.type):err?term("Result",never,arg.type):term("Result",arg.type,never));
      return value(t,this.constructorName(key,t)+"("+arg.ts+")");
    }
    let type:Term,variantName:string|undefined;
    if(names.length>1&&this.space.ctx.scope.find(names)?.kind!=="struct"){
      type=this.findType({segments:names.slice(0,-1),args:p.args.slice(0,-1)},want);
      if(n==="new"&&!args.length&&!fish.length&&type.def?.kind==="type"){
        const call=this.space.sequenceConstructor?.(type,names.slice(0,-1));
        if(call)return value(type,call);
      }
      const remote=type.binding&&!variant(type,n)?this.space.inputStatic(type,names.slice(0,-1),n):undefined;
      const method=type.binding?remote?.signature:this.space.methods.get(type.name)?.items.get(n);
      if(method){
        ensure(!method.fn.receiver&&(!fish.length||method.fn.params.length===fish.length),"expected associated function "+key);
        const params=remote?new Map<string,Term>():argumentsOf(type);
        fish.forEach((t,i)=>params.set(parameterId(method.fn.params[i]),t));
        const a=this.arguments(method,args,out,want,params);
        const explicit=fish.length?types([...type.args,...fish].map(v=>this.space.spelling(v))):"";
        return value(a.result,(remote?.local??ident(type.name)+"."+n)+explicit+a.args);
      }
      variantName=n;
    }else type=this.findType(p,want);
    const selected=variantName?(type.binding?this.space.inputVariant(type,names):variant(type,variantName)):undefined;
    const shape=variantName?selected:type.def?.kind==="struct"?type.def:undefined;
    ensure(shape?.form==="tuple"&&shape.fields.length===args.length,"tuple constructor "+key);
    const list=args.map((v,i)=>this.expr(v,out,this.space.field(type,String(i),shape.fields).type).ts);
    const ctor=type.binding?this.space.inputConstructor(type,variantName?names.slice(0,-1):names,selected):
      variantName?ident(type.name)+"."+variantName:"new "+ident(type.name);
    ensure(ctor,"missing tuple constructor "+key);
    return value(type,ctor+"("+list.join(", ")+")");
  }
  protected method(input:Value,name:string,args:Expr[],typeArgs:Row[],out:Row,want?:Term):Value{
    const {type,ts}=input;
    if(type.def?.kind==="type"){
      const target=this.space.sequenceAlias?.(type);
      if(target)return this.method({...input,type:target},name,args,typeArgs,out,want);
    }
    if(type.container){
      ensure(!typeArgs.length,"generic container operation "+name);
      const vector=containerVector(input,name);
      if(vector)return this.method(vector,name,args,typeArgs,out,want);
      const direct=containerMethod(this.space,input,name,args,(x,t)=>this.expr(x,out,t),()=>this.fresh());
      if(direct)return direct;
      const mutable=["iter_mut","get_mut","first_mut","last_mut","reverse"].includes(name);
      const target=pointerTarget(input)??containerView(input,mutable);
      ensure(target&&name!=="into_iter","unverified container operation "+name);
      return underLease(target,this.method(target,name,args,typeArgs,out,want));
    }
    if(boxed(type)){
      if(!args.length&&!typeArgs.length&&(name==="as_ref"||name==="as_mut")){
        const mut=name==="as_mut",item=type.args[0];
        ensure(!mut||input.mutable&&type.borrow!=="shared"&&!scalar(item.name)&&!item.borrow,
          "mutable Box reference requires a shared place");
        return value(borrowed(item,mut?"mut":"shared"),mut?write(input):ts,mut);
      }
      ensure(name!=="clone","Box clone requires Clone");
      return this.method({...input,type:unboxed(type)},name,args,typeArgs,out,want);
    }
    const sig=type.binding?this.space.inputMethod(type,name,!!input.mutable):
      type.parameter?this.space.parameterMethod?.(type,name):this.space.methods.get(type.name)?.items.get(name);
    if(sig){
      const receiver=sig.fn.receiver;
      ensure(receiver&&!typeArgs.length,"expected method "+name);
      if(receiver.kind==="mut")ensure(input.mutable,"E0596 expected mutable receiver");
      if(receiver.kind==="owned"&&(input.write||input.lease))ensure(copy(type),"E0507 cannot move out of Deref");
      const a=this.arguments(sig,args,out,want,type.binding?new Map():argumentsOf(type));
      const base=receiver.kind==="mut"?write(input):ts;
      const target=base+(sig.path??"");
      const call=sig.traitGuard?"("+target+" satisfies "+sig.traitGuard+")":target;
      // An owned result is a fresh temporary at the next method call.
      // A following let binding independently applies its own mutability.
      const mutable=a.result.borrow==="mut"||!a.result.borrow&&!!a.result.binding;
      return value(a.result,call+"."+name+a.args,mutable);
    }
    const iter=iteratorMethod(this.space,input,name,args,typeArgs,out,want,(x,o,t)=>this.expr(x,o,t),this.vars);
    if(iter)return iter;
    ensure(!typeArgs.length,"method type arguments for "+name);
    if(name==="clone"&&!args.length&&!type.def&&!type.parameter&&!type.binding&&scalar(type.name))return value(plain(type),ts);
    throw SyntaxError("unresolved method "+show(type)+"."+name);
  }
  private record(x:Extract<Expr,{kind:"struct"}>,out:Row,want?:Term){
    ensure(!x.defaults,"default record fields");
    const p=x.path,n=p.segments.at(-1)!;
    const imported=this.items?.imports.resolve(p,this,want);
    const choice=!!imported||p.segments.length>1&&(want?.def?.kind==="enum"&&this.space.ctx.scope.find(p.segments)?.kind!=="struct"||
      this.space.local.get(p.segments.slice(0,-1).join("::"))?.kind==="enum"||this.space.ctx.scope.variant(p.segments));
    const local=!choice&&!p.qualifier&&p.segments.length===1&&!p.args[0].length&&want?.name!==n?
      this.space.local.get(n):undefined;
    // Resolve omitted local type arguments from the fields, preserving the
    // order of evaluation. Distinct holes prevent e.g. an outer T being
    // mistaken for the record's own T.
    const slots:Variables=new Map(),holes=new Set<string>();
    if(local?.kind==="struct"&&local.params.length){
      ensure(local.params.every(p=>p.kind==="type"&&!p.default&&!p.bounds.length&&!p.attrs.length)&&!local.predicates.length,
        "unresolved record arguments "+n);
      for(const p of local.params)holes.add("$infer"+parameterId(p));
    }
    const open=(t:Term):boolean=>!!t.parameter&&holes.has(t.name)||t.args.some(open);
    const t=holes.size?this.space.named([n],[...holes].map(k=>({...term(k),parameter:true})),this.vars):
      imported?.type??this.findType(choice?{segments:p.segments.slice(0,-1),args:p.args.slice(0,-1)}:p,want);
    const selected=imported?.entry??(choice?(t.binding?this.space.inputVariant(t,p.segments):variant(t,n)):undefined);
    const def=choice?selected:t.def?.kind==="struct"?t.def:undefined;
    ensure(def&&def.form==="struct","expected a record "+n);
    const assigned=new Set<string>();
    const fields=x.fields.map(f=>{
      ensure(!assigned.has(f.name)&&!f.attrs.length,"duplicate or attributed field "+f.name);
      assigned.add(f.name);
      const pattern=this.space.field(t,f.name,def.fields).type;
      const field=substitute(pattern,slots);
      const v=f.value?this.expr(f.value,out,open(field)?undefined:field):this.locals.get(f.name);
      ensure(v,"unknown field value "+f.name);
      if(open(field))unify(slots,pattern,v.type);
      compatible(v.type,substitute(pattern,slots));
      return v.ts===f.name?f.name:f.name+": "+v.ts;
    });
    if(holes.size){
      ensure([...holes].every(k=>slots.has(k)),"E0282 missing type argument to "+n);
      t.args=t.args.map(a=>substitute(a,slots));
    }
    if(x.base){
      // Rust evaluates named initializers first. A rest expression can
      // only be moved to the front for a read of a stable local.
      ensure(x.base.kind==="path"&&!choice,"nontrivial record rest");
      const rest=this.expr(x.base,out,t);
      ensure(!rest.mutable,"mutable record rest");
      fields.unshift("..."+rest.ts);
    }else ensure(assigned.size===def.fields.length,"incomplete "+n);
    const init="{ "+fields.join(", ")+" }";
    if(imported)return value(t,imported.read()+"("+init+")");
    if(t.binding){
      if(x.base)for(const f of def.fields)this.space.field(t,f.name,def.fields);
      const ctor=this.space.inputConstructor(t,choice?p.segments.slice(0,-1):p.segments,selected);
      return value(t,ctor?ctor+"("+init+")":init);
    }
    const constructor=this.space.methods.has(t.name);
    return value(t,choice?ident(t.name)+"."+n+"("+init+")":constructor?"new "+ident(t.name)+"("+init+")":init);
  }
  protected macro(e:Extract<Expr,{kind:"macro"}>,out:Row,want?:Term):Value{
    const {path:{segments},input}=e;
    const name=segments.join("::"),scope=this.space.ctx.scope;
    const vec=vectorMacro(this.space,e,out,want,(x,o,t)=>this.expr(x,o,t),parseArg);
    if(vec)return vec;
    ensure(scope.prelude(name)&&!scope.macro(segments),"unsupported macro "+name);
    if(name==="matches"){
      const [x,p,...extra]=parts(input,true);
      ensure(x&&p&&!extra.length,"expected matches! input");
      const pattern=readPattern(p),expr=parseArg(x),subject=this.expr(expr,out,undefined,"implicit"),ops=this.ops();
      const a=matchPattern(pattern,subject,ops);
      ensure(!a.arms.some(v=>v.declarations.length),"unexpected guard bindings");
      if(a.setup.length&&!a.arms.some(v=>v.bindings.size)){
        const compact=enumMatches(this.space,this.names,ops,expr,subject,pattern);
        if(compact)return value(bool,compact);
      }
      const test=a.arms.map(v=>"("+v.condition+")").join(" || ");
      return value(bool,a.setup.length?"(() => "+brace([...a.setup,"return "+test+";"]) +")()":"("+test+")");
    }
    const args=parts(input,true).map(parseArg);
    if(name==="assert"||name==="assert_eq"){
      ensure(args.length===(name==="assert"?1:2),"assertion with additional fields");
      const v=this.expr(args[0],out,name==="assert"?bool:undefined);
      const list=[v.ts];
      if(name==="assert_eq"){
        ensure(scalar(v.type.name)||unitEnum(v.type),"equality needs PartialEq");
        list.push(this.expr(args[1],out,v.type).ts);
      }
      return value(unit,this.space.helper(name)+"("+list.join(", ")+")");
    }
    throw SyntaxError("unsupported macro "+name);
  }
  private closure(x:Extract<Expr,{kind:"closure"}>,want?:Term,annotate=false):Value{
    ensure(!Array.from(this.locals.values()).some(v=>v.lease||v.handle),"unverified guard capture");
    const fn=want?.name==="fn"?want:undefined;
    if(fn)ensure(x.params.length===fn.args.length-1,"closure arity");
    const ret=fn?.args.at(-1);
    const result=x.result?this.space.annotation(x.result,this.vars):ret?.name==="_"?undefined:ret;
    const sub=this.fork(result??unit);
    sub.readerFrame={};
    const snapshots=new Map<string,string>();
    if(x.move||fn?.callKind==="Fn"){
      for(const [key,v] of sub.locals){
        if(!v.mutable)continue;
        if(!x.move){
          sub.locals.set(key,{...v,mutable:false,write:undefined});
          continue;
        }
        // A move closure owns a copy of captured Copy scalars. Defer
        // recording the copy until actual name resolution reaches it:
        // arguments and patterns inside the closure can shadow this name.
        const saved=sub.fresh();
        sub.locals.set(key,{type:v.type,mutable:fn?.callKind!=="Fn",get ts(){
          ensure(!v.write&&!v.type.borrow&&!v.type.binding&&!v.type.def&&!v.type.parameter&&
            (numeric(v.type.name)||v.type.name==="char"||v.type.name==="bool"),
            "unsupported move capture "+key);
          snapshots.set(saved,v.ts);
          return saved;
        }});
      }
    }
    sub.tail=undefined;
    sub.returning=undefined;
    sub.inside.loop=0;
    sub.inside.expression=false;
    const types:Term[]=[],prologue:Row=[];
    const args=x.params.map((r,i)=>{
      const p=readPatternParameter(r),ty=p.annotation?this.space.annotation(p.annotation,this.vars):fn?.args[i];
      ensure(ty&&!p.attrs?.length,"closure argument");
      if(fn)compatible(ty,fn.args[i]);
      const binding=p.pattern;
      let n:string;
      if(binding.kind==="binding"&&!binding.sub&&!binding.byRef&&!binding.pinned){
        n=sub.local(binding.name);
        sub.bind(binding.name,value(ty,n,binding.mutable||ty.borrow==="mut"));
      }else{
        n=sub.parameter(binding,value(ty,sub.fresh(),ty.borrow==="mut"),prologue);
      }
      types.push(ty);
      return n+(annotate||p.annotation||fn?.callbackRegions?.length?": "+this.space.spelling(ty):"");
    });
    const out=prologue;
    let ty:Term,code:string;
    if(x.body.kind==="block"){
      ensure(!x.body.modifier&&!x.body.label,"modified closure block");
      if(!result)sub.returning=sub.tail={};
      code=brace([...out,...sub.statements(x.body.statements,true)]);
      ty=result??sub.tail?.type??unit;
    }else{
      const v=sub.expr(x.body,out,result);
      ty=v.type;
      code=out.length?brace([...out,"return "+v.ts+";"]):v.ts.startsWith("{")?"("+v.ts+")":v.ts;
    }
    const params=args.length===1&&!args[0].includes(":")&&!args[0].startsWith("[")&&!x.result?args[0]:"("+args.join(", ")+")";
    const binder=fn?.callbackRegions?.length?"<"+fn.callbackRegions.join(", ")+">":"";
    const arrow=binder+params+(x.result?": "+this.space.spelling(ty):"")+" => "+code;
    const output=term("fn",...types,ty);
    if(binder)output.callbackRegions=fn!.callbackRegions;
    if(!snapshots.size){
      const fn=value(output,arrow);
      if(!out.length&&args.length===1&&code===args[0])fn.identity=true;
      return fn;
    }
    const saved=Array.from(snapshots,([name,source])=>"let "+name+" = "+source+";");
    return value(output,"((): "+this.space.spelling(output)+" => "+brace([...saved,"return "+arrow+";"])+")()");
  }
  expr(x:Expr,out:Row,want?:Term,place:boolean|"implicit"=false,context?:ContainerContext,conversion?:RecordBinding):Value{
    ensure(x.kind!=="macro"||!this.items?.macros.has(x),"value use of block macro");
    const before=out.length;
    this.order.exits(x);
    let v=coerceContainer(this.evaluate(x,out,want),want);
    if(x.kind==="macro"&&x.input.includes("?"))ensure(before===out.length,"try in a deferred macro argument");
    if(x.kind==="index"&&x.index.kind==="range"&&v.type.name==="str")ensure(place===true,"cannot move an unsized str");
    // Comparisons, read-only patterns and format arguments borrow their
    // operands implicitly. Guard lifetimes must still be checked.
    if(place!==true)v=leaseResult(v,context,before===out.length);
    v=handleResult(this.space,v,place===true,context);
    if(v.write&&!place)ensure(copy(v.type),"E0507 cannot move out of Deref");
    if(conversion&&want&&v.type.name!=="!"&&this.space.convertArgument){
      if(forwardedInput(conversion))exact(v.type,want);
      else if(v.type.borrow||!same(v.type,want))
        v=this.space.convertArgument({...v,ts:group(x,v.ts)},want,conversion);
    }
    if(want?.opaqueIterator)v=coerceIterator(this.space,v,want);
    else if(!(x.kind==="closure"&&want?.name==="fn"&&want.args.at(-1)?.name==="_"))v=checked(v,want);
    if(x.kind==="path"&&context==="return"&&readerResult(v.type)){
      // The native stream Result has methods. Preserve only its Rust
      // variant and payload when joining it with an ordinary Result.
      const name=v.ts;
      v=value(v.type,"("+name+".ok ? "+this.constructorName("Ok",v.type)+"("+name+".value) : "+this.constructorName("Err",v.type)+"("+name+".error))");
    }
    if(!this.order.beforeExit(x)||x.kind==="try")return v;
    ensure(!v.write&&!v.lease&&!v.handle&&!v.assign&&!v.stringPlace&&x.kind!=="closure",
      "unverified place before try");
    const name=this.fresh();
    const annotation=["tuple","array","slice"].includes(v.type.name)||numeric(v.type.name)?": "+this.space.spelling(v.type):"";
    out.push("const "+name+annotation+" = "+v.ts+";");
    return {...v,ts:name};
  }
  protected indexValue(input:Value,index:Expr,_out:Row):Value|undefined{
    return textIndex(this.space,input,index,(x,o,t)=>this.expr(x,o,t));
  }
  protected evaluate(x:Expr,out:Row,want?:Term):Value{
    switch(x.kind){
      case "path":return this.path(x.path,want);
      case "try":return this.residual(x.value,out,want);
      case "literal":return rustLiteral(x.token,want);
      case "group":{
        const v=this.expr(x.inner,out,want,true);
        return nested(v,{...v,ts:"("+v.ts+")"},s=>"("+s+")");
      }
      case "struct":return this.record(x,out,want);
      case "tuple":{
        if(!x.items.length)return value(unit,"undefined");
        const values=x.items.map((v,i)=>this.expr(v,out,want?.args[i]));
        return value(term("tuple",...values.map(v=>v.type)),"["+values.map(v=>v.ts).join(", ")+"]");
      }
      case "array":{
        const vals=x.items.map(a=>this.expr(a,out,want?.args[0])),t=want?.args[0]??vals[0]?.type;
        ensure(!x.count&&t,"unsupported array initializer");
        vals.forEach(v=>compatible(v.type,t));
        const kind=want?.name==="slice"?want:{...term("array",t),length:vals.length};
        return value(kind,"["+vals.map(v=>v.ts).join(", ")+"]");
      }
      case "call":{
        const c=x.callee;
        if(c.kind==="path")return this.call(c.path,x.args,out,want);
        if(c.kind==="group"&&c.inner.kind==="field"){
          const fn=this.expr(c.inner,out,undefined,true);
          ensure(!fn.handle&&!fn.lease&&!fn.write,"invalid callable field");
          return this.invoke({...fn,ts:"("+fn.ts+")"},x.args,out,c.inner.key,false);
        }
        if(c.kind==="field"){
          const base=this.expr(c.base,out,undefined,true);
          // An owned call result is a temporary place in Rust. A method
          // may borrow it mutably even if no local binding was introduced.
          const temporary=c.base.kind==="call"&&!base.type.borrow&&!base.write&&!base.lease;
          const receiver=nested(base,{...base,mutable:temporary||base.mutable,ts:group(c.base,base.ts)},s=>group(c.base,s));
          return underLease(receiver,this.method(receiver,c.key,x.args,c.types,out,want));
        }
        throw SyntaxError("callee is not a path or method");
      }
      case "field":{
        let input=this.expr(x.base,out,undefined,true);
        const key=x.key;
        while(input.type.container)input=pointerTarget(input)??failField(key);
        ensure(!x.types.length,"field arguments");
        const raw=unboxed(input.type);
        if(key==="raw"&&(raw.indexed==="IndexVec"||raw.indexed==="IndexSlice")){
          const item=raw.args[1],view=value(term(raw.indexed==="IndexVec"?"Vec":"slice",item),input.ts);
          view.write=()=>{throw SyntaxError("cannot replace projected raw storage");};
          return underLease(input,view);
        }
        const field=this.space.field(raw,key);
        const name=field.name??key;
        const suffix=/^\d+$/.test(name)?"["+name+"]":"."+name;
        const result=value(field.type,group(x.base,input.ts)+(field.path??"")+suffix,
          input.mutable&&input.type.borrow!=="shared");
        if(input.write||field.write)result.write=()=>group(x.base,write(input))+(field.write?.()??"")+suffix;
        return underLease(input,result);
      }
      case "index":{
        let input=this.expr(x.base,out,undefined,true);
        while(input.type.container)input=pointerTarget(input)??containerView(input,false)??failField("index");
        input=cowView(input)??input;
        const t=input.type;
        const lookup=this.indexValue(input,x.index,out);
        if(lookup)return underLease(input,lookup);
        const keyed=t.indexed==="IndexVec"||t.indexed==="IndexSlice";
        ensure(keyed||["Vec","array","slice"].includes(t.name),"unsupported index "+t.name);
        const i=this.expr(x.index,out,keyed?t.args[0]:term("usize"));
        if(keyed){
          ensure(!i.type.borrow,"cannot index by reference");
          const item=t.args[1],mutable=input.mutable&&t.borrow!=="shared";
          const ordinal=this.space.indexOrdinal(i);
          const read=(s:string)=>this.space.helper("index")+"("+s+", "+ordinal+")";
          const slot=value(item,read(input.ts),mutable);
          slot.write=()=>{
            ensure(mutable,"cannot mutate shared indexed storage");
            return read(write(input));
          };
          if(mutable){
            slot.assign=rhs=>this.space.helper("setIndex")+"("+rhs+", "+write(input)+", "+ordinal+")";
          }
          return underLease(input,slot);
        }
        if(t.length!==undefined&&/^\d+$/.test(i.ts)&&Number(i.ts)<t.length){
          const render=(s:string)=>group(x.base,s)+"["+i.ts+"]";
          return underLease(input,nested(input,value(t.args[0],render(input.ts),input.mutable&&t.borrow!=="shared"),render));
        }
        if(input.write)ensure(copy(t.args[0]),"E0507 cannot move indexed Deref value");
        return underLease(input,value(t.args[0],this.space.helper("index")+"("+input.ts+", "+i.ts+")"));
      }
      case "unary":{
        if(x.op==="-"&&x.value.kind==="literal")return rustLiteral(x.value.token,want,true);
        const address=x.op==="&"||x.op==="& mut";
        const temporary=address&&(x.value.kind==="call"||x.value.kind==="macro");
        const context=temporary&&want?.borrow&&want.name==="Vec"?plain(want):
          address&&x.value.kind==="array"&&want?.borrow&&want.name==="slice"?
            {...term("array",want.args[0]),length:x.value.items.length}:undefined;
        const v=this.expr(x.value,out,context,address||x.op==="*"),type=v.type;
        if(x.op==="&"||x.op==="& mut"){
          ensure(!v.lease,"borrowed guard projection escapes");
          const mut=x.op==="& mut";
          if(temporary&&type.name==="Vec"&&!type.borrow&&!type.def&&!type.binding&&!type.parameter)
            return value(borrowed(type,mut?"mut":"shared"),v.ts,mut);
          if(mut&&v.stringPlace&&v.mutable&&ownedString(type))
            return value(borrowed(type,"mut"),v.stringPlace,true);
          ensure(!mut||v.mutable&&!scalar(type.name),"mutable reference requires a shared place");
          const ref=value(borrowed(type,mut?"mut":"shared"),mut?write(v):v.ts,mut);
          if(v.handle==="scoped")ref.handle="loan";
          return ref;
        }
        if(x.op==="*"&&ownedString(type)&&type.borrow==="mut")
          return underLease(v,{...value(plain(type),v.ts+".text",true),stringPlace:v.ts});
        if(x.op==="*"&&!type.borrow&&!type.binding&&type.name==="std.collections.EntrySlot"){
          const item=type.args[0];
          return underLease(v,value(item,v.ts+(numeric(item.name)&&!big(item.name)?".number":".value"),true));
        }
        if(x.op==="*"&&type.borrow)return underLease(v,nested(v,value(plain(type),v.ts,false),s=>s));
        if(x.op==="*"&&type.container){
          const target=pointerTarget(v)??containerView(v,false);
          ensure(target,"unsupported container dereference");
          return underLease(v,{...target,type:plain(target.type)});
        }
        if(x.op==="*"&&cowTarget(type))return value(cowTarget(type)!,v.ts+".as_ref()");
        if(x.op==="*"&&type.name==="Box")return underLease(v,nested(v,value(type.args[0],v.ts,v.mutable),s=>s));
        if(x.op==="-"&&numeric(type.name)&&!type.name.startsWith("u"))return value(type,"-"+(v.ts.startsWith("-")?"("+v.ts+")":group(x.value,v.ts)));
        if(x.op==="!"&&type.name==="bool")return value(bool,"!"+group(x.value,v.ts));
        if(x.op==="!"&&integer(type.name)&&!type.name.endsWith("size")){
          const raw=value(term("i32"),"~"+group(x.value,v.ts));
          return big(type.name)?type.name[0]==="i"?{...raw,type}:castNumber({...raw,type:term("i64")},type):
            castNumber(raw,type);
        }
        throw SyntaxError("unsupported unary "+x.op+show(type));
      }
      case "binary":{
        const compare=["&&","||","==","!=","<","<=",">",">="].includes(x.op);
        const target=compare||want?.name==="()"?undefined:want;
        const assign=!compare&&x.op.endsWith("=");
        const borrow=compare&&x.op!=="&&"&&x.op!=="||"?"implicit":false;
        // A plain assignment evaluates its RHS first. A use inside
        // that expression can determine the integer type of the place.
        if(x.op==="="&&x.lhs.kind==="unary"&&x.rhs.kind==="struct"){
          const update=tableUpdate(this.space,x.lhs,x.rhs,this.locals,p=>this.findType(p),(p,t)=>this.path(p,t));
          if(update)return update;
        }
        if(x.op==="="&&x.lhs.kind==="path"&&x.lhs.path.segments.length===1&&
            !x.lhs.path.qualifier&&!x.lhs.path.args.some(a=>a.length)){
          const place=this.locals.get(identifierName(x.lhs.path.segments[0]));
          if(place&&pendingInteger(place)){
            const rhs=this.expr(x.rhs,out);
            expectInteger(place,rhs.type);
            return underLease(rhs,scalarBinary(place,x.op,rhs,this.space));
          }
        }
        if(borrow){
          const [a,b]=x.lhs.kind==="literal"?[x.rhs,x.lhs]:[x.lhs,x.rhs];
          if(a.kind==="path"&&a.path.segments.length===1&&!a.path.qualifier&&
              !a.path.args.some(args=>args.length)&&b.kind==="literal"){
            const local=this.locals.get(identifierName(a.path.segments[0]));
            const test=compareInteger(local,b.token);
            if(local&&test!==undefined){
              const op=["==","!="].includes(x.op)?x.op+"=":x.op;
              return value(bool,(a===x.lhs?local.ts:test)+" "+op+" "+(a===x.lhs?test:local.ts));
            }
          }
        }
        let left=this.expr(x.lhs,out,target,assign||borrow);
        if(assign&&left.write)left={...left,ts:write(left)};
        if(x.op==="=="||x.op==="!="){
          const test=compareUnit(this.space,left.type,group(x.lhs,left.ts),x.rhs,x.op,p=>this.shadowed(p));
          if(test)return underLease(left,value(bool,test));
        }
        if((x.op==="&&"||x.op==="||")&&this.order.exits(x.rhs)){
          compatible(left.type,bool);
          const name=this.fresh(),branch:Row=[];
          const right=this.expr(x.rhs,branch,bool);
          out.push("let "+name+" = "+left.ts+";",
            "if ("+(x.op==="||"?"!":"")+name+") "+brace([...branch,name+" = "+right.ts+";"]));
          return value(bool,name);
        }
        if((x.op==="+"||x.op==="+=")&&ownedString(left.type)&&!left.type.borrow){
          ensure(!assign||left.mutable,"cannot append to immutable String");
          const rhs=this.expr(x.rhs,out,borrowed(term("str"),"shared"));
          return value(assign?unit:left.type,group(x.lhs,left.ts)+" "+x.op+" "+group(x.rhs,rhs.ts));
        }
        const cow=(t:Term)=>(cowTarget(t)??recordCowTarget(t))?.name==="str";
        const text=(t:Term)=>ownedString(t)||t.name==="str"&&!t.binding&&!t.def&&!t.parameter||cow(t);
        const strings=(x.op==="=="||x.op==="!=")&&text(left.type);
        const shift=[">>","<<",">>=","<<="].includes(x.op);
        const right=this.expr(x.rhs,out,shift||strings||compare&&left.type.binding?.indexType?undefined:left.type,borrow);
        if((x.op==="=="||x.op==="!=")&&this.space.numericCases?.(left.type)){
          const test=compareUnit(this.space,right.type,group(x.rhs,right.ts),x.lhs,x.op,p=>this.shadowed(p));
          if(test)return underLease(right,value(bool,test));
        }
        if(strings&&text(right.type)){
          const a=left.type,b=right.type;
          if(cow(a)||cow(b)){
            // alloc implements PartialEq on Cow<str>, String, str and
            // &str. The blanket reference impl borrows both sides.
            const literal=(t:Term)=>t.name==="str"&&t.borrow==="shared";
            ensure(!a.pointee&&!b.pointee&&a.borrow!=="mut"&&b.borrow!=="mut"&&
              (a.borrow===b.borrow||literal(a)||literal(b)),"unsupported Cow<str> comparison");
          }else if(a.name!==b.name){
            const s=a.name==="str"?a:b;
            ensure(s.borrow==="shared"&&!s.pointee,"expected a shared str");
          }
          const read=(e:Expr,v:Value)=>group(e,v.ts)+(cowTarget(v.type)?".as_ref()":
            ownedString(v.type)&&v.type.borrow==="mut"?".text":"");
          return underLease(left,value(bool,read(x.lhs,left)+" "+x.op+"= "+read(x.rhs,right)));
        }
        if(borrow){
          const result=recordComparison(this.space,left,x.op,right)??
            (x.op==="=="||x.op==="!="?this.space.equality?.({...left,ts:group(x.lhs,left.ts)},x.op,
              {...right,ts:group(x.rhs,right.ts)}):undefined);
          if(result)return underLease(left,underLease(right,result));
        }
        const operand=(e:Expr,v:Value):Value=>{
          const item={...v,ts:e.kind==="binary"||e.kind==="if"||e.kind==="cast"?"("+v.ts+")":v.ts};
          return compare?this.space.comparison(item):item;
        };
        if((unitEnum(left.type)||left.type.binding?.symbolType)&&(x.op==="=="||x.op==="!=")){
          return value(bool,left.ts+" "+x.op+"= "+right.ts);
        }
        return underLease(left,scalarBinary(operand(x.lhs,left),x.op,operand(x.rhs,right),this.space));
      }
      case "range":{
        ensure(x.op==="..","unsupported inclusive cursor");
        const {first,last}=this.bounds(x,out,want&&boundedRange(want)?want.args[0]:undefined,true);
        return this.range(first,last,want);
      }
      case "cast":return castNumber(this.expr(x.value,out),this.space.annotation(x.target,this.vars));
      case "macro":return this.macro(x,out,want);
      case "closure":return this.closure(x,want);
      case "if":case "block":case "match":{
        const body=this.fork();
        body.tail={type:want};
        body.inside.expression=true;
        body.inside.loop=0;
        const code=brace(body.control(x,true));
        // Without a contextual return type TypeScript widens a tuple
        // literal into an array whose elements are the union of the slots.
        const type=body.tail.type??unit;
        const result=type.name==="tuple"?": "+this.space.spelling(type):"";
        return value(type,"(()"+result+" => "+code+")()");
      }
      default:throw SyntaxError("unsupported expression "+x.kind);
    }
  }
  private condition(test:Expr,inner:BodyExpressions,out:Row){
    if(test.kind!=="bind")return {condition:this.expr(test,out,bool).ts,decls:[]};
    const v=this.expr(test.value,out);
    const p=readPattern(test.pattern),ops=inner.ops(),result=matchPattern(p,v,ops);
    ensure(result.arms.length===1,"branching let condition");
    const arm=result.arms[0];
    // In if let Some(x) = x a stable immutable local already narrows
    // to the payload. Give its shadow the checked Rust binding type.
    if(!v.mutable&&!v.handle&&!v.lease&&v.type.name==="Option"&&test.value.kind==="path"&&
        test.value.path.segments.length===1&&p.kind==="ctor"&&p.items.length===1&&
        p.items[0].kind==="binding"&&!p.items[0].sub&&!p.items[0].byRef&&!p.items[0].mutable&&
        ops.resolve(p.path,v.type)?.kind==="some"){
      const name=identifierName(p.items[0].name),binding=arm.bindings.get(name);
      if(binding&&!binding.mutable&&test.value.path.segments[0]===name&&this.locals.get(name)?.ts===v.ts){
        inner.bind(name,value(binding.type,v.ts,false));
        return {condition:v.ts+" !== null",decls:[]};
      }
    }
    // Only irrefutable tuple payloads are safe to pull as loop bindings.
    // Refutable children still have tests of their own after checking Some.
    const loop=!out.length&&!v.write&&!v.lease&&!v.handle&&arm.tuple&&test.value.kind==="call"&&
      p.kind==="ctor"&&p.items.length===1&&p.items[0].kind==="tuple"&&
      p.items[0].items.every(i=>i.kind==="wild"||i.kind==="rest"||
        i.kind==="binding"&&!i.sub&&!i.byRef&&!i.pinned)&&ops.resolve(p.path,v.type)?.kind==="some"?
      {tuple:arm.tuple,source:v.ts}:undefined;
    out.push(...result.setup);
    return {condition:arm.condition,decls:inner.install(arm),loop};
  }
  // Enter the next scope only after a successful test. Temporary values and
  // the let-bound names stay inside that path. Keep jumps in the caller.
  private guarded(parts:Expr[],body:Expr,tail:boolean,end?:string){
    const branch=this.fork();
    const steps=parts.map(part=>{
      const setup:Row=[];
      return {setup,...branch.condition(part,branch,setup)};
    });
    let lines=branch.control(body,tail);
    if(end)lines.push("break "+end+";");
    for(const {condition,decls,setup} of steps.reverse())
      lines=[...setup,"if ("+condition+") "+brace([...decls,...lines])];
    return lines;
  }
  private needsExit(tail:boolean){
    return !tail||this.tail?.name||!this.expected()||this.expected()?.name==="()";
  }
  protected variantClasses(_type:Term):ReadonlyMap<string,string>|undefined{return;}
  private select(x:Extract<Expr,{kind:"match"}>,tail:boolean){
    const out:Row=[],source=matchInput(this.expr(x.value,out),this.ops());
    out.push(...source.setup);
    const groups:{arm:MatchArm<Term>;lines:Row;guard?:Expr}[]=[];
    const end=x.arms.some(a=>a.guard)&&this.needsExit(tail)?this.fresh():undefined;
    const required=new Set<string>();
    const t=source.value.type;
    if(cowTarget(t)){required.add('"Borrowed"');required.add('"Owned"');}
    if(t.name==="bool"){required.add("true");required.add("false");}
    if(t.name==="Result"){required.add("true");required.add("false");}
    let complete=false;
    for(const a of x.arms){
      ensure(!a.attrs.length&&!complete,"attributed or unreachable match arm");
      const plan=matchPattern(readPattern(a.pattern),source.value,{...this.ops(),guarded:!!a.guard});
      ensure(!plan.setup.length,"nested match input");
      for(const arm of plan.arms){
        const child=this.fork(),lines=child.install(arm).slice();
        const guard=a.guard;
        if(guard)lines.push(...child.guarded(conditions(guard),a.body,tail,end));
        else{
          if(arm.condition==="true")complete=true;
          lines.push(...child.control(a.body,tail));
          if(end)lines.push("break "+end+";");
        }
        groups.push({arm,lines,guard});
      }
    }
    // Variant resolution above establishes which provider represents the
    // input. Check coverage against precisely that provider's discriminants.
    if(t.def?.kind==="enum"){
      const mixed=this.space.numericCases?.(t);
      for(const v of t.def.cases)required.add(mixed?
        (v.name===mixed.payload?String(mixed.tag):mixed.name+"."+v.name):
        this.space.recordCases?.(t)?.ordered?String(t.def.cases.indexOf(v)):
        unitEnum(t)?(this.space.recordCases?.(t)?.local??t.qualifiedName??ident(t.name))+"."+v.name:JSON.stringify(v.name));
    }
    for(const {arm,guard} of groups)if(!guard)
      for(const key of arm.cases?.values??[])required.delete(this.items?.imports.canonical(key)??key);
    const key=groups.find(g=>g.arm.cases)?.arm.cases?.key;
    const direct=key&&groups.every(g=>!g.guard&&(g.arm.condition==="true"||g.arm.cases?.key===key));
    if(direct&&!this.inside.loop){
      ensure(complete||!required.size&&(!!t.def||!!cowTarget(t)||t.name==="bool"||t.name==="Result"),"non-exhaustive match");
      const classes=this.variantClasses(t);
      if(classes){
        ensure(key===source.value.ts+".tag","unexpected class discriminant");
        const branches=groups.map(({arm,lines})=>{
          if(!arm.cases)return brace(lines);
          const tests=arm.cases.values.map(id=>{
            const ctor=classes.get(id);
            ensure(ctor,"unverified class variant "+id);
            return source.value.ts+" instanceof "+ctor;
          });
          return "if ("+tests.join(" || ")+") "+brace(lines);
        });
        if(!this.needsExit(tail)){
          out.push(...branches);
          if(!complete)out.push("return "+this.space.helper("unreachable")+"();");
        }else{
          if(!complete)branches.push("{ "+this.space.helper("unreachable")+"(); }");
          out.push(branches.join(" else "));
        }
        return out;
      }
      const lines=groups.map(({arm,lines})=>{
        const labels=arm.cases?arm.cases.values.map(v=>"case "+v+":").join("\n"):"default:";
        if(!tail||this.expected()?.name==="()"||this.tail?.name)lines.push("break;");
        return labels+" "+brace(lines);
      });
      out.push("switch ("+key+") "+brace(lines));
      return out;
    }
    const plainArms=groups.filter(g=>!g.guard);
    if(!complete&&t.name==="slice"&&!groups.at(-1)?.guard&&exhaustiveSlice(plainArms.map(g=>g.arm))){
      complete=true;
      groups.at(-1)!.arm.condition="true";
    }
    if(!complete&&plainArms.length>=2&&!groups.at(-1)?.guard){
      const [first,last]=plainArms.slice(-2).map(g=>g.arm.condition);
      const test=source.value.ts;
      const empty=t.name==="Option"?"null":flowType(t)?"undefined":undefined;
      const complementary=empty&&first!==last&&
         [first,last].every(s=>s===test+" !== "+empty||s===test+" === "+empty);
      const covered=key&&!required.size&&(t.def?.kind==="enum"||t.name==="bool"||t.name==="Result")&&
        plainArms.every(g=>g.arm.cases?.key===key);
      if(complementary||covered){
        complete=true;
        groups.at(-1)!.arm.condition="true";
      }
    }
    ensure(complete,"match needs exhaustive alternatives");
    if(groups.some(g=>g.guard)){
      const cases=groups.map(g=>g.arm.condition==="true"?brace(g.lines):"if ("+g.arm.condition+") "+brace(g.lines));
      if(end)out.push(end+": "+brace(cases));
      else out.push(...cases);
    }else{
      out.push(groups.map(g=>(g.arm.condition==="true"?"":"if ("+g.arm.condition+") ")+brace(g.lines)).join(" else "));
    }
    return out;
  }
  protected range(first:Value,last:Value,want?:Term){
    ensure(!first.type.binding&&!first.type.def,"missing standard Range");
    return rangeCursor(this.space,first,last);
  }
  private bounds(range:Extract<Expr,{kind:"range"}>,out:Row,expected?:Term,stored=false){
    this.order.exits(range);
    ensure(range.start&&range.stop,"expected a bounded range");
    let first:Value,last:Value;
    // Unsuffixed literal starts are pure. Infer their width from the stop
    // expression while keeping both evaluations in Rust order at runtime.
    if(range.start.kind==="literal"&&/^\d[\d_]*$/.test(range.start.token)){
      last=this.expr(range.stop,out,expected);
      first=this.expr(range.start,out,last.type);
    }else{
      first=this.expr(range.start,out,expected);
      last=this.expr(range.stop,out,first.type);
    }
    const t=first.type;
    ensure(!t.borrow&&!last.type.borrow&&(stored&&(orderedEnd(t)||recordEnd(t))||
      integer(t.name)&&!big(t.name)&&!t.word&&!t.def&&!t.binding&&!t.parameter),"invalid range endpoints");
    return {first,last};
  }
  protected forSource(v:Value){return v;}
  private loop(x:Extract<Expr,{kind:"loop"}>){
    ensure(!x.label&&x.body.kind==="block"&&!x.body.modifier,"labelled or modified loop");
    const child=this.fork(),out:Row=[],prologue:Row=[];
    child.inside.loop++;
    let header:string;
    if(x.op==="loop")header="while (true)";
    else if(x.op==="while"&&x.input){
      const tests=conditions(x.input);
      header="while (true)";
      for(const test of tests){
        const each:Row=[],c=child.condition(test,child,each);
        if(tests.length===1&&c.loop){
          header="for (let "+c.loop.tuple+" of "+this.space.helper("whileSome")+"(() => "+c.loop.source+"))";
          continue;
        }
        if(each.length||tests.length>1)prologue.push(...each,"if (!("+c.condition+")) break;");
        else header="while ("+c.condition+")";
        prologue.push(...c.decls);
      }
    }else{
      ensure(x.input&&x.pattern,"missing for loop input");
      const p=readPattern(x.pattern),range=x.input;
      if(range.kind==="range"){
        ensure(range.stop&&(p.kind==="wild"||p.kind==="binding"&&!p.sub&&!p.byRef&&!p.mutable),"expected a simple bounded range");
        const {first,last}=this.bounds(range,out);
        const id=p.kind==="binding"?child.local(p.name):child.fresh();
        if(p.kind==="binding")child.bind(p.name,value(first.type,id));
        const dynamic=range.stop.kind!=="literal"&&(range.stop.kind!=="path"||last.mutable);
        const end=dynamic?child.fresh():last.ts;
        const init=id+" = "+first.ts+(dynamic?", "+end+" = "+last.ts:"");
        header="for (let "+init+"; "+id+(range.op===".."?" < ":" <= ")+end+"; "+id+"++)";
      }else{
        readerLoop(range);
        const v=this.forSource(this.expr(range,out)),source=iteration(v.type),item=source.args[0];
        const read=readerIteration(v,p,child);
        if(read)return [...out,read+" "+brace(child.statements(x.body.statements,false))];
        const cursor=source.name==="Iterator"||source.name==="IntoIterator";
        ensure(!source.def&&!source.binding&&!source.parameter&&item&&(cursor||["array","slice","Vec"].includes(source.name)),
          "expected an iterator");
        if(cursor)ensure(!source.borrow||source.name==="Iterator"&&source.borrow==="mut","expected a mutable iterator");
        const borrow=cursor?undefined:source.borrow;
        const element=borrow?borrowed(item,borrow):item;
        ensure(borrow!=="mut"||!scalar(item.name),"mutable iteration needs a scalar place");
        let id=p.kind==="binding"&&!p.byRef&&!p.sub?child.local(p.name):child.fresh(),items=v.ts;
        if(p.kind==="binding"&&!p.byRef&&!p.sub){
          // &mut Record carries the original object even for an immutable
          // binding. A scalar from a JS iterator cannot be a writable place.
          const record=element.borrow==="mut"&&!element.pointee&&element.def?.kind==="struct"&&element.def.form==="struct"&&
            !element.indexed&&!element.binding?.flags&&!element.binding?.symbolType;
          if(record){
            ensure(id!=="Iter"&&!this.names.has("Iter"),"shadowed mutable iterator");
            items=this.space.helper("Iter")+".mutable("+items+")";
          }
          child.bind(p.name,value(element,id,p.mutable||record));
        }else id=child.parameter(p,value(element,id),prologue);
        header="for (let "+id+" of "+items+")";
      }
    }
    out.push(header+" "+brace([...prologue,...child.statements(x.body.statements,false)]));
    return out;
  }
  private control(x:Expr,tail:boolean):Row{
    if(x.kind==="macro"){
      const code=this.items?.macros.expand(x,this,part=>this.control(part,tail));
      if(code)return code;
    }
    const lines:Row=[];
    if(x.kind==="block"){
      ensure(!x.modifier&&!x.label,"modified block");
      return this.fork().statements(x.statements,tail);
    }
    if(x.kind==="if"){
      ensure(!tail||this.expected()?.name==="()"||x.no,"expected an else expression");
      const tests=conditions(x.test),chain=tests.length>1;
      const end=chain&&x.no&&this.needsExit(tail)?this.fresh():undefined;
      lines.push(...this.guarded(tests,x.yes,tail,end));
      if(x.no){
        const alt=this.fork().control(x.no,tail);
        if(chain)lines.push(brace(alt));
        else lines[lines.length-1]+=" else "+(x.no.kind==="if"&&alt.length===1&&alt[0].startsWith("if (")?alt[0]:brace(alt));
      }
      return end?[end+": "+brace(lines)]:lines;
    }
    if(x.kind==="match")return this.select(x,tail);
    if(x.kind==="try"&&!tail){
      this.residual(x.value,lines);
      return lines;
    }
    if(x.kind==="loop"){
      ensure(!tail||this.expected()?.name==="()"||x.op==="loop","unexpected loop result");
      return this.loop(x);
    }
    if(x.kind==="jump"){
      ensure(!x.label,"labelled jump");
      if(x.op==="return"){
        ensure(!this.inside.expression,"return across expression boundary");
        if(this.tail?.name){
          // A return nested in a let initializer still exits the Rust
          // function. Its type need not match the local being initialized.
          const branch=this.fork();
          branch.tail=this.returning;
          return branch.control(x,false);
        }
        if(this.tail){
          if(!x.value){
            if(this.tail.type)compatible(unit,this.tail.type);
            this.tail.type=unit;
            return ["return;"];
          }
          const body=this.control(x.value,true);
          if(this.tail.type?.name==="()")body.push("return;");
          return body;
        }
        if(!x.value){compatible(unit,this.result);return ["return;"];}
        if(x.value.kind==="if"||x.value.kind==="match"||x.value.kind==="block"){
          const body=this.control(x.value,true);
          if(this.result.name==="()")body.push("return;");
          return body;
        }
        const result=this.expr(x.value,lines,this.result,false,"return");
        return [...lines,"return "+result.ts+";"];
      }
      ensure(this.inside.loop&&!x.value&&(x.op==="break"||x.op==="continue"),"invalid jump");
      return [x.op+";"];
    }
    const result=this.expr(x,lines,tail?this.expected():undefined,false,tail&&!this.tail?"return":"statement");
    if(tail&&this.tail&&result.type.name!=="!")this.tail.type??=result.type;
    const prefix=!tail?"":this.tail?.name?this.tail.name+" = ":this.expected()?.name!=="()"? "return ":"";
    const body=!prefix&&result.type.name==="()"&&result.ts.startsWith("void ")?result.ts.slice(5):result.ts;
    lines.push(prefix+(!prefix&&body.startsWith("{")?"("+body+")":body)+";");
    return lines;
  }
  // Let a collector identify its target before filling the holes from
  // the iterator's actual item. A '?' also supplies the residual type.
  private initialize(x:Expr,out:Row,context?:Term){
    if(context&&x.kind==="call"&&x.callee.kind==="field"&&
        ["collect","ok_or","ok_or_else","map_err"].includes(x.callee.key)){
      this.order.exits(x);
      const result=this.evaluate(x,out,context);
      inferred(context,result.type);
      return result;
    }
    return this.expr(x,out);
  }
  private residual(x:Expr,out:Row,hint?:Term):Value{
    ensure(!this.inside.expression,"try across expression boundary");
    const ret=this.result,context=ret.name==="Result"?term("Result",hint??term("_"),ret.args[1]):undefined;
    const input=this.initialize(x,out,context),t=input.type;
    ensure(!t.def&&!t.binding&&!t.parameter&&!t.borrow&&!ret.def&&!ret.binding&&!ret.parameter&&!ret.borrow&&
      t.name===ret.name&&(t.name==="Option"||t.name==="Result"&&same(ret.args[1],t.args[1])),"unsupported try coercion");
    const n=this.fresh();
    out.push("let "+n+" = "+input.ts+";");
    if(t.name==="Option"){
      ensure(!["Option","()"].includes(t.args[0].name),"ambiguous nullable Option");
      out.push("if ("+n+" === null) return null;");
      return value(t.args[0],n);
    }
    // Only the mapped error crosses '?'. Returning a native result itself
    // can join its success payload with the caller's unrelated success type.
    const rebox=(readerResult(t)||ioResult(input)==="mapped"&&!same(t.args[0],ret.args[0]))&&!this.space.used.has("Err");
    out.push("if (!"+n+".ok) return "+(rebox?this.constructorName("Err",ret)+"("+n+".error)":n)+";");
    // A union of different Result instantiations can lose the numeric
    // payload in native inference. Retain the original Rust type, without
    // a JS coercion or a second read of the success field.
    const payload=t.args[0];
    if(numeric(payload.name)&&!payload.def&&!payload.binding&&!payload.parameter){
      const name=this.fresh();
      out.push("const "+name+": "+this.space.spelling(payload)+" = "+n+".value;");
      return value(payload,name);
    }
    return value(t.args[0],n+".value");
  }
  protected emptyCollection(x:Expr,context?:Term,_hint?:Term){
    return emptyInitializer(this.space,this.vars,x,context);
  }
  private let(s:Extract<Statement,{kind:"let"}>,returned?:string):Row|(()=>Row){
    const out:Row=[],p=readPattern(s.pattern);
    const hint=s.annotation?.includes("_")?collectionHint(this.space,s.annotation,this.vars):undefined;
    let want=s.annotation&&!hint?this.space.annotation(s.annotation,this.vars):undefined;
    ensure(s.value,"uninitialized local");
    const scoped=!s.annotation&&!s.otherwise&&p.kind==="binding"&&!p.sub&&!p.byRef&&!p.mutable&&!p.pinned;
    if(scoped)readerBinding(s.value);
    const split=!s.otherwise&&!s.annotation&&splitBindings(p,s.value);
    if(split){
      const source=matchInput(this.expr(split.input,out),this.ops());
      const no=matchPattern(split.test,source.value,this.ops()),yes=matchPattern(split.success,source.value,this.ops());
      const a=no.arms[0],b=yes.arms[0];
      ensure(no.arms.length===1&&yes.arms.length===1&&!a.bindings.size&&b.bindings.size===split.count&&
        exhaustiveSlice([a,b]),"expected an exhaustive slice split");
      const branch=this.fork(),lines:Row=[];
      if(split.fail.kind==="jump")lines.push(...branch.control(split.fail,false));
      else{
        const failure=branch.expr(split.fail,lines);
        ensure(failure.type.name==="!","slice failure must diverge");
        lines.push(failure.ts+";");
      }
      const tuple=term("tuple",...Array.from(b.bindings.values(),v=>v.type));
      const target=matchPattern(p,value(tuple,this.fresh()),this.ops()),arm=target.arms[0];
      ensure(target.arms.length===1&&arm.condition==="true"&&arm.bindings.size===split.count,
        "expected plain tuple bindings");
      this.install(arm);
      const names=Array.from(arm.bindings.values(),v=>v.ts);
      names[split.count-1]="..."+names[split.count-1];
      const kind=[...arm.bindings.values()].some(v=>v.mutable)?"let":"const";
      return [...out,...source.setup,...no.setup,"if ("+a.condition+") "+brace(lines),
        kind+" ["+names.join(", ")+"] = "+source.value.ts+";"];
    }
    if(!want&&!s.otherwise&&p.kind==="binding"&&!p.sub&&!p.byRef&&!p.pinned){
      const init=s.value;
      if(!hint&&!s.annotation&&!p.mutable&&init.kind==="closure"&&!init.move&&init.params.length&&
        init.params.every(r=>{
          const arg=readPatternParameter(r),b=arg.pattern;
          return !arg.annotation&&!arg.attrs?.length&&b.kind==="binding"&&!b.byRef&&!b.sub&&!b.pinned;
        })){
        // Capture definition-site locals and textual macros now. Inference
        // only delays type checking: the initializer stays at this let.
        const scope=this.fork(),name=this.local(p.name);
        scope.items=this.items?.snapshot();
        const callback=value(term("closure"),name);
        this.bind(p.name,callback);
        let body:Value|undefined;
        delayedClosures.set(callback,inputs=>{
          ensure(inputs.length===init.params.length&&inputs.every(t=>!["!","_","closure"].includes(t.name)&&
            !t.pointee&&t.borrow!=="mut"),"unverified closure argument "+name);
          body=scope.closure(init,term("fn",...inputs,term("_")),true);
          callback.type=body.type;
          // Subsequent calls must keep the same parameter and borrow types.
        });
        return ()=>{
          ensure(body,"E0282 unresolved closure "+name);
          return ["let "+name+" = "+body.ts+";"];
        };
      }
      const context=this.emptyCollection(s.value,p.name===returned?this.expected():undefined,hint);
      if(context){
        const init=this.expr(s.value,out,context),id=this.local(p.name);
        this.bind(p.name,value(context,id,p.mutable));
        return ()=>{
          if(hint)inferred(hint,context);
          return [...out,collectionDeclaration(this.space,context,id,init.ts)];
        };
      }
    }
    if(!s.otherwise&&p.kind==="binding"&&!p.sub&&!p.byRef&&!p.pinned&&
        (s.value.kind==="if"||s.value.kind==="match"||s.value.kind==="block")){
      const branch=this.fork(),name=this.local(p.name);
      branch.names.add(name);
      if(!s.annotation&&!p.mutable&&s.value.kind==="match"){
        const table=literalArms(s.value);
        if(table){
          const input=this.expr(s.value.value,out),ops=this.ops();
          const pairs=table.arms.map(({key,token})=>{
            const test=ops.literal(key.token,key.negative,input.type);
            return "["+test+", "+rustLiteral(token).ts+"]";
          });
          const failure=branch.control(table.failure,false);
          const [first,...rest]=table.arms.map(a=>a.token);
          this.bind(p.name,integerLocal(name,false,first,...rest));
          return [...out,"let "+name+" = "+this.space.helper("matchScalar")+"("+input.ts+", "+pairs.join(", ")+");",
            "if ("+name+" === null) "+brace(failure)];
        }
      }
      branch.tail={name,type:want};
      const body=branch.control(s.value,true);
      const type=branch.tail.type;
      ensure(type&&type.name!=="()","expected value for "+p.name);
      if(hint)inferred(hint,type);
      if(!s.annotation&&type.name==="i32"){
        const literals:Row=[];
        if(integerBranches(s.value,literals)&&literals.length){
          const local=integerLocal(name,p.mutable,literals[0],...literals.slice(1));
          this.bind(p.name,local);
          return ()=>["let "+name+": "+this.space.spelling(local.type)+";",...(s.value!.kind==="block"?[brace(body)]:body)];
        }
      }
      this.bind(p.name,value(type,name,p.mutable||type.borrow==="mut"));
      return ["let "+name+": "+this.space.spelling(type)+";",...(s.value.kind==="block"?[brace(body)]:body)];
    }
    let v:Value;
    if(s.value.kind==="try"){
      v=this.residual(s.value.value,out,hint??want);
      checked(v,want);
    }else v=hint?this.initialize(s.value,out,hint):this.expr(s.value,out,want,false,"binding");
    if(hint)want=inferred(hint,v.type);
    if(!s.annotation&&!s.otherwise&&p.kind==="binding"&&!p.sub&&!p.byRef&&!p.pinned&&
        s.value.kind==="literal"&&/^\d[\d_]*$/.test(s.value.token)&&v.type.name==="i32"){
      const local=this.local(p.name);
      this.bind(p.name,integerLocal(local,p.mutable,s.value.token));
      return [...out,"let "+local+" = "+v.ts+";"];
    }
    if(scoped){
      const owned=readerLocal(v,this.local(p.name),this.inside.loop,this.readerFrame);
      if(owned){
        this.bind(p.name,owned.local);
        return [...out,"using "+owned.local.ts+" = "+owned.init+";"];
      }
    }
    if(v.handle==="fresh"){
      ensure(p.kind==="binding"&&!p.sub&&!p.mutable&&!p.byRef&&!p.pinned&&!s.otherwise,"invalid shared owner binding");
      const local=this.local(p.name);
      this.bind(p.name,{...v,ts:local,handle:"scoped"});
      return [...out,"using "+local+" = "+v.ts+";"];
    }
    if(v.lease){
      ensure(v.lease.root&&v.lease.init&&p.kind==="binding"&&!p.sub&&!p.byRef&&!p.pinned&&
        !s.otherwise&&!want,"invalid RefCell binding");
      const local=this.local(p.name);
      this.names.add(local);
      this.bind(p.name,{...v,ts:local+".value",lease:{name:local,root:true},mutable:p.mutable&&v.mutable});
      return [...out,"using "+local+" = "+v.lease.init+";"];
    }
    if(!s.otherwise)return [...out,...this.pattern(p,v,want)];
    const failure=this.fork().control(s.otherwise,false);
    ensure(diverges(s.otherwise),"let-else must diverge");
    const plan=matchLetElse(p,v,this.ops(),name=>!want&&this.available(name));
    ensure(plan.arms.length===1,"multiple let-else bindings");
    const arm=plan.arms[0];
    return [...out,...plan.setup,"if ("+(arm.failure??"!("+arm.condition+")")+") "+brace(failure),...this.install(arm)];
  }
  statements(list:Statement[],terminal:boolean){
    const outer=this.items;
    this.items=this.items?.child(this,list);
    const lines:(string|(()=>Row))[]=[];
    const block=this.items;
    if(block&&block!==outer)lines.push(()=>block.imports.bindings());
    const last=list.at(-1);
    const returned=terminal&&last?.kind==="expr"&&!last.semi&&last.value.kind==="path"&&last.value.path.segments.length===1?
      last.value.path.segments[0]:undefined;
    const finalBinding=returned?list.findLastIndex(s=>s.kind==="let"&&s.pattern.includes(returned)):-1;
    if(terminal&&this.expected()?.name!=="()"){
      const tail=list.at(-1);
      if(!this.expected()&&this.tail&&!this.tail.name&&(!tail||tail.kind!=="expr"||tail.semi&&!diverges(tail.value)))
        this.tail.type=unit;
      else ensure(tail?.kind==="expr"&&(!tail.semi||diverges(tail.value)),"missing function return");
    }
    for(const [i,s] of list.entries()){
      if(s.kind==="item"&&this.items){
        lines.push(...this.items.emit(s,this));
        continue;
      }
      ensure(!s.attrs.length,"attributed statement");
      if(s.kind==="let"){
        const declaration=this.let(s,i===finalBinding?returned:undefined);
        if(typeof declaration==="function")lines.push(declaration);
        else lines.push(...declaration);
      }
      else if(s.kind==="expr"){
        const tail=terminal&&i===list.length-1&&!s.semi;
        const stmt=this.control(s.value,tail);
        if(s.value.kind==="block")lines.push(brace(stmt));
        else lines.push(...stmt);
      }else throw SyntaxError("nested item "+s.row[0]);
    }
    if(block&&block!==outer)block.macros.finish();
    return lines.flatMap(line=>typeof line==="function"?line():[line]);
  }
}
// This compact form is a value-producing match. Restrict both sides to
// literals so reifying the list of pairs cannot evaluate an unchosen arm.
function literalArms(x:Extract<Expr,{kind:"match"}>){
  const last=x.arms.at(-1);
  if(!last||x.arms.length<2||x.arms.some(a=>a.attrs.length||a.guard)||
      readPattern(last.pattern).kind!=="wild"||last.body.kind!=="jump"||last.body.op!=="return")return;
  const arms=[];
  for(const arm of x.arms.slice(0,-1)){
    const key=readPattern(arm.pattern);
    if(key.kind!=="literal"||arm.body.kind!=="literal"||!/^\d[\d_]*$/.test(arm.body.token))return;
    arms.push({key,token:arm.body.token});
  }
  return {arms,failure:last.body};
}
// An unsuffixed integer can get its width from a later use of the local.
// Only defer a branch when every value path is still an integer literal.
function integerBranches(x:Expr,tokens:Row):boolean{
  switch(x.kind){
    case "jump":return !x.label;
    case "group":return integerBranches(x.inner,tokens);
    case "literal":
      if(!/^\d[\d_]*$/.test(x.token))return false;
      tokens.push(x.token);
      return true;
    case "match":return x.arms.every(a=>integerBranches(a.body,tokens));
    case "if":return !!x.no&&integerBranches(x.yes,tokens)&&integerBranches(x.no,tokens);
    case "block":{
      const last=x.statements.at(-1);
      return !x.modifier&&!x.label&&last?.kind==="expr"&&(!last.semi||last.value.kind==="jump")&&
        integerBranches(last.value,tokens);
    }
    default:return false;
  }
}
function diverges(x:Expr):boolean{
  if(x.kind==="jump")return true;
  // Resolution is still mandatory in macro(). Only the diverging
  // standard forms can justify a semicolon at the end of a value block.
  if(x.kind==="macro")return ["panic","unreachable","unimplemented","todo"].includes(x.path.segments.join("::"));
  if(x.kind==="block"){
    const last=x.statements.at(-1);
    return last?.kind==="expr"&&diverges(last.value);
  }
  return x.kind==="if"&&!!x.no&&diverges(x.yes)&&diverges(x.no);
}
