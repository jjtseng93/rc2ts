// Keep associated types in the trait's own namespace. A method in an
// implementation can spell either Self::Item or its actual concrete type.
// Compare the two Rust signatures before erasing a borrow or lifetime.
import {genericBindings,parametersAt,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {type Declaration,type RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {members,method,region,ty,type Method,type Type} from "./receiver-types";
import {inputType,parameters,type Vars} from "./input-shapes";

function bind(params:Row[]){
  genericBindings(params);
  if(params.some(p=>p[0]!=="'"&&p.length!==1))throw SyntaxError("unsupported implementation bound");
  return parameters(params);
}

export function resolveType(scope:RecordScope,row:Row,vars:Vars):Type{
  if(row[0]==="Result"&&!vars.types.has("Result")&&scope.prelude("Result")){
    const {params,end}=parametersAt(row,1);
    if(end!==row.length||params.length!==2)throw SyntaxError("invalid Result type");
    return ty("Result",params.map(r=>inputType(scope,r,vars)));
  }
  return inputType(scope,row,vars);
}

function checked(d:Declaration){
  if(d.attrs.some(a=>!metadataAttribute(a)))throw SyntaxError("unsupported associated item attribute");
}

function signature(d:Declaration){
  const fn=method(d);
  if(!fn||fn.name!==typeName(fn.name)||fn.receiver||fn.generics.length||fn.predicates.length||d.row[d.start]!=="fn"||
     !fn.result.length||fn.name==="constructor"||fn.name==="__proto__")
    throw SyntaxError("expected a static trait operation");
  const names=new Set<string>();
  for(const p of fn.params){
    const name=typeName(p.name);
    if(names.has(name))throw SyntaxError("duplicate function parameter "+name);
    names.add(name);
  }
  return fn;
}

function collect(d:Declaration,open:number,abstract:boolean){
  const slots=new Map<string,Row>(),methods=new Map<string,Method>();
  for(const item of members(d.row,open)){
    checked(item);
    if(item.vis)throw SyntaxError("unexpected visibility in trait item");
    const row=item.row.slice(item.start);
    if(row[0]==="type"){
      const name=typeName(row[1]);
      if(row[1]!==name||slots.has(name)||row.at(-1)!==";"||!abstract&&(row[2]!=="="||row.length<=4))
        throw SyntaxError("invalid associated type "+name);
      slots.set(name,row.slice(abstract?2:3,-1));
    }else{
      const fn=signature(item);
      if(!!fn.body===abstract||methods.has(fn.name))throw SyntaxError("invalid trait method "+fn.name);
      methods.set(fn.name,fn);
    }
  }
  if(!slots.size||!methods.size)throw SyntaxError("expected both associated types and methods");
  return {slots,methods};
}

export function trait(scope:RecordScope,d:Declaration){
  checked(d);
  const {row,start}=d,name=typeName(row[start+1]),binding=scope.find([name]);
  if(!binding||binding.owner!==scope||binding.kind!=="trait"||
     scope.source().items.get(name)?.row.join(" ")!==row.join(" "))
    throw SyntaxError("unverified local trait "+name);
  const g=parametersAt(row,start+2),vars=bind(g.params);
  const sized=row[g.end]===":"&&row[g.end+1]==="Sized"&&scope.prelude("Sized");
  const {slots,methods}=collect(d,g.end+(sized?2:0),true);
  for(const [key,bound] of slots){
    if(vars.types.has(key)||key==="Self"||bound.length&&
       (bound.length!==3||bound[0]!==":"||bound[1]!=="'"||!vars.types.has("$"+bound[2])))
      throw SyntaxError("unsupported associated type bound "+key);
  }
  const args=[...vars.types.values()];
  vars.types.set("Self",ty("Self"));
  vars.bounds.set("Self",{trait:binding,args,bindings:new Map()});
  return {name,slots,methods,params:g.params,vars};
}
export type Trait=ReturnType<typeof trait>;

export function implementation(scope:RecordScope,d:Declaration,base:Trait){
  checked(d);
  const {row,start}=d,g=parametersAt(row,start+1),vars=bind(g.params);
  const args=parametersAt(row,g.end+1),open=row.indexOf("{",args.end);
  if(d.vis||row[g.end]!==base.name||row[args.end]!=="for"||open<0||args.params.length!==base.params.length)
    throw SyntaxError("unexpected implemented trait");
  const rename=new Map<string,Row>();
  for(const [i,p] of base.params.entries()){
    const arg=args.params[i];
    if(arg.length!==p.length||(arg[0]==="'")!==(p[0]==="'")||!vars.types.has(region(arg)))
      throw SyntaxError("unsupported trait argument");
    rename.set(region(p),arg);
  }
  const target=row.slice(args.end+1,open),self=resolveType(scope,target,vars);
  for(const param of g.params){
    if(!row.slice(g.end,open).includes(param.at(-1)!))throw SyntaxError("unconstrained impl parameter");
  }
  const {slots,methods}=collect(d,open,false);
  if(slots.size!==base.slots.size||methods.size!==base.methods.size)
    throw SyntaxError("incomplete implementation of "+base.name);
  for(const [name,rhs] of slots){
    const bound=base.slots.get(name);
    if(!bound||vars.types.has(name)||rhs.includes("Self")||rhs.includes(name))
      throw SyntaxError("unsupported associated alias "+name);
    if(bound.length&&rhs[0]==="&"&&rhs[1]==="'"&&rhs[2]!=="static"&&rhs[2]!==rename.get("$"+bound[2])?.[1])
      throw SyntaxError("unverified associated lifetime "+name);
    resolveType(scope,rhs,vars);
  }
  function expand(r:Row,formal=false){
    const expanded:Row=[];
    for(let i=0;i<r.length;i++){
      if(r[i]==="Self"&&r[i+1]==="::"){
        const slot=slots.get(r[i+2]);
        if(!slot)throw SyntaxError("unknown associated type "+r[i+2]);
        expanded.push(...slot);
        i+=2;
      }else if(r[i]==="Self")expanded.push(...target);
      else if(formal&&r[i]==="'"&&rename.has("$"+r[i+1]))expanded.push(...rename.get("$"+r[++i])!);
      else if(formal&&rename.has(r[i]))expanded.push(...rename.get(r[i])!);
      else expanded.push(r[i]);
    }
    return expanded;
  }
  for(const [name,fn] of methods){
    const required=base.methods.get(name);
    if(!required||required.params.length!==fn.params.length)
      throw SyntaxError("mismatched static method "+name);
    const expected=[...required.params.map(p=>p.type),required.result];
    const actual=[...fn.params.map(p=>p.type),fn.result];
    if(expected.some((r,i)=>expand(r,true).join(" ")!==expand(actual[i]).join(" ")))
      throw SyntaxError("mismatched trait signature "+name);
  }
  const suffix=self.borrow==="shared"?"Ref":self.name;
  if(self.borrow==="mut"||!self.borrow&&!self.binding&&!["Option","Result"].includes(self.name))
    throw SyntaxError("unsupported or overlapping implementation target");
  return {name:"impl"+typeName(suffix),self,slots,methods,vars,expand};
}
export type Impl=ReturnType<typeof implementation>;

export function helper(scope:RecordScope,d:Declaration){
  checked(d);
  const fn=method(d);
  if(!fn?.body||fn.receiver||fn.predicates.length||d.row[d.start]!=="fn"||!fn.result.length||
     new Set(fn.params.map(p=>typeName(p.name))).size!==fn.params.length)
    throw SyntaxError("expected a local helper");
  const vars=bind(fn.generics);
  const args=fn.params.map(p=>resolveType(scope,p.type,vars));
  const returns=resolveType(scope,fn.result,vars);
  if(returns.borrow&&fn.result[1]==="'"&&!vars.types.has("$"+fn.result[2]))throw SyntaxError("unsupported helper lifetime");
  return {fn,vars,args,returns};
}
export type Helper=ReturnType<typeof helper>;
