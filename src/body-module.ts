// Keep each impl as an independent method table. Its full Rust identity
// includes the trait arguments as well as the receiver. In particular two
// conversions from the same input must not overwrite each other.
import {BodyInputs,ensure,readType} from "./body-inputs";
import {BodyMethods} from "./body-methods";
import {metadataAttribute} from "./item-attributes";
import {genericBindings,parametersAt,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {attributes,declaration,type Declaration,type RecordIndex} from "./record-index";
import {equal,members,method,region,subst,ty,types,type Type,type Method} from "./receiver-types";
import {parameters} from "./input-shapes";
import {groupEnd,itemEnd} from "./rust";
import {readDirective,visibility,type Use,type Directives} from "./use";

type Item=Declaration&{notes:Row};
function items(input:Row){
  const t:Row=[],notes=new Map<number,Row>();
  for(const word of input)if(word.startsWith("//"))notes.set(t.length,[...notes.get(t.length)??[],word]);else t.push(word);
  const uses:Use[]=[],items:Item[]=[],header:Row=[];
  for(let i=0;i<t.length;){
    const k=visibility(t,attributes(t,i).end).end,end=itemEnd(t,k);
    ensure(end>k,"invalid body item");
    const docs:Row[]=[];
    for(let j=i;j<end;j++)if(notes.has(j))docs.push(notes.get(j)!);
    const d=declaration(t.slice(i,end));
    ensure(d.attrs.every(a=>metadataAttribute(a)),"unsupported body attribute");
    if(t[k]==="use"&&k===i&&!items.length){
      const plan:Directives={uses:[],modules:[]};
      ensure(readDirective(t,i,plan)===end&&plan.uses.length,"expected type use");
      uses.push(...plan.uses);header.push(...docs.flat());
    }else items.push({...d,notes:docs.flat()});
    i=end;
  }
  return {items,uses,header,footer:notes.get(t.length)??[]};
}
function methods(d:Declaration,open:number,required:boolean){
  const result=new Map<string,Method>();
  for(const item of members(d.row,open)){
    const fn=method(item,true,true);
    ensure(fn&&fn.receiver&&fn.receiver!=="mut"&&item.row[item.start]==="fn"&&!item.vis&&
      item.attrs.every(a=>metadataAttribute(a))&&!fn.predicates.length&&!fn.generics.length&&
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

export function bodyModule(tokens:Row,ctx:RecordIndex){
  const m=items(tokens),[head,...rest]=m.items,view=new BodyInputs(ctx,m.uses);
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
  if(!tokens.includes("trait")||!tokens.includes("impl")||!tokens.includes("for"))return;
  try{return bodyModule(tokens,index());}catch(error){if(!(error instanceof SyntaxError))throw error;}
}
