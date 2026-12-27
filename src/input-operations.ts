// Look up methods on the original type, including implementations in
// other files. Infer the implementation's variables before matching the
// call. A name match alone never provides a method or a field.
import {parametersAt,parts} from "./item-syntax";
import {recordFields,typeName} from "./record-fields";
import {declaration,type Declaration,type RecordScope} from "./record-index";
import {equal,members,method,ty,type Method,type Type,type Scope} from "./receiver-types";
import {constrain,inputType,parameters,plain,recordVars,sameBinding,substitute,substitutions,verifyBounds,type Vars} from "./input-shapes";
import {methodArgument,methodBounds,traitMethod} from "./input-traits";
import {borrowedAlias} from "./input-alias";
import {projectedInput,impliedBounds} from "./input-projected";
import {sharedVectorView} from "./collection-types";
import {generatedQuery} from "./generated-queries";

export function implementation(scope:RecordScope,d:Declaration){
  const {row,start}=d;
  if(d.vis||row[start]!=="impl")throw SyntaxError("expected an inherent implementation");
  const g=parametersAt(row,start+1),open=row.indexOf("{",g.end);
  const where=row.indexOf("where",g.end),end=where<0||where>open?open:where;
  if(open<0||row.slice(g.end,end).includes("for"))throw SyntaxError("expected an inherent impl");
  const vars=constrain(scope,g.params,parts(row.slice(end+1,open)));
  const self=inputType(scope,row.slice(g.end,end),vars);
  if(self.borrow||!self.binding||!["struct","type","enum"].includes(self.binding.kind))
    throw SyntaxError("invalid implementation receiver");
  substitutions(self,vars);
  return {scope,self,b:self.binding,vars,params:g.params,receiver:row.slice(g.end,end),open};
}

export function readField(scope:RecordScope,receiver:Type,key:string,vars:Vars){
  const b=receiver.binding;
  if(!b||b.kind!=="struct")throw SyntaxError("not a structural input "+receiver.name);
  const input=recordVars(b);
  if(input.row[input.open]!=="{")throw SyntaxError("expected a named field on "+b.name);
  const matches=parts(input.row.slice(input.open+1,-1)).filter(r=>r.includes(key)).flatMap(r=>{
    const field=recordFields(r).get(key);
    return field?[field]:[];
  });
  const [field]=matches;
  if(matches.length!==1||!scope.accessible(b.owner,field.vis))
    throw SyntaxError("unknown or private field "+b.name+"."+key);
  const declared=inputType(b.owner,field.type,input.vars);
  const actual=substitute(declared,substitutions(receiver,vars),vars);
  return {b,key,declared,actual};
}

function infer(impl:Vars,declared:Type,actual:Type,mapping:Scope){
  if(declared.borrow!==actual.borrow)throw SyntaxError("unexpected reference");
  if(!declared.binding&&impl.types.has(declared.name)){
    const previous=mapping.get(declared.name);
    if(previous&&!equal(previous,plain(actual)))throw SyntaxError("inconsistent substitution "+declared.name);
    mapping.set(declared.name,plain(actual));
    return;
  }
  if(!equal({...declared,args:[]},{...actual,args:[]})||declared.args.length!==actual.args.length)
    throw SyntaxError("incompatible receiver");
  declared.args.forEach((arg,i)=>infer(impl,arg,actual.args[i],mapping));
}

