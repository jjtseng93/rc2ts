// Resolve methods inherited through a trait, with arguments expressed
// in the outer trait's binders. Rust may give the parent lifetimes
// different names or pass the arguments in a different order.
import {close,parametersAt,parts,type Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {decl,equal,formals,members,method,region,scalar,type Type,type Scope} from "./receiver-types";
import {type RecordScope,type RecordBinding} from "./record-index";
import {pathAt} from "./record-fields";
import {parameters,recordVars,sameBinding,substitute,substitutions,inputType,type Vars} from "./input-shapes";
import {id} from "./receiver-inputs";

function* bounds(row:Row){
  let start=0;
  for(let i=0;i<row.length;i++){
    if(row[i]==="<")i=close(row,i);
    else if(["(","[","{"].includes(row[i]))i=groupEnd(row,i)-1;
    else if(row[i]==="+"){yield row.slice(start,i);start=i+1;}
  }
  if(start<row.length)yield row.slice(start);
}

function instantiation(b:RecordBinding,args:Type[]){
  const params=formals(b).params;
  if(params.length!==args.length||params.some((r,i)=>(r[0]==="'")!==args[i].name.startsWith("$")))
    throw SyntaxError("incorrect trait arguments "+b.name);
  return new Map(params.map((p,i)=>[region(p),args[i]]));
}

export function traitMethod(vars:Vars,receiver:Type,key:string){
  const bound=vars.bounds.get(receiver.name);
  if(!bound||bound.bindings.size)throw SyntaxError("missing method bound on "+receiver.name);
  const root=bound.trait,own=parameters(formals(root).params);
  const visited=new Map<string,Type[]>(),resolutions=[];
  function* search(trait:RecordBinding,args:Type[]):Generator<{
    trait:RecordBinding;rename:Scope;fn:NonNullable<ReturnType<typeof method>>;
  }>{
    const seen=visited.get(id(trait));
    if(seen){
      if(seen.length!==args.length||seen.some((v,i)=>!equal(v,args[i])))
        throw SyntaxError("multiple instantiations of "+trait.name);
      return;
    }
    visited.set(id(trait),args);
    const rename=instantiation(trait,args);
    const {row}=decl(trait),g=formals(trait),open=row.indexOf("{",g.end);
    if(open<0)throw SyntaxError("missing trait body");
    for(const item of members(row,open)){
      if(item.row[item.start]!=="fn"||item.row[item.start+1]!==key)continue;
      const fn=method(item);
      if(!fn?.receiver||fn.body||fn.generics.length||fn.predicates.length)
        throw SyntaxError("unsupported trait method "+key);
      yield {trait,rename,fn};
    }
    if(row[g.end]!==":")return;
    const where=row.indexOf("where",g.end),end=where>0&&where<open?where:open;
    for(const parent of bounds(row.slice(g.end+1,end))){
      const p=pathAt(parent),next=trait.owner.find(p.path);
      // Projection constraints on external traits are not local methods.
      if(!next?.owner.local||next.kind!=="trait")continue;
      const a=parametersAt(parent,p.end);
      if(a.end!==parent.length)throw SyntaxError("unsupported supertrait "+parent.join(" "));
      const env=parameters(g.params);
      const values=a.params.filter(r=>r[1]!=="=").map(r=>substitute(inputType(trait.owner,r,env),rename,own));
      yield*search(next,values);
    }
  }
  for(const result of search(root,[...own.types.values()]))resolutions.push(result);
  if(resolutions.length!==1)throw SyntaxError("unknown or ambiguous trait method "+key);
  const {trait,rename,fn}=resolutions[0],env=parameters(formals(trait).params);
  const formal=(r:Row)=>substitute(inputType(trait.owner,r,env),rename,own);
  const mapping=instantiation(root,bound.args);
  const actual=(r:Row)=>substitute(formal(r),mapping,vars);
  return {b:root,fn,params:[] as string[],args:fn.params.map(p=>actual(p.type)),result:actual(fn.result),
    formal:fn.params.map(p=>({name:p.name,type:formal(p.type)})),returns:formal(fn.result)};
}

export function copied(t:Type){
  if(!t.binding)return scalar(t.name);
  const b=t.binding;
  return !b.indexType&&b.owner.prelude("Copy")&&decl(b).attrs.some(a=>
    a[0]==="derive"&&parts(a.slice(2,-1)).some(p=>p.length===1&&p[0]==="Copy"));
}

function derived(t:Type,scope:RecordScope,trait:Row,vars:Vars){
  const p=pathAt(trait),wanted=scope.find(p.path),b=t.binding;
  if(!b||wanted?.kind!=="trait"||!wanted.owner.local||b.indexType)return false;
  const g=parametersAt(trait,p.end);
  if(g.end!==trait.length||g.params.length!==formals(wanted).params.length)return false;
  const args=g.params.map(r=>inputType(scope,r,vars)),input=recordVars(b);
  const replace=substitutions(t,vars);
  return b.owner.derivedBounds(b.name).some(row=>{
    const name=pathAt(row);
    if(!sameBinding(b.owner.find(name.path),wanted))return false;
    const a=parametersAt(row,name.end);
    return a.end===row.length&&a.params.length===args.length&&a.params.every((r,i)=>
      equal(args[i],substitute(inputType(b.owner,r,input.vars),replace,vars)));
  });
}

// A named, concrete impl is also evidence for a bound on a supplied
// method parameter. Use only plain, non-generic impls of that exact trait.
function implemented(scope:RecordScope,t:Type,trait:Row){
  const b=t.binding;
  if(!b?.owner.local||t.args.length||trait.length!==1)return false;
  const bound=scope.find(trait);
  if(bound?.kind!=="trait"||!bound.owner.local||formals(bound).params.length)return false;
  const matched=[];
  for(const owner of new Set([b.owner,bound.owner]))for(const d of owner.source().implementations){
    const {row,start}=d;
    if(row[start+2]!=="for"||row[start+4]!=="{"||d.vis||d.attrs.length||
       !sameBinding(owner.find([row[start+1]]),bound)||!sameBinding(owner.find([row[start+3]]),b))continue;
    const actual=[...members(row,start+4)];
    const spec=decl(bound);
    if(spec.row[spec.start+2]!=="{")return false;
    const required=[...members(spec.row,spec.start+2)];
    if(!required.length||required.length!==actual.length)return false;
    for(const r of required){
      const f=method(r);
      if(!f||f.body||!f.receiver||f.predicates.length||f.generics.some(p=>p[0]!=="'"||p.length!==2))return false;
      const defs=actual.filter(m=>m.row[m.start+1]===f.name);
      const impl=defs.length===1&&method(defs[0]);
      if(!impl||!impl.body||impl.receiver!==f.receiver||impl.predicates.length||impl.params.length!==f.params.length||
        f.generics.join(" ")!==impl.generics.join(" "))return false;
      const env=parameters(f.generics);
      if(!equal(inputType(bound.owner,f.result,env),inputType(owner,impl.result,env))||
        f.params.some((p,i)=>!equal(inputType(bound.owner,p.type,env),inputType(owner,impl.params[i].type,env))))return false;
    }
    matched.push(d);
  }
  return matched.length===1;
}

// Verify bounds at the method's actual use. A same-named derive with a
// different trait argument does not provide the required implementation.
export function methodBounds(scope:RecordScope,rows:Row[],vars:Vars,declared:Vars,actual:Scope){
  const used=new Set<string>(),env={...declared,types:actual};
  for(const row of rows){
    const name=row[0],t=actual.get(name);
    if(!vars.types.has(name)||!t||t.borrow||row.length<3||row[1]!==":"||used.has(name))
      throw SyntaxError("unsupported operation bound "+row.join(" "));
    used.add(name);
    for(const trait of bounds(row.slice(2))){
      if(trait.join("")==="Copy"&&scope.prelude("Copy")&&copied(t))continue;
      if(!derived(t,scope,trait,env)&&!implemented(scope,t,trait))throw SyntaxError("unverified method bound "+trait.join(" "));
    }
  }
  return used;
}
// A supplied method can take an anonymous type parameter. Its caller
// must satisfy every bound. For a reflexive blanket impl, check that
// the same unconstrained variable appears on both sides of "for".
function reflexive(scope:RecordScope,trait:Row,env:Vars,actual:Type){
  const use=pathAt(trait),wanted=scope.find(use.path);
  if(wanted?.kind!=="trait"||!wanted.owner.local||actual.borrow)return false;
  const g=parametersAt(trait,use.end);
  if(g.end!==trait.length||g.params.length!==1||formals(wanted).params.length!==1||
     !equal(inputType(scope,g.params[0],env),actual))return false;
  return wanted.owner.source().implementations.some(({start,row,attrs})=>{
    if(row[start+1]!=="<"||row[start+3]!==">"||attrs.length)return false;
    const name=row[start+2],path=pathAt(row,start+4);
    return path.path.length!==0&&["<",name,">","for",name,"{"].every((t,i)=>t===row[path.end+i])&&
      sameBinding(wanted.owner.find(path.path),wanted);
  });
}

export function methodArgument(scope:RecordScope,row:Row,vars:Vars,value:Type){
  if(row[0]!=="impl")return inputType(scope,row,vars);
  if(!value.binding||value.borrow||value.args.length||row.length===1||row.at(-1)==="+")
    throw SyntaxError("expected a concrete input for an anonymous type parameter");
  for(const trait of bounds(row.slice(1))){
    if(trait.join("")==="Copy"&&scope.prelude("Copy")&&copied(value))continue;
    if(!reflexive(scope,trait,vars,value)&&!derived(value,scope,trait,vars))
      throw SyntaxError("unverified argument bound "+trait.join(" "));
  }
  return value;
}
