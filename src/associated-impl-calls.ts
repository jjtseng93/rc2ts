// Translate calls on input records using their actual declarations. A
// dereferenced view is supplied by the caller, never synthesized as an
// implementation of a provider's unsafe or thread-local operation.
import {type Row,parametersAt,parts} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {attributes,type RecordBinding,type RecordScope} from "./record-index";
import {visibility,type Use} from "./use";
import {memberName,pathAt} from "./record-fields";
import {borrowedBase,implementations} from "./receiver-inputs";
import {equal,members,method,subst,type Method,type Type,type Scope} from "./receiver-types";
import {plain,recordVars,substitute,substitutions,type Vars} from "./input-shapes";
import {lookupOperation,readField,type InputField} from "./input-operations";
import {type InputContracts} from "./input-contracts";
import {resolveType,type Helper,type Impl} from "./associated-impl-types";

function fieldNamed(b:RecordBinding,key:string){
  const {row,open}=recordVars(b);
  if(row[open]!=="{")throw SyntaxError("expected named fields for "+b.name);
  return parts(row.slice(open+1,-1)).some(r=>{
    const at=visibility(r,attributes(r).end).end;
    return r[at]===key&&r[at+1]===":";
  });
}

function field(scope:RecordScope,receiver:Type,key:string,vars:Vars):InputField{
  const b=receiver.binding;
  if(!b||fieldNamed(b,key))return readField(scope,receiver,key,vars);
  const base=borrowedBase(b);
  if(!base)throw SyntaxError("missing field "+key);
  // Express this field in the original receiver's binders. A public
  // field inherited through Deref may come from a private storage field.
  const declared=readField(scope,base,key,recordVars(b).vars).actual;
  return {b,key,declared,actual:substitute(declared,substitutions(receiver,vars),vars)};
}

// A wrapper can promise Deref<Target=T> without exposing how it finds T.
// Project that shared view only when a subsequent field requires it.
function viewOf(field:InputField,next:string):InputField{
  const b=field.actual.binding;
  if(!b||fieldNamed(b,next))return field;
  const candidates:number[]=[];
  for(const {trait,row,open,params} of implementations(b)){
    if(!trait.length)continue;
    const p=pathAt(trait);
    if(p.end!==trait.length||!/^(?:std|core)::ops::(?:deref::)?Deref$/.test(b.owner.find(p.path)?.external??""))continue;
    const [item,op,...extra]=members(row,open);
    if(params.some(p=>p[0]!=="'"&&p.length!==1)||!item||!op||extra.length||item.row.length!==5||item.row.slice(0,3).join(" ")!=="type Target =")
      throw SyntaxError("invalid shared view");
    const name=item.row[3],index=params.findIndex(r=>r.length===1&&r[0]===name);
    const fn=method(op),result=fn?.result.join(" ");
    if(index<0||!fn?.body?.length||fn.name!=="deref"||fn.receiver!=="shared"||fn.params.length||
       fn.generics.length||fn.predicates.length||result!=="& "+name&&result!=="& Self :: Target")
      throw SyntaxError("invalid Deref target");
    candidates.push(index);
  }
  if(candidates.length!==1)return field;
  const i=candidates[0],actual=field.actual.args[i],declared=field.declared.args[i];
  if(!actual?.binding||!declared||actual.borrow||declared.borrow)
    throw SyntaxError("unresolved generic view");
  return {...field,actual:{...actual,borrow:"shared"},declared:{...declared,borrow:"shared"}};
}

function assignable(expected:Type,v:Type){
  return equal(expected,v)||expected.borrow==="shared"&&v.borrow==="mut"&&equal(plain(expected),plain(v));
}

