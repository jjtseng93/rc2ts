// Project storage and the methods that return borrows or reset an Arc.
// This does not provide graph algorithms that happen to own such storage.
import {type RecordIndex,type RecordBinding,type RecordScope,type Declaration} from "./record-index";
import {genericBindings,parts,type Row} from "./item-syntax";
import {recordInitializer} from "./record-syntax";
import {recordFields,typeName} from "./record-fields";
import {CollectionTypes,type ElementType} from "./collection-types";
import {implementations} from "./receiver-inputs";
import {decl,formals,members,method,region,types,type Method} from "./receiver-types";
import {metadataAttribute} from "./item-attributes";
import {groupEnd} from "./rust";
import {indent} from "./record-code";
import {MethodSyntax} from "./method-syntax";

type Piece={rs:string;ts:string};
const line=(row:Row)=>row.join(" ");

export function storageShape(b:RecordBinding){
  const d=decl(b),{row}=d,g=formals(b);
  genericBindings(g.params);
  if(d.vis!=="pub"||b.kind!=="struct"||row[g.end]!=="{"||groupEnd(row,g.end)!==row.length||
     d.attrs.some(a=>!metadataAttribute(a)&&a[0]!=="derive"&&a[0]!=="non_exhaustive")||
     g.params.some(p=>p.length!==(p[0]==="'"?2:1)))throw SyntaxError("unsupported record "+b.name);
  const fields=recordFields(row.slice(g.end+1,-1));
  if(!fields.size||[...fields.values()].some(f=>f.initial||f.name==="constructor"))
    throw SyntaxError("unsupported storage fields");
  return {d,fields,params:new Set(g.params.map(region)),key:types(g.params.map(region))};
}

export function derivesDefault(d:Declaration){
  return d.attrs.some(a=>a[0]==="derive"&&a[1]==="("&&a.at(-1)===")"&&
    parts(a.slice(2,-1)).some(n=>line(n)==="Default"));
}

function projections(env:CollectionTypes,b:RecordBinding):Piece{
  const d=decl(b),{row}=d,g=formals(b),name=typeName(b.name);
  if(d.vis!=="pub"||g.params.length)throw SyntaxError("unsupported storage dependency "+name);
  if(b.kind==="type"&&row[g.end]==="="&&row.at(-1)===";"&&!d.attrs.some(a=>!metadataAttribute(a))){
    const rhs=env.read(row.slice(g.end+1,-1),new Set());
    if(rhs.borrow)throw SyntaxError("borrowed storage alias");
    return {rs:line(row),ts:"export type "+name+" = "+rhs.text+";"};
  }
  const shape=storageShape(b);
  if(!derivesDefault(d))throw SyntaxError("missing Default for "+name);
  const ts=["export class "+name+" {"];
  for(const f of shape.fields.values()){
    const t=env.read(f.type,shape.params);
    if(f.vis||t.borrow||t.storage!=="OnceLock"||f.name==="default")
      throw SyntaxError("unsupported default construction for "+f.name);
    ts.push("    #"+f.name+" = new "+t.text+"();");
  }
  ts.push("    static default() { return new this; }","}");
  return {rs:line(row),ts:ts.join("\n")};
}

function arcDefault(row:Row,arc:ElementType) {
  const arg=arc.args[0];
  if(arc.storage!=="Arc"||!arg?.binding||arg.binding.kind!=="struct"||arg.args.length||
     line(row)!==arg.name+" :: default ( )")throw SyntaxError("expected derived default");
  return arg.name+".default()";
}
function arcNew(row:Row,arc:ElementType,prev?:string){
  if(line(row.slice(0,4))!==arc.name+" :: new ("||groupEnd(row,3)!==row.length)throw SyntaxError("expected Arc constructor");
  return arc.name+".new("+arcDefault(row.slice(4,-1),arc)+(prev?", "+prev:"")+")";
}

