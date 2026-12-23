// Resolve the declared types on the boundary of an inherent implementation
// or a function. A consumer may observe only fields or operations validated
// in the declaring crate. Alias names retain their own inherent impls.
import {parametersAt,parts,type Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";
import {decl,formals,equal,scalar,ty,region,type Type,type Scope} from "./receiver-types";
import {pathAt,typeName,memberName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

export type Constraint={trait:RecordBinding;args:Type[];bindings:Map<string,Type>};
export type Bounds=Map<string,Constraint>;
export type Vars={types:Scope;bounds:Bounds;outlives:Map<string,string>};
export const plain=(value:Type):Type=>({...value,borrow:undefined});
export const sameBinding=(a:RecordBinding|undefined,b:RecordBinding)=>!!a&&a.name===b.name&&a.owner===b.owner&&a.kind===b.kind;

function symbol(scope:RecordScope,path:Row){
  const b=scope.find(path);
  if(!b||!b.owner.local||!["type","trait","struct","enum"].includes(b.kind))
    throw SyntaxError("unresolved declared type "+path.join("::"));
  typeName(b.name);
  return b;
}

function slot(p:Row){
  if(p[0]==="'"){
    if(p.length!==2)throw SyntaxError("unsupported lifetime bound");
    return "$"+typeName(p[1]);
  }
  if(p.length!==1&&!["=" ,":"].includes(p[1]))throw SyntaxError("unsupported parameter "+p.join(" "));
  return typeName(p[0]);
}

export function parameters(params:Row[],outer?:Vars):Vars{
  const vars:Vars={types:new Map(outer?.types),bounds:new Map(outer?.bounds),outlives:new Map(outer?.outlives)};
  for(const p of params){
    const name=slot(p);
    if(vars.types.has(name))throw SyntaxError("shadowed type parameter "+name);
    vars.types.set(name,ty(name));
  }
  return vars;
}

// Trait metadata is discovered before processing associated equalities.
// In particular T::X and U::X are different unless the bounds equate them.
const members=new WeakMap<RecordScope,Map<string,Map<string,Row>>>();
export function associatedItems(trait:RecordBinding){
  let map=members.get(trait.owner);
  if(!map)members.set(trait.owner,map=new Map());
  const cached=map.get(trait.name);
  if(cached)return cached;
  if(trait.kind!=="trait")throw SyntaxError("expected a trait "+trait.name);
  const d=decl(trait),row=d.row,start=row.indexOf("{",d.start);
  if(start<0||groupEnd(row,start)!==row.length)throw SyntaxError("invalid trait");
  const items=new Map<string,Row>();
  for(let i=start+1;i<row.length-1;){
    if(["(","[","{"].includes(row[i])){i=groupEnd(row,i);continue;}
    if(row[i]!=="type"){i++;continue;}
    const name=memberName(row[i+1]),from=i;
    i+=2;
    while(i<row.length-1&&row[i]!==";")i=["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
    if(items.has(name)||row[i]!==";")throw SyntaxError("ambiguous associated type "+name);
    items.set(name,row.slice(from,++i));
  }
  map.set(trait.name,items);
  return items;
}

function traitBound(scope:RecordScope,row:Row,vars:Vars){
  const p=pathAt(row),trait=symbol(scope,p.path),g=parametersAt(row,p.end);
  if(trait.kind!=="trait"||g.end!==row.length)throw SyntaxError("unsupported trait bound "+row.join(" "));
  const args:Type[]=[],bindings=new Map<string,Type>();
  for(const arg of g.params){
    if(arg[1]!=="="){
      if(bindings.size)throw SyntaxError("unexpected argument after a binding");
      args.push(inputType(scope,arg,vars));
    }else{
      const key=memberName(arg[0]);
      if(bindings.has(key)||!associatedItems(trait).has(key))
        throw SyntaxError("invalid associated type constraint "+key);
      bindings.set(key,inputType(scope,arg.slice(2),vars));
    }
  }
  if(args.length!==formals(trait).params.length)throw SyntaxError("wrong trait arity "+trait.name);
  return {trait,args,bindings};
}

export function constrain(scope:RecordScope,params:Row[],where:Row[],outer?:Vars){
  const bounded=(p:Row)=>p[0]==="'"&&p[2]===":";
  const vars=parameters(params.map(p=>bounded(p)?p.slice(0,2):p),outer);
  for(const row of [...params.filter(p=>p[1]===":"||bounded(p)),...where]){
    if(bounded(row)){
      const longer=region(row),shorter=region(row.slice(3));
      if(row.length!==5||row[3]!=="'"||!vars.types.has(longer)||!vars.types.has(shorter)||vars.outlives.has(longer))
        throw SyntaxError("unsupported lifetime bound "+row.join(""));
      for(let next:string|undefined=shorter;next;next=vars.outlives.get(next))
        if(next===longer)throw SyntaxError("cyclic lifetime bounds");
      vars.outlives.set(longer,shorter);
      continue;
    }
    const key=row[0];
    if(!vars.types.has(key)||row[1]!==":"||vars.bounds.has(key))
      throw SyntaxError("invalid bound "+row.join(" "));
    vars.bounds.set(key,traitBound(scope,row.slice(2),vars));
  }
  return vars;
}

// A concrete type default is resolved in the declaration's module. The
// caller's imports must not change the meaning of a named default.
export function concreteDefault(b:RecordBinding,row:Row){
  if(row.length!==1||formals(b).params.some(p=>p[0]===row[0]))return;
  if(scalar(row[0])&&b.owner.primitive(row[0]))return ty(row[0]);
  const target=symbol(b.owner,row);
  if(target.kind==="trait"||sameBinding(target,b)||!target.indexType&&formals(target).params.length)
    throw SyntaxError("unsupported concrete default "+row[0]);
  return ty(target.name,[],target);
}

function defaultOf(b:RecordBinding,row:Row,args:Type[],vars:Vars){
  const concrete=concreteDefault(b,row);
  if(concrete)return concrete;
  const p=shape(row,"<@t as @bound>::@item");
  if(!p)throw SyntaxError("unsupported type default "+b.name);
  const input=args[formals(b).params.findIndex(r=>r[0]===p.t)];
  const constraint=input&&vars.bounds.get(input.name);
  const value=constraint?.bindings.get(p.item);
  if(!constraint||!value||!sameBinding(b.owner.find([p.bound]),constraint.trait))
    throw SyntaxError("unresolved default "+row.join(" "));
  return value;
}

export function inputType(scope:RecordScope,row:Row,vars:Vars):Type{
  if(!row.length||row.join("")==="()")return ty("()");
  if(row[0]==="&"){
    let i=1;
    if(row[i]==="'"){inputType(scope,row.slice(i,i+2),vars);i+=2;}
    if(row[i]==="str"&&i+1===row.length&&scope.primitive("str")&&!vars.types.has("str"))
      return {...ty("str"),borrow:"shared"};
    if(row[i]==="["&&i+2<row.length&&groupEnd(row,i)===row.length)
      return {...ty("[]",[inputType(scope,row.slice(i+1,-1),vars)]),borrow:"shared"};
    const mut=row[i]==="mut",t=inputType(scope,row.slice(i+Number(mut)),vars);
    if(t.borrow)throw SyntaxError("nested references require a reborrow");
    return {...t,borrow:mut?"mut":"shared"};
  }
  if(row[0]==="'"&&row.length===2){
    if(["_","static"].includes(row[1]))return ty(region(row));
    const actual=vars.types.get(region(row));
    if(!actual)throw SyntaxError("unbound lifetime "+row[1]);
    return actual;
  }
  if(row.length===1&&scalar(row[0])&&scope.primitive(row[0]))return ty(row[0]);
  if(row[0]==="impl"&&row[1]==="Iterator"&&scope.prelude("Iterator")&&!vars.types.has(row[1])){
    const g=parametersAt(row,2),[item]=g.params;
    if(g.end!==row.length||g.params.length!==1||item[0]!=="Item"||item[1]!=="="||item.length===2)
      throw SyntaxError("expected impl Iterator<Item = T>");
    return ty("impl Iterator",[inputType(scope,item.slice(2),vars)]);
  }
  const {path,end}=pathAt(row);
  if(end===row.length&&vars.types.has(path[0])){
    const value=vars.types.get(path[0])!;
    if(path.length===1)return value;
    const constraint=vars.bounds.get(path[0]);
    if(path.length!==2||!constraint||!associatedItems(constraint.trait).has(path[1]))
      throw SyntaxError("unverified associated projection "+path.join("::"));
    return constraint.bindings.get(path[1])??ty(value.name+"::"+memberName(path[1]));
  }
  const g=parametersAt(row,end),args=g.params.map(p=>inputType(scope,p,vars));
  if(g.end!==row.length||vars.types.has(path[0]))throw SyntaxError("unsupported input type "+row.join(" "));
  if(row.length===1&&row[0]==="String"&&scope.prelude("String"))return ty("string");
  if(path.join("::")==="Vec"&&args.length===1&&scope.prelude("Vec")&&!vars.types.has("Vec"))return ty("Vec<>",args);
  if(path.join("::")==="Result"&&args.length===2&&scope.prelude("Result"))return ty("Result",args);
  if(path.join("::")==="Option"&&args.length===1&&scope.prelude("Option"))return ty("Option",args);
  const b=symbol(scope,path),params=b.indexType?[]:formals(b).params;
  if(b.kind==="trait"||args.length>params.length)
    throw SyntaxError("unexpected type arguments "+path.join("::"));
  for(const [i,p] of params.entries()){
    if(!args[i]&&p[1]==="=")args.push(defaultOf(b,p.slice(2),args,vars));
    if(!args[i]||(p[0]==="'")!==args[i].name.startsWith("$")||p[0]==="const")
      throw SyntaxError("incorrect generic argument "+i+" for "+b.name);
  }
  return ty(b.name,args,b);
}

export function recordVars(b:RecordBinding){
  if(b.indexType)return {params:[],vars:parameters([]),open:-1,row:[]};
  const d=b.expandedRecord??decl(b),g=formals(b),row=d.row;
  const open=row[g.end]==="where"?row.indexOf("{",g.end):g.end;
  if(open<0)throw SyntaxError("invalid input declaration");
  const vars=constrain(b.owner,g.params,open===g.end?[]:parts(row.slice(g.end+1,open)));
  return {params:g.params,vars,open,row};
}

// Explicit and defaulted parameters both participate in type equality.
// Resolve associated types again after substituting the caller's variables.
export function substitute(t:Type,bindings:Scope,vars:Vars):Type{
  if(t.binding)return {...t,args:t.args.map(x=>substitute(x,bindings,vars))};
  const [variable,key]=t.name.split("::"),value=bindings.get(variable);
  if(!value)return {...t,args:t.args.map(x=>substitute(x,bindings,vars))};
  if(!key)return {...value,borrow:t.borrow??value.borrow};
  const actual=vars.bounds.get(value.name);
  if(!actual||!associatedItems(actual.trait).has(key))throw SyntaxError("unresolved associated type "+key);
  return {...actual.bindings.get(key)??ty(value.name+"::"+key),borrow:t.borrow};
}

export function verifyBounds(required:Vars,bindings:Scope,actual:Vars){
  for(const [longer,shorter] of required.outlives){
    const lhs=bindings.get(longer)?.name,rhs=bindings.get(shorter)?.name;
    if(!lhs||!rhs||lhs==="$_"||rhs==="$_")throw SyntaxError("unknown lifetime argument");
    let proof:string|undefined=lhs;
    while(proof&&proof!==rhs&&proof!=="$static")proof=actual.outlives.get(proof);
    if(!proof)throw SyntaxError("missing lifetime bound "+lhs+": "+rhs);
  }
  for(const [key,bound] of required.bounds){
    const value=bindings.get(key),have=value&&actual.bounds.get(value.name);
    if(!have||!sameBinding(have.trait,bound.trait)||bound.args.length!==have.args.length||
       bound.args.some((x,i)=>!equal(have.args[i],substitute(x,bindings,actual))))
      throw SyntaxError("unverified constraint on "+key);
    for(const [name,t] of bound.bindings){
      const arg=have.bindings.get(name);
      if(!arg||!equal(arg,substitute(t,bindings,actual)))throw SyntaxError("unverified associated type "+name);
    }
  }
}

export function substitutions(t:Type,vars:Vars){
  const {vars:declared}=recordVars(t.binding!);
  const mapping:Scope=new Map([...declared.types.keys()].map((k,i)=>[k,t.args[i]]));
  verifyBounds(declared,mapping,vars);
  return mapping;
}