function inputCall(scope:RecordScope,vars:Vars,contracts:InputContracts,locals:Map<string,Type>,row:Row,returns:Type){
  const c=new MethodSyntax(row),name=c.take();
  let receiver=locals.get(name),code=name;
  if(!receiver)throw SyntaxError("unresolved local "+name);
  while(c.accept(".")){
    const key=memberName(c.take());
    code+="."+key;
    if(c.peek()==="("){
      const args=parts(c.group("("),true).map(r=>{
        if(r.length!==1||!locals.has(r[0]))throw SyntaxError("expected an existing input");
        return r[0];
      });
      c.done();
      const operation=lookupOperation(scope,receiver,key,vars,args.map(n=>locals.get(n)!),contracts.view);
      if(operation.fn.receiver!=="shared"||operation.args.length!==args.length||
         operation.args.some((v,i)=>!equal(v,locals.get(args[i])!))||!assignable(returns,operation.result))
        throw SyntaxError("invalid input call "+key);
      contracts.operation(operation);
      return code+"("+args.join(", ")+")";
    }
    let read=field(scope,receiver,key,vars);
    const rest=c.rest();
    if(rest[0]==="."&&rest[2]!=="(")read=viewOf(read,rest[1]);
    contracts.field(read);
    receiver=read.actual;
  }
  c.done();
  if(!assignable(returns,receiver))throw SyntaxError("invalid result "+code);
  return code;
}

export function helperBody(scope:RecordScope,contracts:InputContracts,helper:Helper,memory?:Use){
  const {fn,vars,args,returns}=helper;
  const locals=new Map(fn.params.map(({name},i)=>[name,args[i]]));
  const branch=(r:Row)=>inputCall(scope,vars,contracts,locals,r,returns);
  const row=fn.body!,c=new MethodSyntax(row);
  if(!c.accept("if"))return {body:"return "+branch(row)+";"};
  const name=c.take();
  if(!memory||memory.local!==name||locals.has(name))throw SyntaxError("missing memory descriptor");
  c.need("::","needs_drop","::","<");
  const type=c.take();
  if(!vars.types.has(type)||type.startsWith("$"))throw SyntaxError("expected a type parameter");
  c.need(">","(",")");
  const yes=branch(c.group("{"));
  c.need("else");
  const no=branch(c.group("{"));
  c.done();
  const body="if ("+name+".needs_drop()) { return "+yes+"; } else { return "+no+"; }";
  return {type,body};
}
export type Call=Helper&{type?:string;body:string};

function infer(vars:Vars,formal:Type,value:Type,bindings:Scope){
  if(!formal.binding&&vars.types.has(formal.name)){
    const previous=bindings.get(formal.name);
    if(formal.borrow!==value.borrow||formal.name.startsWith("$")!==value.name.startsWith("$")||
       previous&&!equal(previous,plain(value)))throw SyntaxError("conflicting arguments for "+formal.name);
    bindings.set(formal.name,plain(value));
    return;
  }
  if(!equal({...formal,args:[]},{...value,args:[]})||formal.args.length!==value.args.length)
    throw SyntaxError("incorrect helper argument");
  formal.args.forEach((v,i)=>infer(vars,v,value.args[i],bindings));
}

// Reference lifetimes are erased from Type for JS field access. Preserve
// explicit lifetime arguments here so a helper cannot lengthen a borrow.
function loan(row:Row){
  return row[0]==="&"&&row[1]==="'"?"$"+row[2]:undefined;
}
function payload(row:Row,unwrap:boolean){
  if(!unwrap)return row;
  if(!["Option","Result"].includes(row[0]))throw SyntaxError("expected try wrapper");
  return parametersAt(row,1).params[0];
}

