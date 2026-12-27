// Commands and filesystem helpers shared between a build module and its
// sibling callers. Resolve each public member from its defining Rust scope.
// An imported implementation must already be available in the output tree.
import {BodyReader,type Expr} from "./body-syntax";
import {ensure} from "./body-inputs";
import {type Row,functionHeader,parameter} from "./item-syntax";
import {readDirective,visibility,type Directives} from "./use";
import {attributes,declaration,type Declaration,type RecordIndex,type RecordScope} from "./record-index";
import {memberName,recordFields,typeName} from "./record-fields";
import {groupEnd,itemEnd} from "./rust";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import {ProjectBody} from "./host-project-body";
import {HostTypes} from "./host-types";
import {attributeComment,metadataAttribute} from "./item-attributes";

const runtime=new Map([
  ["std::path::Path","Path"],["std::path::PathBuf","HostPath"],["std::env","env"],
  ["std::process::Command","Command"],["std::process","process"],["std::fs","TreeFs"],
  ["std::ffi::os_str::OsStr","OsStr"],["std::ffi::OsStr","OsStr"],["std::sync::atomic::AtomicBool","AtomicBool"],
  ["core::sync::atomic::AtomicBool","AtomicBool"],["core::sync::atomic::Ordering","Ordering"],
  ["std::sync::atomic::Ordering","Ordering"],["std::io","io"],
]);
export interface Parameter {name:string;type:string;borrow:string;mutable:boolean}
export interface Op {
  scope:RecordScope;name:string;owner?:string;receiver:string;params:Parameter[];result:string;body:Row;async:boolean;
  visible:boolean;constant:boolean;notes:Row;offset:number;
}
type Field={type:string;visible:boolean};
type Class={scope:RecordScope;fields:Map<string,Field>;methods:Map<string,Op>;drop:boolean;visible:boolean};
type Static={name:string;type:string;init:Expr};
const forbidden=new Set(["constructor","prototype","__proto__","undefined","await","yield","then","arguments","console","Array","Error","JSON","String"]);
export function binding(name:string){
  ensure(!forbidden.has(name),"conflicting identifier "+name);
  return typeName(name);
}
const publicItem=(d:Declaration)=>d.vis==="crate"||d.vis==="pub";
function docs(d:Declaration){
  ensure(d.attrs.every(a=>metadataAttribute(a)||d.row[d.start]==="fn"&&a.join("")==="track_caller"),
    "unexpected host attribute");
  return d.attrs.map(a=>attributeComment(["#","[",...a,"]"]));
}
function read(s:RecordScope,ty:Row):string{
  const text=ty.join("");
  if(text==="bool"||text==="str"){ensure(s.primitive(text),"shadowed primitive");return text;}
  if(text==="'staticstr"&&ty.length===3&&s.primitive("str"))return "static_str";
  if(["String","Vec<String>","[String]"].includes(text)&&s.prelude("String")&&
     (text!=="Vec<String>"||s.prelude("Vec")))return text;
  if(ty[0]==="impl"&&ty[1]==="AsRef"&&ty[2]==="<"&&ty[4]===">"&&ty.length===5&&s.prelude("AsRef")){
    const inner=read(s,[ty[3]]);
    ensure(["Path","OsStr"].includes(inner),"unsupported AsRef");
    return "AsRef<"+inner+">";
  }
  const path=ty.filter(x=>x!=="::"),b=s.find(path);
  ensure(b&&path.join("::")===text,"unresolved type "+text);
  if(b.external&&runtime.has(b.external))return runtime.get(b.external)!;
  ensure(b.kind==="struct"&&b.owner.local&&text===b.name,"unsupported project type "+text);
  return text;
}
function parameterType(s:RecordScope,p:Row):Parameter{
  const item=parameter(p);
  ensure(item,"expected named parameter");
  const borrow=item.type[0]!=="&"?"":item.type[1]==="mut"?"mut":"shared";
  const type=read(s,item.type.slice(borrow==="mut"?2:borrow?1:0));
  return {name:binding(item.name),type,borrow,mutable:borrow==="mut"||item.mutable};
}
function operation(s:RecordScope,d:Declaration,owner?:string,at=0):Op{
  const {row,start}=d,constant=row[start]==="const",h=functionHeader(row,start+Number(constant));
  ensure(h&&!h.generics.length&&!h.predicates.length&&row[h.body]==="{"&&groupEnd(row,h.body)===row.length,
    "invalid method signature");
  const first=h.params[0]?.join(""),receiver=owner&&["&self","&mutself"].includes(first)?first:"";
  const params=h.params.slice(Number(!!receiver)).map(p=>parameterType(s,p));
  const body=row.slice(h.body+1,-1),result=h.result.length?read(s,h.result):"void";
  ensure(!forbidden.has(h.name),"conflicting method "+h.name);
  return {scope:s,name:owner?memberName(h.name):binding(h.name),owner,receiver,params,result,body,async:body.some((t,i)=>t==="::"&&
    s.find([body[i-1]])?.external==="std::fs"),constant,visible:publicItem(d),notes:docs(d),offset:at+h.body+1};
}

