import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {lineFunction} from "./line-body";
import {name,type LineEnv} from "./line-expr";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import {recordItems} from "./record-functions";
import type {RecordIndex,RecordScope} from "./record-index";
import {ensure} from "./sequence-expr";
import {textSymbol} from "./sequence-functions";
import {checkSimilarity} from "./similarity";
import type {ResolveUse} from "./use";

function variants(env:LineEnv,id:string,row:Row){
  const tags=new Set<string>(),body:Row=[];
  for(const r of parts(row)){
    const tag=r.at(-1);ensure(tag&&!tags.has(tag)&&r.slice(0,-1).every(t=>t.startsWith("//")));
    tags.add(memberName(tag));body.push(...r.slice(0,-1),tag+",");
  }
  ensure(tags.size&&!env.enums.has(id));env.enums.set(id,tags);
  return "export enum "+id+" {\n"+indent(body.join("\n"))+"\n}";
}

export function lineProgram(tokens:Row,ctx:RecordIndex,scope:RecordScope,compat:string){
  const p=recordItems(tokens,true,false,{plainStruct:true});
  ensure(p&&["bool","str","usize","char"].every(id=>scope.primitive(id))&&
    ["Vec","String","Some","None","Option","ToString","Clone","Copy","PartialEq","Debug"].every(id=>scope.prelude(id)));
  const env:LineEnv={imports:new Set(),fn:new Map(),enums:new Map()};
  const declarations=new Map<string,{scope:RecordScope;ts:string;key:string}>(),sources=new Set<string>();
  for(const u of p.uses){
    const b=scope.find([u.local]);
    ensure(b&&b.owner.local&&b.name===u.local&&sameBinding(scope.find(u.path),b)&&!sources.has(b.name));
    sources.add(b.name);
    if(b.name==="Symbol")textSymbol(b);
    else if(b.name==="BytePos"){
      ensure(b.kind==="struct"&&b.owner.source().tokens.join(" ").includes("pub struct BytePos ( pub u32 ) ;"));
    }else{
      const d=b.owner.source().items.get(b.name);
      ensure(b.kind==="enum"&&d&&d.vis==="pub"&&d.row[d.start+2]==="{"&&
        d.attrs.every(a=>a[0]==="derive")&&d.attrs.some(a=>a.includes("PartialEq")&&a.includes("Copy")));
      const ts=variants(env,name(b.name),d.row.slice(d.start+3,-1))+"\n";
      checkSimilarity(b.owner.id+"::"+b.name,d.row.join(" "),ts);
      declarations.set(b.name,{scope:b.owner,ts,key:"units-"+b.name});
    }
  }
  const body:Row=[];
  for(const {row,start,vis,comments} of p.items){
    const r=row.slice(start),id=name(r[1]);ensure(vis==="pub"||!vis);
    body.push(...comments);
    if(r[0]==="fn")body.push(lineFunction(r,env,!!vis),"");
    else if(r[0]==="enum"&&vis)body.push(variants(env,id,r.slice(3,-1)),"");
    else if(r[0]==="struct"&&vis){
      const fields:Row=[];
      for(const f of parts(r.slice(3,-1))){
        ensure(f[0]==="pub"&&f[2]===":");
        const kind=f.slice(3).join("");
        if(kind==="BytePos")env.imports.add(kind);
        else if(kind==="Vec<String>")env.imports.add("Vec");
        else ensure(env.enums.has(kind));
        fields.push(memberName(f[1])+": "+kind.replace("String","string")+",");
      }
      body.push("export type "+id+" = {\n"+indent(fields.join("\n"))+"\n};","");
    }else throw SyntaxError("unsupported line module item");
  }
  for(const id of ["BytePos","Symbol"])ensure(sources.has(id)===env.imports.has(id));
  const imports=["import { "+[...env.imports].join(", ")+" } from "+JSON.stringify(compat)+";"];
  const specs=new Map<string,string>();
  for(const [id,d] of declarations){
    const spec=ctx.provide(d.scope,d.key,d.ts);
    imports.push("import { "+id+" } from "+JSON.stringify(spec)+";");specs.set(id,spec);
  }
  return {ts:[...p.header,...imports,"",...body,...p.footer].join("\n"),env,specs};
}
export function lineFunctions(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["lines","trim_start","enumerate","strip_prefix"].every(t=>tokens.includes(t)))return;
  const ctx=resolver.recordIndex();
  return lineProgram(tokens,ctx,ctx.scope,resolver.compatPath??"@rc2ts/compat").ts;
}
