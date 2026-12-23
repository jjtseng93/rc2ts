// Diagnostic only. A smaller item may hide a shadowing import, fail on a
// missing sibling, or use a different translation path from the whole module.
// Never publish a fragment from this pass or count it as a translated file.
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,sep} from "node:path";
import {decodeSource,translateTree,translationIndex,type TranslationResult} from "../src/main";
import {InactiveCfgError,translateItems} from "../src/items";
import {configuredItems,groupEnd,hostCfg,identifierName,itemEnd,rustTokens} from "../src/rust";
import {attributes,declaration,type Declaration} from "../src/record-index";
import {members} from "../src/receiver-types";
import {readDirective,visibility,type Directives,type ResolveUse} from "../src/use";
import {SimilarityError} from "../src/similarity";
import {isSourceOption,sourceOptions} from "../src/source-options";

type Probe={kind:string;name:string;tokens:number;error?:string;focused?:{error?:string};members?:Probe[];memberError?:string};
type File={file:string;error:string;items:Probe[];scanError?:string};
const message=(e:unknown)=>{
  if(e instanceof SimilarityError)return "similarity < 60% · "+e.unit;
  if(!(e instanceof SyntaxError))throw e;
  return e.message.replace(/^第 \d+ 行：/,"");
};

function header({row,start}:Declaration){
  let i=start;
  while(["unsafe","async","default"].includes(row[i])||row[i]==="const"&&row[i+1]==="fn")i++;
  const kind=row[i],open=row.indexOf("{",i);
  if(kind==="impl"){
    const head=row.slice(i+1,open);
    return {kind:head.includes("for")?"impl Trait":"impl",name:head.join(" ")};
  }
  if(row[i+1]==="!")return {kind:"macro",name:kind+"!"};
  return {kind,name:row[i+1]??""};
}

type Imports={row:string[];bindings:Directives["uses"]};

// A grouped use may mention names needed only in other declarations.
// Compare both contexts, without changing the original translation or
// reinterpreting public exports, raw identifiers or self imports.
function focus(u:Imports,used:Set<string>){
  if(u.bindings.some(b=>b.vis||b.extern||b.selfImport)||u.row.some(t=>t.startsWith("r#")))return u.row;
  const wanted=u.bindings.filter(b=>b.glob||b.local==="_"||used.has(b.local));
  if(wanted.length===u.bindings.length)return u.row;
  return wanted.flatMap(b=>{
    const path=b.path.flatMap((name,i)=>i?["::",name]:name?[name]:[]);
    if(b.glob)path.push("::","*");
    else if(b.local!==b.path.at(-1))path.push("as",b.local);
    return ["use",...path,";"];
  });
}

function inspect(source:string,resolver:ResolveUse,cfg:Set<string>){
  const enabled=configuredItems(rustTokens(source),resolver.cfg??cfg).tokens;
  const tokens=(resolver.include?.(enabled)??enabled).filter(t=>!t.startsWith("//"));
  const items:Declaration[]=[],types=new Map<string,Declaration>();
  const uses:Imports[]=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i]==="#"&&tokens[i+1]==="!"){i=groupEnd(tokens,i+2);continue;}
    if(tokens[i]===";"){i++;continue;}
    const start=visibility(tokens,attributes(tokens,i).end).end;
    const end=itemEnd(tokens,start);
    if(end<=start)throw SyntaxError("invalid item boundary");
    const row=tokens.slice(i,end);
    i=end;
    if(tokens[start]==="use"){
      const imports:Directives={uses:[],modules:[]};
      if(readDirective(row,0,imports)!==row.length)throw SyntaxError("invalid import");
      uses.push({row,bindings:imports.uses});
      continue;
    }
    const item=declaration(row),{kind,name}=header(item);
    items.push(item);
    if(["struct","enum","trait","type","union"].includes(kind))types.set(name,item);
  }

  function probe(d:Declaration,body=d.row):Probe{
    const {kind,name}=header(d);
    const used=new Set(body),context=new Set<Declaration>();
    // Include local type declarations used in signatures, keeping source
    // order and the entire original use group for each requested binding.
    if(kind==="fn"||kind==="impl"||kind==="impl Trait"){
      const head=new Set(body.slice(0,body.indexOf("{")<0?body.length:body.indexOf("{")));
      for(const key of head){
        const dep=types.get(key);
        if(!dep||dep===d||context.has(dep))continue;
        context.add(dep);
        for(const word of dep.row){head.add(word);used.add(word);}
      }
    }
    for(const word of used)if(word.startsWith("r#"))used.add(identifierName(word));
    const selected=uses.filter(u=>u.bindings.some(b=>b.glob||b.local==="_"||used.has(b.local)));
    const rows=items.filter(item=>context.has(item)).flatMap(item=>item.row).concat(body);
    function trial(groups:string[][]){
      const input=groups.flat().concat(rows);
      try{
        const ts=translateItems(input.join(" "),"@rc2ts/compat",resolver,input);
        if(!ts.trim())return "empty output";
      }catch(e){return message(e);}
    }
    const result:Probe={kind,name,tokens:d.row.length,error:trial(selected.map(u=>u.row))};
    const focused=selected.map(u=>focus(u,used));
    if(focused.some((row,i)=>row!==selected[i].row))result.focused={error:trial(focused)};
    return result;
  }
  return items.map(item=>{
    const p=probe(item);
    if(["impl","impl Trait","trait"].includes(p.kind)){
      const open=item.row.indexOf("{",item.start);
      try{
        p.members=Array.from(members(item.row,open),m=>{
          const body=item.row.slice(0,open+1).concat(m.row,"}");
          const part=body.length===item.row.length?p:probe(item,body);
          return {...header(m),tokens:m.row.length,error:part.error,focused:part.focused};
        });
      }catch(e){p.memberError=message(e);}
    }
    return p;
  });
}

