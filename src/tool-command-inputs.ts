import {dirname,relative} from "node:path";
// Resolve every helper reached through a parent glob. The projections cover
// only functions traversed by the tests and enum fields used by their errors.
import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import {metadataAttribute} from "./item-attributes";
import {functionHeader,parameter,type Row} from "./item-syntax";
import {variants,type Variant} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {readDirective,type Directives} from "./use";

export type ToolFn={name:string;params:{id:string;t:string}[];result:string;body:Row;source:Row;ts?:string};
const std=new Map([
  ["Command","std::process::Command"],["PathBuf","std::path::PathBuf"],["OsString","std::ffi::os_str::OsString"],
]);
export class ToolInputs{
  readonly owner:RecordScope;
  readonly imports=new Set<string>();
  readonly functions=new Map<string,ToolFn>();
  private routes=new Map<string,Row>();
  private version?:RecordBinding;
  private error?:{b:RecordBinding;ts:string;cases:Map<string,Variant>};
  constructor(readonly ctx:RecordIndex){
    const owner=ctx.scope.parent?.();
    ensure(owner&&owner.local,"missing tool provider");
    this.owner=owner;
    for(const use of owner.source().uses){
      const d:Directives={uses:[],modules:[]};
      if(readDirective(use,0,d)!==use.length)continue;
      for(const item of d.uses)if(!item.glob&&item.local===item.path.at(-1))this.routes.set(item.local,item.path);
    }
  }
  verify(id:string){
    const b=this.owner.find([id]);
    ensure(b&&this.routes.has(id),"missing tool import "+id);
    if(std.has(id))ensure(b.external===std.get(id),"wrong standard type "+id);
    else if(id==="debug")ensure(b.kind==="macro"&&b.owner.registry?.startsWith("tracing-"),"wrong debug macro");
    else if(id==="Itertools")ensure(b.kind==="trait"&&b.owner.registry?.startsWith("itertools-"),"wrong join trait");
    else throw SyntaxError("unsupported process API "+id);
  }
  target(name:string){
    const b=this.ctx.scope.find([name]);
    ensure(b&&b.kind==="struct"&&b.owner.local&&b.name===name&&this.routes.has(name)&&
      b.owner===this.owner.find([name])?.owner,"unresolved public constructor");
    const full=this.ctx.load(b.owner);
    ensure(full?.includes("export class "+name+" {")&&full.includes("static new("),"untranslated tool input "+name);
    ensure(!this.version||this.version.name===name,"multiple external input types");
    this.version=b;
    this.imports.add(name);
    return b;
  }
  constructorCall(name:string,args:Row){
    const b=this.target(name);
    const d=b.owner.source().implementations.find(x=>shape(x.row.slice(x.start,x.start+3),"impl @name {",{name})&&
      x.row.some((v,i)=>v==="fn"&&x.row[i+1]==="new"));
    const pos=d?.row.indexOf("new")??0,fn=d&&functionHeader(d.row,pos-1);
    ensure(d&&fn&&d.row[pos-2]==="pub"&&fn.result.join("")==="Self"&&args.length===fn.params.length,"invalid constructor");
    for(const [i,p] of fn.params.entries()){
      const param=parameter(p),t=param?.type[0];
      ensure(param&&!param.mutable&&param.type.length===1&&t&&/^u(8|16|32)$/.test(t)&&b.owner.primitive(t)&&
        /^\d+$/.test(args[i])&&Number(args[i])<2**Number(t.slice(1)),"out of range tool argument");
    }
  }
  display(name:string,method:string){
    const b=this.target(name),full=this.ctx.load(b.owner)!;
    ensure(full.includes("    "+method+"(): Display {")&&b.owner.source().implementations.some(x=>
      shape(x.row.slice(x.start,x.start+3),"impl @name {",{name})&&
      x.row.some((v,i)=>v===method&&i>=2&&shape(x.row.slice(i-2,i+8),"pub fn @method(self) -> impl Display {",{method}))),
      "missing Display callback");
  }
  diagnostic(name:string){
    if(this.error){ensure(this.error.b.name===name,"multiple diagnostic types");return this.error.cases;}
    const b=this.owner.find([name]),d=b?.owner.source().items.get(name);
    ensure(b&&d&&b.name===name&&b.owner.local&&this.routes.has(name)&&b.kind==="enum"&&
      ["crate","pub"].includes(d.vis)&&shape(d.row.slice(d.start,d.start+3),"enum @name {",{name})&&
      d.attrs.every(a=>metadataAttribute(a)||!!shape(a,"derive(Diagnostic,Debug)")),"unsupported diagnostic enum");
    const cases=variants(d.row.slice(d.start+3,-1),a=>["diag","note","help"].includes(a[0]));
    const choices:Row=[];
    for(const v of cases.values()){
      ensure(v.fields,"expected named error fields");
      const fields:Row=[];
      for(const f of v.fields.values())fields.push(f.name+": "+this.field(f.type,b.owner));
      choices.push("    | { "+v.name+": { "+fields.join(", ")+" } }");
    }
    const ts="export type "+name+" =\n"+choices.join("\n")+";\n";
    checkSimilarity(b.owner.id+"::"+name,d.row.join(" "),ts);
    this.error={b,cases,ts};
    return cases;
  }
  field(t:Row,scope=this.error!.b.owner){
    const text=t.join("");
    if(text==="String"&&scope.prelude("String")||text==="&'staticstr"&&scope.primitive("str"))return "string";
    if(text==="std::io::Error"&&scope.find(["std","io","Error"])?.external==="core::io::error::Error")return "unknown";
    throw SyntaxError("invalid command error field "+text);
  }
  lookup(name:string,calledFromTest:boolean){
    const scope=calledFromTest?this.ctx.scope:this.owner;
    const b=scope.find([name]),d=b?.owner.source().items.get(name);
    ensure(b&&b.owner===this.owner&&b.name===name&&b.kind==="fn"&&d&&d.attrs.every(a=>metadataAttribute(a)),"missing tool function "+name);
    if(calledFromTest)this.imports.add(name);
    let op=this.functions.get(name);
    if(op)return op;
    const {row,start}=d,h=functionHeader(row,start);
    ensure(h&&!h.generics.length&&!h.predicates.length&&row[h.body]==="{"&&groupEnd(row,h.body)===row.length,
      "invalid process helper "+name);
    const params=h.params.map(p=>{
      const value=parameter(p);
      ensure(value,"expected named process argument");
      const type=value.type.join("");
      if(type==="Vec<u8>"&&value.mutable&&this.owner.primitive("u8")&&this.owner.prelude("Vec"))
        return {id:binding(value.name),t:"Uint8Array"};
      ensure(!value.mutable,"unsupported mutable input");
      if(["&str","&'staticstr"].includes(type)&&this.owner.primitive("str"))return {id:binding(value.name),t:"str"};
      if(type==="bool"&&this.owner.primitive(type))return {id:binding(value.name),t:type};
      ensure(value.type.length===1,"expected direct record type");
      this.target(type);
      return {id:binding(value.name),t:type};
    });
    const result=h.result.join(""),pair=shape(h.result,"Result<(PathBuf,String),@error>");
    if(pair)this.diagnostic(pair.error);
    else ensure(["PathBuf","String","Option<PathBuf>"].includes(result),"unexpected command return type");
    op={name:binding(name),params,result,body:row.slice(h.body+1,-1),source:row};
    this.functions.set(name,op);
    return op;
  }
  finish(){
    const {ctx,version,error,owner}=this;
    ensure(version&&error&&this.functions.size,"incomplete command projection");
    for(const id of ["Some","None","Option","String","Result","Ok","Err"])
      ensure(owner.prelude(id),"shadowed process type or constructor "+id);
    for(const id of [...std.keys(),"Itertools","debug"])this.verify(id);
    const versionPath=this.routes.get(version.name)!.join("/");
    const toError=relative(dirname(ctx.relative(owner,"command")),ctx.relative(error.b.owner,"command"));
    const errorPath=toError.startsWith(".")?toError:"./"+toError;
    const code=[...owner.source().items.keys()].flatMap(k=>this.functions.get(k)??[]);
    const routes=new Set([...std.keys(),"Itertools","debug",version.name,error.b.name]);
    const imports:Row=[];
    for(const row of owner.source().uses){
      const d:Directives={uses:[],modules:[]};
      readDirective(row,0,d);
      const used=d.uses.filter(item=>routes.has(item.local));
      if(used.length===d.uses.length&&used.length)imports.push(row.join(" "));
      else for(const u of used)imports.push("use "+u.path.join("::")+";");
    }
    const ts=['import { BytePath as PathBuf, Command, String, Result, Ok, Err, str, bool, assert, assert_eq, debug, split, lines } from "@rc2ts/host";',
      'import { '+version.name+' } from "'+versionPath+'";',
      'import { '+error.b.name+' } from "'+errorPath+'";','export { '+version.name+' };',"",
      code.map(fn=>fn.ts).join("\n\n"),""].join("\n");
    const source=imports.concat(code.map(fn=>fn.source.join(" "))).join("\n");
    checkSimilarity(owner.id+"::command",source,ts);
    ctx.link(version.owner,versionPath);
    ctx.provide(error.b.owner,"command",error.ts);
    ctx.provide(owner,"command",ts);
    return ctx.relative(owner,"command");
  }
}
