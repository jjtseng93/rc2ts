// Build scripts with environment gates and helpers that produce files.
// Collect the signatures first so only callers of an asynchronous operation
// acquire an await, including through multiple levels of local functions.
import {dirname,relative,resolve,posix} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {BuildBody} from "./build-statements";
import {type Row,parts} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {componentRecord,quotedText,type ComponentRecord} from "./numeric-component";
import {members,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {Use} from "./use";

export type Signature={args:Params;result:string;ts:string;async:boolean;pub:boolean};
type Params={name:string;kind:string;ts:string}[];
type Declarations=NonNullable<ReturnType<typeof implementationItems>>;
function declarations(tokens:Row){
  const plan=implementationItems(tokens,["fn","struct","impl","enum","const"],false);
  ensure(plan,"unsupported build declarations");
  return plan;
}
export function simpleName(id:string){
  ensure(!["undefined","await","yield","let","static","constructor","prototype","__proto__","this","arguments","eval"].includes(id),"reserved build identifier");
  return typeName(id);
}
function asName(name:string,alias:string){return name+(name===alias?"":" as "+alias);}
export class BuildProgram{
  readonly host=new Map<string,string>();
  readonly compat=new Set<string>();
  readonly variants=new Map<string,Set<string>>();
  readonly records=new Map<string,ComponentRecord>();
  readonly methods=new Map<string,Method[]>();
  readonly functions=new Map<string,Signature>();
  readonly globals=new Set<string>();
  private readonly lines:Row=[];
  private readonly defs=new Map<string,Method>();
  private readonly headers=new Map<string,string>();
  private readonly pathNames=new Map<string,string>();
  constructor(readonly ctx:RecordIndex,readonly scope:RecordScope,readonly plan:Declarations,readonly binary:boolean){}
  use(name:string,alias=name){
    ensure(!this.host.has(alias)||this.host.get(alias)===name,"shadowed build import "+alias);
    this.host.set(alias,name);return alias;
  }
  prelude(id:string){
    ensure(this.scope.prelude(id)&&!this.scope.macro([id]),"shadowed prelude "+id);
  }
  std(name:string){return this.pathNames.get(name);}
  path(){
    const path=[...this.pathNames].find(([,v])=>v==="path");ensure(path,"missing path import");return path[0];
  }
  private type(row:Row){
    const s=row.join("");
    if(!s)return {kind:"unit",ts:"void"};
    if(s==="String"||s==="&str"){
      if(s==="&str"){ensure(this.scope.primitive("str"),"shadowed str");this.compat.add("str");}
      else this.prelude("String");
      return {kind:"str",ts:s==="String"?"string":"str"};
    }
    if(this.variants.has(s)||this.records.has(s))return {kind:s,ts:s};
    if(row.length===4&&this.std(row[1])==="path"&&row[0]==="&"&&row[2]==="::"&&row[3]==="Path"&&
       this.scope.find([row[1],row[3]])?.external==="std::path::Path")
      return {kind:"path",ts:row[1]+".Path"};
    if(row.length===3&&this.std(row[0])==="path"&&row[1]==="::"&&row[2]==="PathBuf"&&
       this.scope.find([row[0],row[2]])?.external==="std::path::PathBuf")
      return {kind:"path",ts:row[0]+".PathBuf"};
    const option=shape(row,"Option<@record>");
    ensure(option&&this.records.has(option.record),"unsupported build type "+s);
    for(const id of ["Some","None","Option"]){this.prelude(id);this.compat.add(id);}
    return {kind:"?"+option.record,ts:"Option<"+option.record+">"};
  }
  private signature(m:Method):Signature{
    ensure(m.body&&!m.generics.length&&!m.predicates.length&&m.decl.row[m.decl.start]==="fn","unsupported build signature");
    const args=m.params.map(p=>({name:simpleName(p.name),...this.type(p.type)}));
    const {kind,ts}=this.type(m.result);
    return {args,result:kind,ts,pub:m.decl.vis==="pub",async:m.body.some(t=>["create_dir_all","write","try_exists","find_tool"].includes(t))};
  }
  private imports(group:Use[]){
    const external:Use[]=[];
    for(const u of group){
      const binding=this.scope.find(u.path),local=this.scope.find([u.local]);
      ensure(!u.glob&&local&&binding&&binding.owner===local.owner&&binding.name===local.name,"unresolved build import");
      if(!binding.external){external.push(u);continue;}
      const name=binding.name;
      ensure(["env","path","fs","process"].includes(name)&&binding.external==="std::"+name&&local.external===binding.external,
        "unverified build module");
      const alias=simpleName(u.local);
      this.pathNames.set(alias,name);
      this.use(name==="process"?name:"Build"+name[0].toUpperCase()+name.slice(1),alias);
    }
    if(!external.length)return;
    const owner=this.scope.find(external[0].path)!.owner;
    ensure(this.binary&&owner.local&&owner!==this.scope,"expected a build library");
    const lib=new BuildProgram(this.ctx,owner,declarations(owner.source().tokens),false);
    const text=lib.render(),loaded=this.ctx.load(owner);
    const strip=(s:string)=>s.split("\n").filter(t=>t.trim()&&!t.trimStart().startsWith("//")).join("\n");
    ensure(loaded&&strip(loaded)===strip(text),"untranslated or stale build library "+owner.id);
    const names=external.map(u=>{
      const b=this.scope.find(u.path)!,name=simpleName(u.local);
      ensure(b.owner===owner&&b.name===name,"inconsistent build library import");
      const variants=lib.variants.get(name),fn=lib.functions.get(name);
      if(b.kind==="enum"&&variants)this.variants.set(name,variants);
      else{
        ensure(b.kind==="fn"&&fn?.pub&&fn.args.every(p=>["str","path"].includes(p.kind)||external.some(x=>x.local===p.kind)),
          "missing build signature "+name);
        this.functions.set(name,fn);
      }
      return name;
    });
    this.lines.push("import { "+names.join(", ")+" } from "+JSON.stringify(this.ctx.link(owner))+";");
  }
  private template(row:Row){
    const c=new MethodSyntax(row);c.need("const");const name=simpleName(c.take());
    c.need(":","&","str","=","include_str","!","(");const file=quotedText(c);c.need(")",";");c.done();
    this.prelude("include_str");ensure(this.scope.primitive("str"),"shadowed str");
    const path=this.ctx.includeText(relative(dirname(this.ctx.scope.file),resolve(dirname(this.scope.file),file)));
    const local=this.ctx.scope===this.scope?path:posix.relative(posix.dirname(this.ctx.relative(this.scope)),path);
    this.lines.push("import "+name+" from "+JSON.stringify(local.startsWith(".")?local:"./"+local)+";");
    this.globals.add(name);
  }
  private enumeration(row:Row){
    const c=new MethodSyntax(row);c.need("#","[","derive");
    const ds=parts(c.group("("));
    for(const d of ds)ensure(d.length===1&&["Debug","Clone","Copy"].includes(d[0])&&this.scope.prelude(d[0]),"unsupported enum derive");
    c.need("]","#","[","repr","(","u32",")","]","pub","enum");const name=simpleName(c.take());
    const members=parts(c.group("{"));c.done();
    const values=new Set<number>(),variants=new Set<string>();
    const lines=members.map(r=>{
      const id=simpleName(r[0]),n=Number(r[2]);
      ensure(r.length===3&&r[1]==="="&&Number.isInteger(n)&&n>=0&&n<=0xffffffff&&!values.has(n)&&!variants.has(id),"unsupported enum representation");
      variants.add(id);values.add(n);return "    "+id+" = "+r[2]+",";
    });
    this.variants.set(name,variants);this.headers.set(name,["export enum "+name+" {",...lines,"}"].join("\n"));
  }
  render(){
    const {plan}=this;
    const names=new Set<string>();
    for(const group of plan.groups){
      for(const u of group){ensure(!names.has(u.local),"duplicate build import");names.add(u.local);}
      this.imports(group);
    }
    for(const {kind,d} of plan.items){
      ensure((!d.vis||d.vis==="pub")&&(!d.attrs.length||kind==="enum"),"unsupported build attribute");
      if(kind==="impl")continue;
      const name=simpleName(d.row[d.start+1]);ensure(!names.has(name),"duplicate build name");names.add(name);
      if(kind==="fn")continue;
      if(kind==="const"){ensure(!d.vis,"unsupported public template");this.template(d.row);continue;}
      if(kind==="enum"){this.enumeration(d.row);continue;}
      const c=new MethodSyntax(d.row),r=componentRecord(c,this.scope,!!d.vis);c.done();
      this.records.set(name,r);for(const type of r.types)this.compat.add(type);
    }
    for(const {kind,d} of plan.items){
      if(kind==="fn"){
        const m=method(d);ensure(m&&!m.receiver,"invalid build function");
        this.functions.set(m.name,this.signature(m));this.defs.set(m.name,m);
      }
      if(kind==="impl"){
        const name=d.row[1];ensure(this.records.has(name)&&d.row[2]==="{"&&!this.methods.has(name),"unknown component implementation");
        const methods=[...members(d.row,2)].map(v=>{
          const m=method(v);
          ensure(m&&!v.vis&&!v.attrs.length&&m.receiver==="shared"&&!m.params.length&&this.signature(m).result==="str",
            "unverified component method");
          return m;
        });
        this.methods.set(name,methods);
      }
    }
    for(let changed=true;changed;){
      changed=false;
      for(const [id,m] of this.defs){
        const fn=this.functions.get(id)!;
        if(!fn.async&&m.body!.some((t,i)=>m.body![i+1]==="("&&this.functions.get(t)?.async)){fn.async=true;changed=true;}
      }
    }
    const body:Row=[],header=plan.notes(plan.items[0]?.at??0);
    for(const {kind,d,at} of plan.items){
      body.push(...plan.notes(kind==="fn"?at+1:at+d.row.length));
      const name=d.row[d.start+1];
      if(kind==="enum")body.push(this.headers.get(name)!,"");
      if(kind==="struct"){
        const r=this.records.get(name)!;
        body.push(r.header.slice(r.header.indexOf("\n")+1));
        for(const m of this.methods.get(name)??[])body.push(indent(new BuildBody(this,m,this.signature(m),name).render()));
        body.push("}","");
      }
      if(kind==="fn"){
        const m=this.defs.get(name)!;
        const start=at+d.row.length-m.body!.length-1;
        body.push(new BuildBody(this,m,this.functions.get(name)!,undefined,start).render(),"");
      }
    }
    const main=this.functions.get("main");
    if(this.binary){
      ensure(main&&!main.args.length&&main.result==="unit","invalid build entry");
      body.push("if (import.meta.main) "+(main.async?"await ":"")+"main();","");
    }else ensure(!main,"unexpected entry");
    const imports=[...this.host].map(([alias,id])=>asName(id,alias));
    for(const alias of [...this.host.keys(),...this.compat])ensure(!names.has(alias)||this.pathNames.has(alias),"shadowed host helper "+alias);
    return [...header,'import { '+imports.join(", ")+' } from "@rc2ts/host";',
      ...(this.compat.size?['import { '+[...this.compat].join(", ")+' } from "@rc2ts/compat";']:[]),
      ...this.lines,"",...body,...plan.notes(Infinity)].join("\n");
  }
}
export function buildScript(tokens:Row,ctx:RecordIndex,binary:boolean){
  return new BuildProgram(ctx,ctx.scope,declarations(tokens),binary).render();
}