export class Project {
  readonly classes=new Map<string,Class>();
  readonly ops=new Map<string,Op>();
  readonly statics=new Map<string,string>();
  readonly known=new Map<string,string>();
  readonly host:HostTypes;
  readonly imports=new Map<RecordScope,Set<string>>();
  readonly comments=new Map<number,Row>();
  constructor(readonly ctx:RecordIndex){this.host=new HostTypes(ctx.scope,[],ctx.env);}
  type(name:string){
    if(this.classes.has(name)||name==="void")return name;
    if(name==="Vec<String>")return this.host.use("Vec")+"<string>";
    if(name==="String")return "string";
    if(name==="HostPath")return this.host.use(name,"PathBuf");
    if(name.startsWith("AsRef<"))return this.host.use("AsRef")+"<"+this.host.use(name.slice(6,-1))+">";
    ensure(runtimeHas(name),"unknown rendered type "+name);
    return this.host.use(name);
  }
  fields(s:RecordScope,d:Declaration){
    const {row,start}=d,name=binding(row[start+1]),fields=new Map<string,Field>();
    ensure(!["Path","HostPath","PathBuf","bool","str","static_str","Ordering","AtomicBool","Command",
      "IoResult","Entries","EntriesResult","Entry","EntryResult","Metadata","MetadataResult",
      "Spawn","Child","Wait","ExitStatus","Env","EnvOs","Strings","MaybeString","AsRef","Vec","OsStr"].includes(name),
      "ambiguous runtime record");
    ensure(row[start+2]==="{"&&groupEnd(row,start+2)===row.length&&!this.classes.has(name),"invalid project record");
    for(const [key,f] of recordFields(row.slice(start+3,-1))){
      if(s!==this.ctx.scope&&!f.vis)continue;
      ensure(!f.initial,"defaulted field");
      const borrowed=f.type[0]==="&",type=read(s,borrowed?f.type.slice(1):f.type);
      ensure(!borrowed||type==="static_str","unsupported borrowed field");
      if(s!==this.ctx.scope&&s.find([type])?.kind==="struct"&&!runtimeHas(type)&&type!=="HostPath")
        ensure(this.ctx.scope.find([type])?.owner===s.find([type])?.owner,"unresolved imported field type");
      fields.set(binding(key),{type,visible:f.vis==="pub"||f.vis==="crate"});
    }
    this.classes.set(name,{scope:s,fields,methods:new Map(),drop:false,visible:publicItem(d)});
    return name;
  }
  impl(s:RecordScope,d:Declaration,at:number,foreign=false){
    const {row,start}=d,drop=row[start+2]==="for",open=start+(drop?4:2),owner=row[open-1],cls=this.classes.get(owner);
    ensure(cls&&cls.scope===s&&!d.vis&&!d.attrs.length&&(!drop||row[start+1]==="Drop"&&s.prelude("Drop")&&!cls.drop),"invalid project impl");
    let pos=at+open+1;
    for(const m of members(row,open)){
      if(!foreign||publicItem(m)||drop){
        const op=operation(s,m,owner,pos);
        ensure(!cls.methods.has(op.name)&&!cls.fields.has(op.name),"conflicting class member");
        if(drop){
          ensure(op.name==="drop"&&op.receiver==="&mutself"&&!op.params.length&&op.result==="void"&&!op.async,"invalid drop");
          cls.drop=true;op.visible=true;
        }
        cls.methods.set(op.name,op);
      }
      pos+=m.row.length;
    }
  }
  imported(path:Row){
    const s=this.ctx.scope,b=s.find(path),name=path.at(-1)!;
    ensure(b&&b.owner.local&&b.owner!==s&&b.name===name&&!b.external,"expected local project dependency "+name);
    const from=b.owner,d=from.source().items.get(name);
    ensure(d&&publicItem(d)&&["fn","struct"].includes(b.kind),"unavailable public declaration "+name);
    const head="export "+(b.kind==="fn"?"function "+name+"(":"class "+name+" {");
    ensure(this.ctx.recordExport?.(from,name,head),"missing translated dependency "+name);
    const names=this.imports.get(from)??new Set<string>();
    if(names.has(name))return;
    names.add(name);this.imports.set(from,names);
    if(b.kind==="fn"){
      ensure(!this.ops.has(name),"conflicting imported function");
      this.ops.set(name,operation(from,d));
    }else{
      this.fields(from,d);
      for(const impl of from.source().implementations){
        const i=impl.start;
        if(impl.row[i+1]===name&&impl.row[i+2]==="{"||impl.row[i+2]==="for"&&impl.row[i+3]===name)this.impl(from,impl,0,true);
      }
    }
  }
}
const runtimeHas=(key:string)=>["str","static_str","bool","Path","Command","String","AtomicBool","Ordering"].includes(key);