function operation(scope:RecordScope,d:Declaration,fn:Method,receiver:Type,vars:Vars,values:Type[],view:View){
  const model=implementation(scope,d),mapping:Scope=new Map();
  infer(model.vars,model.self,plain(receiver),mapping);
  if(mapping.size!==model.vars.types.size||!fn.receiver||!fn.body||fn.params.length!==values.length)
    throw SyntaxError("unsupported operation "+fn.name);
  const regionsOnly=model.params.every(p=>p[0]==="'");
  verifyBounds(regionsOnly?impliedBounds(model.self,model.vars,mapping):model.vars,mapping,vars);
  if(regionsOnly){
    const concrete=projectedInput(scope,fn,model.vars,values);
    if(concrete){
      return {b:model.b,fn,params:[] as string[],...concrete,
        formal:fn.params.map((p,i)=>({name:typeName(p.name),type:concrete.args[i]})),returns:concrete.result};
    }
  }
  const local=parameters(fn.generics),env=parameters(fn.generics,model.vars);
  // A lifetime occurring only on outer references is erased by
  // inputType. Prove a unique input borrow for each such binder.
  for(const p of fn.generics){
    if(p[0]!=="'"||p.length!==2)continue;
    const uses=fn.params.filter(arg=>arg.type[0]==="&"&&arg.type[1]==="'"&&arg.type[2]===p[1]);
    const positions=[fn.result,...fn.params.map(x=>x.type)].every(r=>
      r.every((x,i)=>x!=="'"||r[i+1]!==p[1]||r[i-1]==="&"));
    if(positions&&uses.length===1&&!fn.predicates.some(row=>row.includes(p[1])))local.types.delete("$"+p[1]);
  }
  const args=fn.params.map((p,i)=>methodArgument(scope,p.type,env,values[i]));
  const result=inputType(scope,fn.result,env);
  const actual=(v:Type)=>substitute(v,mapping,vars);
  // The callee may name a shared slice while the input owns the vector.
  // No conversion is needed at runtime for a verified transparent view.
  const call=args.map((type,i)=>{
    const value=values[i];
    if(value.borrow==="shared"&&type.borrow==="shared"&&value.binding&&type.binding&&
       !sameBinding(value.binding,type.binding)&&sharedVectorView(value.binding,type.binding)){
      view(value.binding,type.binding);
      return {...type,name:value.name,binding:value.binding};
    }
    return type;
  });
  if(local.types.size){
    const inferred:Scope=new Map();
    for(const [i,t] of call.entries())infer(local,actual(t),values[i],inferred);
    if(inferred.size!==local.types.size)throw SyntaxError("uninferred method type");
    for(const [k,v] of inferred)mapping.set(k,v);
  }
  const restricted=methodBounds(scope,[...fn.generics.filter(p=>p[1]===":"),...fn.predicates],local,vars,mapping);
  // Express the signature with the record's own binders, not the
  // caller's. A method on a specialized concrete type cannot be widened.
  const own=recordVars(model.b).vars,rename:Scope=new Map();
  infer(model.vars,model.self,ty(model.b.name,[...own.types.values()],model.b),rename);
  // Publish a bounded parameter only for the argument for which its
  // predicates were checked. Keep unbounded lifetimes polymorphic.
  const params=[...local.types.keys()].filter(k=>!restricted.has(k));
  if(params.some(p=>own.types.has(p)))throw SyntaxError("shadowed method type");
  const ownerType=(t:Type):Type=>{
    if(!t.binding&&vars.types.has(t.name)){
      const keys=[...mapping].filter(([key,x])=>rename.has(key)&&equal(x,t));
      if(keys.length!==1)throw SyntaxError("unresolved method specialization");
      return rename.get(keys[0][0])!;
    }
    return {...t,args:t.args.map(ownerType)};
  };
  for(const key of restricted)rename.set(key,ownerType(mapping.get(key)!));
  const general=(v:Type)=>substitute(v,rename,own);
  const formal=fn.params.map((param,i)=>({name:typeName(param.name),type:general(args[i])}));
  return {b:model.b,fn,params,args:call.map(actual),result:actual(result),formal,returns:general(result)};
}

type View=(vector:NonNullable<Type["binding"]>,slice:NonNullable<Type["binding"]>)=>void;
export function lookupOperation(from:RecordScope,receiver:Type,name:string,vars:Vars,values:Type[],view:View,supplied=false){
  const b=receiver.binding;
  if(!b)return traitMethod(vars,receiver,name);
  const matches:ReturnType<typeof operation>[]=[];
  for(const scope of new Set([b.owner,...b.owner.implementations(b.name)])){
    const impls=scope.source().implementations;
    for(const d of b.kind==="enum"?[...impls,...scope.expandedImpls()]:impls){
      if(!d.row.includes(name))continue;
      const open=d.row.indexOf("{",d.start);
      if(open<0||d.row.slice(d.start,open).includes("for"))continue;
      const start=parametersAt(d.row,d.start+1).end;
      if(!sameBinding(scope.find([d.row[start]]),b))continue;
      for(const item of members(d.row,open)){
        const j=item.start+Number(item.row[item.start]==="const");
        if(item.row[j]!=="fn"||item.row[j+1]!==name||!from.accessible(scope,item.vis))continue;
        const fn=method(item);
        if(fn)matches.push(operation(scope,d,fn,receiver,vars,values,view));
      }
    }
  }
  if(!matches.length&&b.kind==="type")matches.push(...borrowedAlias(from,receiver,name,values));
  if(supplied&&values.length===1&&b.owner.generatedMethod(b.name,name)){
    if(matches.length)throw SyntaxError("ambiguous generated method "+name);
    const {signature,input,result}=generatedQuery(receiver,name,values[0],true);
    const fn=method(declaration(["fn",name,...signature,";"]));
    if(!fn||fn.receiver!=="value"||fn.params.length!==1||input.args.length||result.args.length)
      throw SyntaxError("unsupported generated method "+name);
    return {b,fn,params:[] as string[],args:[input],result,formal:[{name:fn.params[0].name,type:input}],returns:result};
  }
  if(matches.length!==1)throw SyntaxError("unknown or ambiguous method "+b.name+"."+name);
  return matches[0];
}
export type InputField=ReturnType<typeof readField>;
export type InputOperation=ReturnType<typeof lookupOperation>;