// A single ? in a try block short-circuits before calling the helper.
// Restrict other arguments to existing bindings so reordering cannot run
// a side effect or duplicate a borrow. On Err, return the original error.
export function methodBody(scope:RecordScope,contracts:InputContracts,impl:Impl,fn:Method,
                           helpers:Map<string,Call>,memory?:Use){
  const type=(r:Row)=>resolveType(scope,impl.expand(r),impl.vars);
  const locals=new Map(fn.params.map(p=>[p.name,type(p.type)]));
  const returns=type(fn.result);
  for(const t of [...locals.values(),returns])contracts.observe(t,impl.vars);
  const outer=new MethodSyntax(fn.body!),attempt=outer.accept("try");
  const c=attempt?new MethodSyntax(outer.group("{")):outer;
  if(attempt)outer.done();
  const name=c.take(),helper=helpers.get(name);
  if(!helper){
    if(attempt)throw SyntaxError("expected a local try target");
    const source=fn.params.find(p=>p.name===name);
    if(source&&fn.body!.length===1&&loan(impl.expand(source.type))!==loan(impl.expand(fn.result)))
      throw SyntaxError("incompatible returned reference");
    return {code:inputCall(scope,impl.vars,contracts,locals,fn.body!,returns)};
  }
  if(locals.has(name)||memory&&locals.has(memory.local))throw SyntaxError("shadowed local operation");
  const rows=parts(c.group("("),true);
  c.done();
  if(rows.length!==helper.args.length)throw SyntaxError("invalid helper argument count");
  const bindings:Scope=new Map(),seen=new Set<string>();
  const declared=new Map(fn.params.map(p=>[p.name,impl.expand(p.type)]));
  let optional:string|undefined,nonnull:string|undefined;
  const args=rows.map((r,i)=>{
    const arg=r[0],local=locals.get(arg);
    if(!local||seen.has(arg))throw SyntaxError("unknown or repeated argument "+arg);
    seen.add(arg);
    const unwrap=r.length===2&&r[1]==="?";
    if(!unwrap&&r.length!==1)throw SyntaxError("unsupported argument");
    if(unwrap){
      if(optional||!attempt||local.binding||local.borrow||!["Option","Result"].includes(local.name)||
         local.name!==returns.name||returns.binding||returns.borrow||
         local.name==="Result"&&!equal(local.args[1],returns.args[1]))
        throw SyntaxError("mismatched try type");
      optional=arg;
      if(local.name==="Option"){
        const item=local.args[0];
        if(item.borrow||item.binding||!impl.vars.types.has(item.name))throw SyntaxError("unverified optional item");
        nonnull=item.name;
      }
    }
    const region=loan(helper.fn.params[i].type);
    if(region){
      const actual=loan(payload(declared.get(arg)!,unwrap));
      const value=actual&&impl.vars.types.get(actual);
      if(!value||!helper.vars.types.has(region))throw SyntaxError("unresolved reference lifetime");
      infer(helper.vars,helper.vars.types.get(region)!,value,bindings);
    }
    infer(helper.vars,helper.args[i],unwrap?local.args[0]:local,bindings);
    return unwrap&&local.name==="Result"?arg+".value":arg;
  });
  const region=loan(helper.fn.result);
  if(region&&bindings.get(region)?.name!==loan(payload(impl.expand(fn.result),attempt)))
    throw SyntaxError("incompatible returned lifetime");
  if(attempt!==!!optional||bindings.size!==helper.vars.types.size||
     !assignable(attempt?returns.args[0]:returns,subst(helper.returns,bindings)))
    throw SyntaxError("invalid helper result");
  let drop:string|undefined;
  if(helper.type){
    const actual=bindings.get(helper.type);
    if(!memory||!actual||actual.binding||actual.args.length||!impl.vars.types.has(actual.name))
      throw SyntaxError("unresolved type descriptor");
    drop=actual.name;
    args.push(memory.local);
  }
  let code=name+"("+args.join(", ")+")";
  if(optional){
    if(returns.name==="Option"){
      if(returns.args[0].name!==nonnull||returns.args[0].binding)throw SyntaxError("nullable optional payload");
      code=optional+" !== null ? "+code+" : null";
    }else{
      if(locals.has("Ok")||!scope.prelude("Ok"))throw SyntaxError("shadowed result constructor");
      // The shape guard lets Bun prove which variant owns the payload.
      code='"value" in '+optional+" && "+optional+".ok ? Ok("+code+") : "+optional;
    }
  }
  return {code,drop,nonnull,ok:!!optional&&returns.name==="Result"};
}