function renderOp(p:Project,op:Op){
  const body=new ProjectBody(p,op),args=op.params.map(a=>a.name+": "+p.type(a.type));
  const prefix=op.owner?((op.visible?"public ":"private ")+(op.receiver?"":"static ")):op.visible?"export ":"";
  const title=prefix+(op.async?"async ":"")+(op.owner?"":"function ")+op.name+"("+args.join(", ")+")";
  const output=p.type(op.result);
  return [...op.notes,title+(op.async?": Promise<"+output+">":op.result==="void"?"":": "+output)+" {",
    indent(body.render()),"}"].join("\n");
}

export function projectModule(tokens:Row,ctx:RecordIndex){
  const row:Row=[],p=new Project(ctx),s=ctx.scope;
  for(const token of tokens){
    if(token.startsWith("//"))p.comments.set(row.length,[...p.comments.get(row.length)??[],token]);
    else row.push(token);
  }
  ensure(row.join(" ")===s.source().tokens.join(" "),"different project source");
  const directives:Directives={uses:[],modules:[]},out:(()=>string)[]=[],seen=new Set<string>();
  let i=0;
  while(row[i]==="use")i=readDirective(row,i,directives);
  for(const u of directives.uses){
    const b=s.find(u.path),local=s.find([u.local]);
    ensure(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&!seen.has(u.local)&&b&&local&&
      b.owner===local.owner&&b.name===local.name&&b.external===local.external,"unverified project import "+u.local);
    seen.add(u.local);
    if(!b.external){p.imported(u.path);continue;}
    const key=runtime.get(b.external);
    ensure(key,"unsupported host import "+b.external);
    p.known.set(u.local,key);
    if(key!=="io")p.host.use(key,u.local);
  }
  const leading=(at:number,end:number)=>[...p.comments].flatMap(([k,v])=>at<=k&&k<end?v:[]);
  const header=leading(0,i);
  while(i<row.length){
    const start=visibility(row,attributes(row,i).end).end,end=itemEnd(row,start);
    ensure(end>i,"empty project item");
    const d=declaration(row.slice(i,end)),key=row[start],name=row[start+1];
    if(key==="impl"){
      p.impl(s,d,i);
      i=end;continue;
    }
    ensure(!seen.has(name),"duplicate item "+name);
    seen.add(binding(name));
    if(key==="struct"){
      p.fields(s,d);
      const notes=[...leading(i,end),...d.attrs.map(a=>attributeComment(["#","[",...a,"]"]))];
      ensure(d.attrs.every(a=>a[0]==="derive"&&a.slice(2,-1).every(t=>t===","||["Debug","Clone"].includes(t)&&s.prelude(t))),"unsupported project derive");
      const cls=p.classes.get(name)!;
      out.push(()=>{
        const args=[...cls.fields].map(([key,f])=>(f.visible?"public ":"private ")+key+": "+p.type(f.type));
        const ctor=([...cls.fields.values()].every(f=>f.visible)?"":"private ")+"constructor(\n"+indent(args.join(",\n")+",")+"\n) {}";
        return [...notes,(cls.visible?"export ":"")+"class "+name+" {",indent(ctor),
          ...[...cls.methods.values()].map(fn=>indent(renderOp(p,fn))),"}"].join("\n");
      });
    }else if(key==="fn"){
      const op=operation(s,d,undefined,i);
      op.notes.unshift(...leading(i,op.offset));p.ops.set(name,op);
      out.push(()=>renderOp(p,op));
    }else if(key==="static"){
      ensure(!d.vis&&row[start+2]===":"&&row[start+4]==="="&&row[end-1]===";","expected private static");
      const type=read(s,[row[start+3]]),input=row.slice(start+5,end-1),reader=new BodyReader(input),init=reader.expr();
      ensure(reader.pos===input.length,"incomplete static");
      const entry:Static={name,type,init},notes=[...leading(i,end),...docs(d)];
      p.statics.set(name,type);
      out.push(()=>[...notes,"const "+entry.name+": "+p.type(type)+" = "+new ProjectBody(p).constant(entry.init,type)+";"].join("\n"));
    }else throw SyntaxError("unsupported project item "+key);
    i=end;
  }
  ensure(p.statics.size&&p.classes.size,"expected project records and statics");
  const body=out.map(f=>f());
  const imports=[...p.imports].map(([from,names])=>"import { "+[...names].join(", ")+" } from "+JSON.stringify(ctx.relative(from))+";");
  return [...header,p.host.render(),...imports,"",body.join("\n\n"),...leading(i,i+1),""].join("\n");
}