function create(env:CollectionTypes,b:RecordBinding,shape:ReturnType<typeof storageShape>,
                fields:Map<string,ElementType>,fn:Method){
  const row=fn.body!;
  if(!["Self",b.name].includes(row[0])||row[1]!=="{"||groupEnd(row,1)!==row.length)
    throw SyntaxError("expected storage constructor");
  const init=recordInitializer(row.slice(2,-1),fields.keys());
  const keys=[...fields.keys()],available=new Map<string,string>();
  const params=fn.params.map(p=>{
    const type=env.read(p.type,shape.params);
    if(type.borrow||available.has(p.name))throw SyntaxError("unsupported storage constructor input");
    available.set(p.name,type.text);
    return typeName(p.name)+": "+type.text;
  });
  const args=init.fields.map(({key,value},i)=>{
    if(keys[i]!==key)throw SyntaxError("storage field order");
    const field=fields.get(key)!;
    if(value.length===1&&available.get(value[0])===field.text){
      available.delete(value[0]);return value[0];
    }
    return arcNew(value,field);
  });
  if(available.size||init.base)throw SyntaxError("unsupported storage constructor arguments");
  return "static "+fn.name+shape.key+"("+params.join(", ")+") { return new "+b.name+"("+args.join(", ")+"); }";
}

// Translate both branches of if let Some(x) = Arc::get_mut(&mut self.f).
// Passing the old handle to new also drops the replaced owner exactly once.
function reset(env:CollectionTypes,fields:Map<string,ElementType>,fn:Method){
  const row=fn.body!;
const input=new MethodSyntax(row);
  input.need("if","let","Some","(");
  const local=typeName(input.take());
  input.need(")","=");
  const arc=input.take();
  input.need("::","get_mut","(","&","mut","self",".");
  const name=input.take(),field=fields.get(name);
  if(!field||field.storage!=="Arc"||field.name!==arc||!env.scope.prelude("Some"))
    throw SyntaxError("unsupported mutable Arc borrow");
  input.need(")");
  const yes=new MethodSyntax(input.group("{"));
  input.need("else");
  const no=new MethodSyntax(input.group("{"));
  input.done();
  yes.need("*",local,"=");
  no.need("self",".",name,"=");
  if(yes.row.at(-1)!==";"||no.row.at(-1)!==";")throw SyntaxError("expected assignment");
  const target="this."+name;
  const value=arcDefault(yes.rest().slice(0,-1),field),replace=arcNew(no.rest().slice(0,-1),field,target);
  return [fn.name+"() {","    let "+local+" = "+field.name+".get_mut("+target+");",
    "    if ("+local+") {","        "+local+".value = "+value+";","    } else {","        "+target+" = "+replace+";","    }","}"].join("\n");
}

export function availableMethods(b:RecordBinding,only?:string){
  const result=new Map<string,{fn:Method;head:string}>();
  for(const {row,open,trait} of implementations(b)){
    if(trait.length)continue;
    for(const d of members(row,open)){
      if(d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a)))continue;
      const i=d.start+Number(d.row[d.start]==="const");
      if(d.row[i]!=="fn"||d.row[i+2]==="<")continue;
      if(only&&d.row[i+1]!==only)continue;
      const fn=method(d);
      if(!fn||!fn.body||fn.generics.length||fn.predicates.length)continue;
      if(result.has(fn.name))throw SyntaxError("ambiguous inherent method "+fn.name);
      result.set(fn.name,{fn,head:line(row.slice(0,open))});
    }
  }
  return result;
}