function reason(p:Probe){
  const error=p.error!;
  const kind=error.startsWith("預期 ")?error.split("，讀到")[0]:
    error.replace(/^(無法解析型別|找不到區域變數或參數|未支援的泛型函式運算式|需要同模組已宣告的 struct|依賴未翻譯|尚未支援跨模組固有實作) .+$/,"$1");
  return p.kind+" · "+kind;
}
function summarize(files:File[],methods:boolean){
  const groups=new Map<string,{files:number;only:number;probes:number}>();
  let total=0,blocked=0,multiple=0;
  const imports={compared:0,unblocked:0,regressed:0};
  for(const file of files){
    const selected=methods?file.items.flatMap(p=>p.members??[]):file.items;
    const failed=selected.filter(p=>p.error);
    for(const probe of selected)if(probe.focused){
      imports.compared++;
      if(probe.error&&!probe.focused.error)imports.unblocked++;
      if(!probe.error&&probe.focused.error)imports.regressed++;
    }
    total+=selected.length;
    blocked+=failed.length;
    const keys=new Set(failed.map(reason));
    if(keys.size>1)multiple++;
    for(const key of keys){
      const group=groups.get(key)??{files:0,only:0,probes:0};
      group.files++;
      group.only+=Number(keys.size===1);
      groups.set(key,group);
    }
    for(const p of failed)groups.get(reason(p))!.probes++;
  }
  const ranked=Array.from(groups,([error,counts])=>({error,...counts}))
    .sort((a,b)=>b.files-a.files||b.probes-a.probes||a.error.localeCompare(b.error));
  return {total,blocked,multiple,imports,ranked};
}
export async function translationGaps(root:string,arch:string,args:string[]=[]){
  const source=resolve(root),tmp=mkdtempSync(join(tmpdir(),"rc2ts-gaps-"));
  const dest=join(tmp,"output");
  try{
    if(dest.startsWith(source+sep))throw Error("暫存目錄必須在來源樹之外");
    const options=sourceOptions(args),cfg=hostCfg(arch,options.targets.targetOS);
    const results:TranslationResult[]=[],files:File[]=[];
    await translateTree(source,dest,arch,options,r=>results.push(r));
    const modules=translationIndex(source,dest,cfg,options);
    const emitted=new Map<string,string>();
    let inactive=0,similarity=0;
    for(const r of results){
      if(!("error" in r)){
        emitted.set(resolve(source,r.file),readFileSync(r.target,"utf8").replace(/^\/\/ Generated by rc2ts\.\n/,""));
      }else if(r.error instanceof InactiveCfgError)inactive++;
      else if(r.error instanceof SimilarityError)similarity++;
      else files.push({file:r.file,error:message(r.error),items:[]});
    }
    files.sort((a,b)=>a.file.localeCompare(b.file));
    for(const row of files){
      const file=resolve(source,row.file);
      try{
        const resolver=modules.resolver(file,modules.target(file),dep=>emitted.get(dep),true);
        row.items=inspect(decodeSource(readFileSync(file)),resolver,cfg);
      }catch(e){row.scanError=message(e);}
    }
    const counts={total:results.length,emitted:emitted.size,inactive,similarity,unsupported:files.length,
      scanErrors:files.filter(f=>f.scanError).length};
    return {arch,counts,items:summarize(files,false),members:summarize(files,true),files};
  }finally{rmSync(tmp,{recursive:true,force:true});}
}

if(import.meta.main){
  const args=Bun.argv.slice(2),roots=args.filter(a=>!a.startsWith("--")),arches=args.filter(a=>a.startsWith("--arch="));
  if(roots.length>1||arches.length>1||args.some(a=>a.startsWith("--")&&a!=="--json"&&
      !a.startsWith("--arch=")&&!isSourceOption(a)))throw Error("bun tests/translation-gaps.ts [compiler] [--arch=arm64|x64] [--json] [來源選項]");
  const report=await translationGaps(roots[0]??"compiler",arches[0]?.slice(7)??process.arch,args);
  if(args.includes("--json"))console.log(JSON.stringify(report));
  else{
    console.log(report.arch,"diagnostic only, AOT not checked",report.counts);
    for(const key of ["items","members"] as const){
      const {total,blocked,multiple,imports,ranked}=report[key];
      console.log(key,{total,blocked,multiple,imports});
      console.table(ranked.slice(0,20));
    }
  }
}
