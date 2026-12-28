// Path input modules borrow UTF-8 paths and build owned OsString vectors.
// Validate the actual private provider using its own resolver, including
// the Result fallback. A same-named function with another body is not it.
import {ensure} from "./body-inputs";
import {functionHeader,parameter,type Row} from "./item-syntax";
import {recordFields,typeName} from "./record-fields";
import {recordDeclarations,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {readDirective,type Directives} from "./use";

export const vec="Vec<OsString>",slice="readonly OsString[]",paths="readonly Path[]",maybe="Option<PathBuf>";
const builtin=new Map([["Path","std::path::Path"],["PathBuf","std::path::PathBuf"],["OsString","std::ffi::os_str::OsString"]]);
const reserved=new Set([...builtin.keys(),"Vec","Option","String","Promise","FxHashSet","bool","debug","parent","quoted","panic",
  "undefined","Bun","assert","assert_eq","diff_paths","arguments","eval","io","AsRef","absolute","fs"]);
export function pathName(s:string){
  ensure(typeName(s)===s&&!reserved.has(s),"invalid path binding "+s);
  return s;
}
export function verifyInputs(s:RecordScope,id:string){
  const d=s.source().items.get(id);
  ensure(d&&d.vis==="pub"&&d.attrs.every(a=>a.join("")==="inline")&&s.prelude("AsRef"),"unverified path helper");
  const n=shape(d.row.slice(d.start),
    "fn @id<@P:AsRef<Path>>(@p:@P)->io::Result<PathBuf>{fs::canonicalize(&@p).or_else(|_|absolute(&@p))}",{id});
  ensure(n&&n.id!==n.p&&n.id!==n.P&&n.p!==n.P,"unknown canonicalization body");
  pathName(n.P);pathName(n.p);
  const expected=new Map([["Path","std::path::Path"],["PathBuf","std::path::PathBuf"],["absolute","std::path::absolute"],
    ["fs","std::fs"],["io","std::io"]]);
  const uses:Row=[];
  for(const row of s.source().uses){
    const a:Directives={uses:[],modules:[]};
    ensure(readDirective(row,0,a)===row.length,"invalid canonicalization use");
    if(!a.uses.some(u=>expected.has(u.local)))continue;
    for(const u of a.uses){
      ensure(!u.glob&&expected.has(u.local)&&s.find([u.local])?.external===expected.get(u.local),"ambiguous path import");
      expected.delete(u.local);
    }
    uses.push(...row);
  }
  ensure(!expected.size&&s.find(["fs","canonicalize"])?.external==="std::fs::canonicalize"&&
    s.find(["io","Result"])?.external==="core::io::error::Result","missing filesystem dependency");
  const ts=['import { Path, PathBuf, absolute, fs, io, AsRef } from "@rc2ts/host";',"",
    "export function "+id+"<"+n.P+" extends AsRef<Path>>("+n.p+": "+n.P+"): io.Result<PathBuf> {",
    "    return fs.canonicalize("+n.p+").or_else(_ => absolute("+n.p+"));","}",""].join("\n");
  checkSimilarity(s.id+"::"+id,[...uses,...d.row].join(" "),ts);
  return {scope:s,id,ts};
}

export type Signature={id:string;args:Map<string,string>;result:string;body:Row;async:boolean;offset:number};
export type Input=ReturnType<typeof pathInputs>;
export function pathInputs(tokens:Row,scope:RecordScope){
  const src=recordDeclarations(tokens);
  ensure([...src.uses,...Array.from(src.items.values(),c=>c.row)].flat().length===tokens.length,"unhandled path item");
  const used=new Set<string>(),functions=new Map<string,Signature>();
  let helper:ReturnType<typeof verifyInputs>|undefined;
  for(const row of src.uses){
    const d:Directives={uses:[],modules:[]};
    ensure(readDirective(row,0,d)===row.length,"unknown path import");
    for(const u of d.uses){
      const name=u.local,b=scope.find([name]);
      ensure(!u.glob&&!u.vis&&b&&name===b.name&&!used.has(name),"unverified path import "+name);
      used.add(name);
      if(builtin.has(name))ensure(b.external===builtin.get(name),"invalid standard path");
      else if(name==="diff_paths"){
        const pkg=b.owner.packageTokens?.(),decl=pkg&&recordDeclarations(pkg).items.get(name);
        ensure(b.kind==="fn"&&b.owner.id==="pathdiff"&&b.owner.registry==="pathdiff-0.2.3"&&decl&&
          shape(decl.row.slice(decl.start,decl.row.indexOf("{",decl.start)),
            "fn diff_paths<@P,@B>(@a:@P,@b:@B)->Option<PathBuf>where @P:AsRef<Path>,@B:AsRef<Path>,"),
          "invalid pathdiff crate");
      }
      else if(name==="FxHashSet"){
        const pkg=b.owner.packageTokens?.(),decl=pkg&&recordDeclarations(pkg).items.get(name);
        ensure(b.kind==="type"&&b.owner.id==="rustc_hash"&&b.owner.registry==="rustc-hash-2.1.4"&&decl&&
          shape(decl.row.slice(decl.start),"type FxHashSet<@V> = HashSet<@V,FxBuildHasher>;"),"invalid hash set");
      }
      else if(name==="debug"){
        const m=scope.macro([name]);
        ensure(m?.name===name&&m.owner.id==="tracing::macros"&&m.owner.registry==="tracing-0.1.44","unsupported path trace");
      }else{
        ensure(!helper&&b.kind==="fn"&&b.owner.local&&b.owner!==scope,"missing path dependency");
        helper=verifyInputs(b.owner,pathName(name));
      }
    }
  }
  ensure(helper&&["Path","PathBuf","OsString","diff_paths"].every(k=>used.has(k))&&
    scope.primitive("bool")&&["Vec","Option","panic","Clone","Into","Default","From"].every(k=>scope.prelude(k)),"unexpected path prelude");
  const fields=new Map<string,string>();
  let record="";
  for(const [id,{row,start,attrs}] of src.items){
    ensure(!attrs.length&&!used.has(pathName(id))&&scope.find([id])?.owner===scope,"invalid path item "+id);
    if(row[start]!=="struct")continue;
    const body=row.indexOf("{",start),life=row[start+4];
    ensure(!record&&body===start+6&&row[start+2]==="<"&&row[start+3]==="'"&&row[start+5]===">"&&row.at(-1)==="}","unsupported path record");
    record=id;
    for(const [name,f] of recordFields(row.slice(body+1,-1))){
      const key=f.type.join(" ");
      const kind=key==="& ' "+life+" [ & ' "+life+" Path ]"?paths:key;
      ensure(f.vis==="pub"&&!f.initial&&[paths,"PathBuf","bool"].includes(kind),"invalid path field");
      fields.set(name,kind);
    }
  }
  ensure(record,"missing path record");
  for(const [id,{row,start}] of src.items){
    if(id===record)continue;
    const h=functionHeader(row,start);
    ensure(h&&!h.generics.length&&!h.predicates.length&&row[h.body]==="{"&&row.at(-1)==="}","unexpected path signature");
    const args=new Map<string,string>();
    for(const arg of h.params){
      const p=parameter(arg);
      ensure(p&&!p.mutable&&!args.has(pathName(p.name))&&!src.items.has(p.name)&&!used.has(p.name),"unsupported path parameter");
      const key=p.type.join(""),kind=key==="&"+record+"<'_>"?record:key==="&Path"?"Path":key==="&[OsString]"?slice:"";
      ensure(kind,"invalid path parameter");args.set(p.name,kind);
    }
    const result=h.result.join(""),body=row.slice(h.body+1,-1);
    ensure([vec,maybe,"OsString"].includes(result),"invalid path result");
    const offset=tokens.findIndex((t,i)=>t==="fn"&&tokens[i+1]===id)-start+h.body+1;
    functions.set(id,{id,args,result,body,async:body.includes(helper.id),offset});
  }
  // Await only transitively async calls. Recursion has no implicit
  // concurrency, and iter.map(...).collect() runs in source order.
  for(let changed=true;changed;){
    changed=false;
    for(const f of functions.values())if(!f.async&&f.body.some(t=>functions.get(t)?.async)){
      f.async=true;changed=true;
    }
  }
  return {scope,record,fields,functions,helper,used,tokens};
}
export function pathSpec(ctx:RecordIndex,p:Input){
  const {id,scope,ts}=p.helper;
  return ctx.provide(scope,id,ts);
}
