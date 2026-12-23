// Look up methods on the original type, including implementations in
// other files. Infer the implementation's variables before matching the
// call. A name match alone never provides a method or a field.
import {parametersAt,parts} from "./item-syntax";
import {recordFields,typeName} from "./record-fields";
import {type Declaration,type RecordScope} from "./record-index";
import {equal,members,method,ty,type Method,type Type,type Scope} from "./receiver-types";
import {constrain,inputType,plain,recordVars,sameBinding,substitute,substitutions,verifyBounds,type Vars} from "./input-shapes";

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
    if(previous&&!equal(previous,actual))throw SyntaxError("inconsistent substitution "+declared.name);
    mapping.set(declared.name,actual);
    return;
  }
  if(!equal({...declared,args:[]},{...actual,args:[]})||declared.args.length!==actual.args.length)
    throw SyntaxError("incompatible receiver");
  declared.args.forEach((arg,i)=>infer(impl,arg,actual.args[i],mapping));
}

function operation(scope:RecordScope,d:Declaration,fn:Method,receiver:Type,vars:Vars){
  const model=implementation(scope,d),mapping:Scope=new Map();
  infer(model.vars,model.self,plain(receiver),mapping);
  if(mapping.size!==model.vars.types.size||fn.generics.length||fn.predicates.length||!fn.receiver||!fn.body)
    throw SyntaxError("unsupported operation "+fn.name);
  verifyBounds(model.vars,mapping,vars);
  const args=fn.params.map(p=>inputType(scope,p.type,model.vars));
  const result=inputType(scope,fn.result,model.vars);
  const actual=(v:Type)=>substitute(v,mapping,vars);
  // Express the signature with the record's own binders, not the
  // caller's. A method on a specialized concrete type cannot be widened.
  const own=recordVars(model.b).vars,rename:Scope=new Map();
  infer(model.vars,model.self,ty(model.b.name,[...own.types.values()],model.b),rename);
  const general=(v:Type)=>substitute(v,rename,own);
  const formal=fn.params.map((param,i)=>({name:typeName(param.name),type:general(args[i])}));
  return {b:model.b,fn,args:args.map(actual),result:actual(result),formal,returns:general(result)};
}

export function lookupOperation(from:RecordScope,receiver:Type,name:string,vars:Vars){
  const b=receiver.binding;
  if(!b)throw SyntaxError("unresolved input method "+name);
  const matches:ReturnType<typeof operation>[]=[];
  for(const scope of new Set([b.owner,...b.owner.implementations(b.name)])){
    for(const d of scope.source().implementations){
      if(!d.row.includes(name))continue;
      const open=d.row.indexOf("{",d.start);
      if(open<0||d.row.slice(d.start,open).includes("for"))continue;
      const start=parametersAt(d.row,d.start+1).end;
      if(!sameBinding(scope.find([d.row[start]]),b))continue;
      for(const item of members(d.row,open)){
        const j=item.start+Number(item.row[item.start]==="const");
        if(item.row[j]!=="fn"||item.row[j+1]!==name||!from.accessible(scope,item.vis))continue;
        const fn=method(item);
        if(fn)matches.push(operation(scope,d,fn,receiver,vars));
      }
    }
  }
  if(matches.length!==1)throw SyntaxError("unknown or ambiguous method "+b.name+"."+name);
  return matches[0];
}
export type InputField=ReturnType<typeof readField>;
export type InputOperation=ReturnType<typeof lookupOperation>;