export function storageProjection(ctx:RecordIndex,b:RecordBinding,parent:RecordScope) {
  const scope=b.owner,env=new CollectionTypes(ctx,scope),name=typeName(b.name);
  if(!parent.directory()||scope.id.split("::").slice(0,-1).join("::")!==parent.id)
    throw SyntaxError("expected a collection in a submodule");
  env.nearby.set(parent,".");
  const shape=storageShape(b),fields=new Map<string,ElementType>();
  for(const f of shape.fields.values()){
    const field=env.read(f.type,shape.params);
    if(f.vis||field.borrow||!["Arc","IndexVec"].includes(field.storage??""))
      throw SyntaxError("unsupported private storage "+f.name);
    fields.set(f.name,field);
  }
  const methods=availableMethods(b),implemented=new Map<string,string>(),ops=new Map<string,ElementType>();
  for(const {fn} of methods.values()){
    if(fields.has(fn.name)||["prototype","constructor","caller","arguments"].includes(fn.name))
      throw SyntaxError("conflicting method "+fn.name);
    const result=line(fn.result),r=fn.body!;
    if(!fn.receiver&&result==="Self"&&r[1]==="{"){
      if(fn.params.some(p=>["this",name,...Array.from(fields.values(),t=>t.name)].includes(p.name)))
        throw SyntaxError("shadowed storage constructor");
      implemented.set(fn.name,create(env,b,shape,fields,fn));
    }
    if(fn.receiver==="mut"&&!fn.params.length&&!result&&line(r.slice(0,3))==="if let Some")
      implemented.set(fn.name,reset(env,fields,fn));
    if(fn.receiver==="shared"&&!fn.params.length&&line(r.slice(1,3))===":: clone"){
      const body=new MethodSyntax(r);
      const arc=body.take();
      body.need("::","clone","(","&","self",".");
      const key=body.take(),field=fields.get(key),output=env.read(fn.result,shape.params);
      body.need(")");
      body.done();
      if(!field||field.storage!=="Arc"||field.name!==arc||output.borrow||output.text!==field.text)
        throw SyntaxError("unsupported Arc clone");
      implemented.set(fn.name,fn.name+"(): "+field.text+" { return "+field.name+".clone(this."+key+"); }");
    }
  }
  for(const {fn} of methods.values()){
    if(fn.receiver!=="mut"||fn.params.length||fn.result[0]!=="&"||fn.result[1]!=="mut")continue;
    const body=new MethodSyntax(fn.body!);
    let prefix="";
    if(body.accept("self",".")){
      const call=body.take();
      body.need("(",")",";");
      if(!implemented.has(call)||methods.get(call)!.fn.result.length)throw SyntaxError("unimplemented storage operation");
      prefix="this."+call+"(); ";
    }
    body.need("&","mut","self",".");
    const key=body.take(),field=fields.get(key);
    body.done();
    const result=env.read(fn.result,shape.params);
    if(!field||field.storage!=="IndexVec"||field.text!==result.text)
      throw SyntaxError("invalid vector borrow "+fn.name);
    implemented.set(fn.name,fn.name+"(): "+field.text+" { "+prefix+"return this."+key+"; }");
    ops.set(fn.name,result);
  }
  if(!ops.size)throw SyntaxError("missing mutable collection method");
  const slots=[...fields].map(([key,t])=>"private "+key+": "+t.text);
  const ts=["export class "+name+shape.key+" {","    private constructor("+slots.join(", ")+") {}"];
  const source=[line(shape.d.row)];
  const groups=new Map<string,string[]>();
  for(const [key,{fn,head}]of methods){
    const code=implemented.get(key);
    if(!code)continue;
    ts.push(indent(code));
    const group=groups.get(head)??[];
    group.push(line(fn.decl.row));
    groups.set(head,group);
  }
  ts.push("}");
  for(const [head,group]of groups)source.push(head+" { "+group.join(" ")+" }");
  const pieces=new Map<string,Piece>([[name,{ts:ts.join("\n"),rs:source.join("\n")}]]);
  for(const [key,dep]of env.internal){
    if(key!==name)pieces.set(key,projections(env,dep));
  }
  const {code,lines}=env.imports.render();
  for(const key of scope.source().items.keys()){
    const item=pieces.get(key);
    if(item){code.push("",item.ts);lines.push(item.rs);}
  }
  return {ts:code.join("\n")+"\n",source:lines.join("\n"),ops};
}
