import {structuralFormat} from "./body-format";
// Keep each impl as an independent method table. Its full Rust identity
// includes the trait arguments as well as the receiver. In particular two
// conversions from the same input must not overwrite each other.
import {BodyInputs,ensure,readType} from "./body-inputs";
import {classify} from "./body-classify";
import {functionBodies} from "./body-control";
import {bindMethod,checkMethod,methodParams,traitDispatch} from "./body-bounds";
import {alias,bindTrait,equivalent,observeTrait} from "./body-associated";
import {BodyMethods} from "./body-methods";
import {metadataAttribute} from "./item-attributes";
import {genericBindings,parametersAt,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {attributes,declaration,type Declaration,type RecordIndex,type RecordBinding} from "./record-index";
import {decl,formals,equal,members,method,region,subst,ty,types,type Type,type Method} from "./receiver-types";
import {parameters} from "./input-shapes";
import {groupEnd,itemEnd} from "./rust";
import {readDirective,visibility,type Use,type Directives} from "./use";

export type Item=Declaration&{notes:Row};
export function bodyItems(input:Row){
  const t:Row=[],notes=new Map<number,Row>();
  for(const word of input)if(word.startsWith("//"))notes.set(t.length,[...notes.get(t.length)??[],word]);else t.push(word);
  const uses:Use[]=[],items:Item[]=[],header:Row=[];
  for(let i=0;i<t.length;){
    const k=visibility(t,attributes(t,i).end).end,end=itemEnd(t,k);
    ensure(end>k,"invalid body item");
    const docs:Row[]=[];
    for(let j=i;j<end;j++)if(notes.has(j))docs.push(notes.get(j)!);
    const d=declaration(t.slice(i,end));
    ensure(d.attrs.every(a=>metadataAttribute(a)||t[k]==="enum"&&a[0]==="derive"&&a[1]==="("&&
      a.at(-1)===")"&&a.slice(2,-1).every(x=>[",","Debug","PartialEq","Eq","Copy","Clone"].includes(x))),"unsupported body attribute");
    if(t[k]==="use"&&k===i&&!items.length){
      const plan:Directives={uses:[],modules:[]};
      ensure(readDirective(t,i,plan)===end&&plan.uses.length,"expected type use");
      uses.push(...plan.uses);header.push(...docs.flat());
    }else items.push({...d,notes:docs.flat()});
    i=end;
  }
  return {items,uses,header,footer:notes.get(t.length)??[]};
}
function methods(d:Declaration,open:number,required:boolean,bounded=false){
  const result=new Map<string,Method>();
  for(const item of members(d.row,open)){
    const fn=method(item,true,true);
    ensure(fn&&fn.receiver&&fn.receiver!=="mut"&&item.row[item.start]==="fn"&&!item.vis&&
      item.attrs.every(a=>metadataAttribute(a))&&!fn.predicates.length&&(bounded||!fn.generics.length)&&
      !!fn.body!==required&&!result.has(memberName(fn.name)),"unsupported trait member");
    result.set(fn.name,fn);
  }
  ensure(result.size,"empty trait");
  return result;
}
function generic(params:Row[]){
  genericBindings(params);
  ensure(params.every(p=>p.length===(p[0]==="'"?2:1)),"unresolved bounds");
  return parameters(params);
}
function name(t:Type):string{
  if(t.binding)return typeName(t.binding.name);
  if(t.name==="tuple")return t.args.map(name).join("_");
  return typeName(t.name);
}
type Signature={fn:Method;params:Type[];result:Type};
function localTrait(d:Item,view:BodyInputs){
  const {scope}=view,{start,row}=d,key=typeName(row[start+1]),g=parametersAt(row,start+2);
  ensure(row[start]==="trait"&&row[g.end]==="{"&&d.vis&&scope.find([key])?.owner===scope,"expected a local trait");
  const vars=generic(g.params),params=g.params.map(region);
  ensure(!vars.types.has("Self"),"trait Self parameter");
  vars.types.set("Self",ty("Self"));
  const required=new Map<string,Signature>(),lines:Row=[];
  for(const [k,fn] of methods(d,g.end,true)){
    const result=readType(scope,fn.result,vars),args=fn.params.map(p=>readType(scope,p.type,vars));
    const fields=["self: Self",...fn.params.map((p,i)=>typeName(p.name)+": "+view.type(p.type,args[i]))];
    lines.push(k+"("+fields.join(", ")+"): "+view.type(fn.result,result)+";");
    required.set(k,{fn,params:args,result});
  }
  const code="export interface "+key+types([...params,"Self"])+" {\n"+indent(lines.join("\n"))+"\n}";
  return {key,params,required,code};
}
function impl(d:Item,view:BodyInputs,trait:ReturnType<typeof localTrait>){
  const {scope}=view,{row,start}=d,g=parametersAt(row,start+1),vars=generic(g.params);
  const args=parametersAt(row,g.end+1),open=row.indexOf("{",args.end);
  ensure(row[start]==="impl"&&!d.vis&&row[g.end]===trait.key&&!vars.types.has(trait.key)&&
    row[args.end]==="for"&&open>args.end+1&&groupEnd(row,open)===row.length&&args.params.length===trait.params.length,"impl header");
  ensure(g.params.every(p=>p[0]!=="'"&&row.slice(g.end+1,open).includes(p[0])||
    p[0]==="'"&&row.slice(g.end+1,open).includes(p[1])),"unconstrained impl parameter");
  const values=args.params.map(a=>readType(scope,a,vars));
  const receiver=row.slice(args.end+1,open),self=readType(scope,receiver,vars);
  ensure(!self.borrow,"borrowed blanket impl");
  const substitute=new Map(trait.params.map((p,i)=>[p,values[i]]));
  substitute.set("Self",self);
  ensure(values.every((v,i)=>v.name.startsWith("$")===trait.params[i].startsWith("$")),"wrong trait parameter kind");
  const id=[trait.key,...values.map(name),"for",name(self)].join("_");
  const members=methods(d,open,false);
  ensure(members.size===trait.required.size,"missing method");
  // With no method body or specialization, let the ordinary item path
  // preserve ThisType and the readonly receiver instead of a static table.
  ensure(values.length||[...members.values()].some(fn=>fn.body!.length),"declaration-only trait impl");
  const header=view.type(receiver,self);
  vars.types.set("Self",self);
  const table:Row=[];
  for(const [key,fn] of members){
    const spec=trait.required.get(key);
    ensure(spec&&spec.fn.receiver===fn.receiver&&spec.params.length===fn.params.length,"unknown method "+key);
    const result=readType(scope,fn.result,vars);
    ensure(equal(subst(spec.result,substitute),result),"wrong trait result");
    const checker=new BodyMethods(view,vars,result);
    checker.bind("self",{type:fn.receiver==="shared"?{...self,borrow:"shared"}:self,ts:"self"});
    const fields=["self: "+header];
    for(const [i,p] of fn.params.entries()){
      const type=readType(scope,p.type,vars);
      ensure(equal(subst(spec.params[i],substitute),type),"wrong trait argument");
      const arg=p.name==="_"?"_"+i:typeName(p.name);
      checker.bind(arg,{ts:arg,type,mutable:type.borrow==="mut"});
      fields.push(arg+": "+view.type(p.type,type));
    }
    const returns=fn.result.join("")==="Self"?header:view.type(fn.result,result);
    const head=key+types(g.params.map(region))+"("+fields.join(", ")+"): "+returns;
    table.push("static "+head+" {\n"+indent(checker.body(fn.body!))+"\n}");
  }
  return {id,code:"export class "+id+" {\n"+indent(table.join("\n\n"))+"\n}"};
}

function externalTrait(b:RecordBinding,view:BodyInputs){
  const d=decl(b),g=formals(b);
  ensure(b.kind==="trait"&&d.row[g.end]==="{"&&d.vis,"external trait expected");
  const required=methods(d,g.end,true,true);
  const {env,observed}=observeTrait(b,[...required.values()].flatMap(f=>[...f.params.map(p=>p.type),f.result]));
  const lines:Row=[];
  for(const [key,fn] of required){
    const m=bindMethod(b.owner,fn,env);
    const result=readType(b.owner,fn.result,m.env);
    const fields=["self: Self",...fn.params.map(p=>typeName(p.name)+": "+view.internal(readType(b.owner,p.type,m.env)))];
    lines.push(key+types(methodParams(m,view,false))+"("+fields.join(", ")+"): "+view.internal(result)+";");
  }
  const params=g.params.map(p=>{
    const keys=observed.get(region(p));
    return region(p)+(keys?.size?" extends { "+[...keys].map(k=>"readonly "+k+": unknown").join("; ")+" }":"");
  });
  view.contract(b,[...params,"Self"],lines.join("\n"));
  return {observed,required};
}

function externalImpl(d:Item,view:BodyInputs){
  const {scope}=view,{row,start}=d,g=parametersAt(row,start+1),vars=generic(g.params);
  ensure(row[start]==="impl"&&row[g.end],"missing trait implementation");
  const key=typeName(row[g.end]),b=scope.find([key]),args=parametersAt(row,g.end+1),open=row.indexOf("{",args.end);
  ensure(row[start]==="impl"&&!d.vis&&b?.kind==="trait"&&b.owner!==scope&&b.owner.local&&
    row[args.end]==="for"&&open>args.end+1&&groupEnd(row,open)===row.length,"unsupported external implementation");
  ensure(g.params.every(p=>row.slice(g.end+1,open).includes(p.at(-1)!)),"unconstrained impl parameter");
  const values=args.params.map(r=>readType(scope,r,vars));
  const receiver=row.slice(args.end+1,open),self=readType(scope,receiver,vars);
  ensure(!self.borrow,"borrowed blanket impl");
  const polymorphic=!args.params.length&&!!self.binding;
  const id=polymorphic?key+"_for_"+name(self):self.name==="tuple"&&!self.binding?self.args.map(name).join(""):name(self);
  ensure(id&&!vars.types.has(id)&&!vars.types.has(key),"shadowed implementation name");
  const {observed,required}=externalTrait(b,view),env=bindTrait(b,values,observed);
  for(const [param,entry] of env.bounds){
    const actual=env.types.get(param)!;
    ensure(actual.binding,"expected concrete trait argument");
    const rename=new Map<string,Type>();
    for(const [i,p] of formals(actual.binding).params.entries()){
      const arg=actual.args[i];
      ensure(!arg.binding&&!arg.args.length&&vars.types.has(arg.name)&&!rename.has(arg.name),"specialized associated type");
      rename.set(arg.name,ty(region(p)));
    }
    for(const [k,t] of entry.bindings)view.member(actual.binding,k,"readonly "+k+": "+view.internal(subst(t,rename))+";");
  }
  env.types.set("Self",self);
  const fns=methods(d,open,false,true);
  ensure(fns.size===required.size,"missing trait methods");
  if(polymorphic)ensure([...fns.values()].some(f=>f.generics.length),"expected polymorphic operation");
  view.boxedOptions=polymorphic;
  view.dispatch=polymorphic?traitDispatch(view,b,required):undefined;
  const header=view.type(receiver,self);
  const target=view.use([key],b)+types([...values.map((t,i)=>view.type(args.params[i],t)),header]);
  vars.types.set("Self",self);
  const table:Row=[];
  for(const [k,fn] of fns){
    const spec=required.get(k);
    ensure(spec&&spec.receiver===fn.receiver&&spec.params.length===fn.params.length,"unknown method "+k);
    const declared=bindMethod(b.owner,spec,env),actual=bindMethod(scope,fn,vars);
    checkMethod(declared,actual);
    const result=readType(scope,fn.result,actual.env);
    ensure(equivalent(readType(b.owner,spec.result,declared.env),result),"wrong trait result "+k);
    const checker=new BodyMethods(view,actual.env,result);
    const params=methodParams(actual,view,true);
    checker.bind("self",{type:fn.receiver==="shared"?{...self,borrow:"shared"}:self,ts:"self"});
    const fields:Row=["self: "+header];
    for(const [i,p] of fn.params.entries()){
      const type=readType(scope,p.type,actual.env);
      ensure(equivalent(readType(b.owner,spec.params[i].type,declared.env),type),"wrong trait argument "+k+"."+p.name);
      const arg=p.name==="_"?"_"+i:typeName(p.name);
      checker.bind(arg,{ts:arg,type,mutable:type.borrow==="mut"});
      fields.push(arg+": "+view.type(p.type,type));
    }
    const returns=fn.result.join("")==="Self"?"typeof self":view.type(fn.result,result);
    const head=(polymorphic?"static ":"")+k+types(polymorphic?[...g.params.map(region),...params]:params)+
      "("+fields.join(", ")+")"+(returns==="void"?"":": "+returns);
    table.push(head+" {\n"+indent(checker.body(fn.body!))+"\n}");
  }
  if(polymorphic)return {id,code:"export class "+id+" {\n"+indent(table.join("\n\n"))+"\n}"};
  return {id,code:"export class "+id+types(g.params.map(region))+" implements "+target+" {\n"+indent(table.join("\n"))+"\n}"};
}

export function bodyModule(tokens:Row,ctx:RecordIndex){
  const m=bodyItems(tokens),[head,...rest]=m.items;
  if(head?.row[head.start]==="fn")return functionBodies(ctx,m);
  if(head?.row[head.start]==="enum")return classify(ctx,m);
  if(head?.row[head.start]==="impl"&&tokens.includes("write")&&tokens.includes("Debug"))return structuralFormat(ctx,m);
  const view=new BodyInputs(ctx,m.uses);
  if(head?.row[head.start]==="impl"){
    const result:Row=[],keys=new Set(m.uses.map(u=>u.local));
    view.aliasTarget=alias;
    for(const item of m.items){
      const {id,code}=externalImpl(item,view);
      ensure(!keys.has(id),"duplicate implementation "+id);keys.add(id);
      result.push("",...item.notes,code);
    }
    return [...m.header,...view.publish(),...result,...m.footer,""].join("\n");
  }
  ensure(head&&rest.length,"empty module");
  const trait=localTrait(head,view),keys=new Set([trait.key,...m.uses.map(u=>u.local)]);
  ensure(keys.size===m.uses.length+1,"import shadows trait");
  const result=[...head.notes,trait.code];
  for(const item of rest){
    const {id,code}=impl(item,view,trait);
    ensure(!keys.has(id),"duplicate implementation "+id);keys.add(id);
    result.push("",...item.notes,code);
  }
  return [...m.header,...view.publish(),"",...result,...m.footer,""].join("\n");
}
export function methodTables(tokens:Row,index:()=>RecordIndex){
  if(!(tokens.includes("impl")&&tokens.includes("for"))&&!(tokens.includes("fn")&&tokens.includes("match")))return;
  try{return bodyModule(tokens,index());}catch(error){if(!(error instanceof SyntaxError))throw error;}
}
