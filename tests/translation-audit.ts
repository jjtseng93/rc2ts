// Run the normal tree translator in isolation. The compiler can have stale
// generated modules in output/, so probe only this run's files and paths.
import {existsSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,sep} from "node:path";
import {translateTree,type TranslationResult} from "../src/main";
import {InactiveCfgError} from "../src/items";
import {SimilarityError} from "../src/similarity";
import {reviewReport,type Review} from "../src/similarity-review";
import {isSourceOption,sourceOptions} from "../src/source-options";
import {auditProbe} from "./native-audit";

type Row = {file:string;score?:number;rawScore?:number;review?:Review;causes?:number;detail?:string;
  status:"unsupported"|"inactive"|"similarity"|"build"|"causes"|"passed"};

export async function auditTree(root:string,arch:string,args:string[]=[]){
  const source=resolve(root);
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-audit-"));
  const out=join(cwd,"output");
  try{
    if(out.startsWith(source+sep))throw Error("暫存目錄必須在來源樹之外");
    const results:TranslationResult[]=[];
    await translateTree(source,out,arch,sourceOptions(args),entry=>results.push(entry));
    const config=join(out,"tsconfig.json"),paths=existsSync(config)?config:null;
    const counts={unsupported:0,inactive:0,similarity:0,build:0,causes:0,passed:0};
    const reasons=new Map<string,number>();
    function check(result:TranslationResult):Row {
      const {file}=result;
      if("error" in result){
        const {error}=result;
        if(error instanceof InactiveCfgError)
          return {file,status:"inactive",score:error.score,detail:error.message};
        if(error instanceof SimilarityError)
          return {file,status:"similarity",score:error.score,...error.grade,detail:error.message};
        const key=error.message.replace(/^第 \d+ 行：/,"");
        reasons.set(key,(reasons.get(key)??0)+1);
        return {file,status:"unsupported",detail:error.message};
      }
      const {target,score,rawScore,review}=result;
      try{
        const {causes,log}=auditProbe(cwd,target,paths);
        return causes ? {file,status:"causes",score,rawScore,review,causes,detail:log}
                      : {file,status:"passed",score,rawScore,review,causes};
      }catch(error){
        return {file,status:"build",score,rawScore,review,detail:String(error)};
      }
    }
    const files=results.map(check).sort((a,b)=>a.file.localeCompare(b.file));
    for(const {status} of files)counts[status]++;
    const groups=[...reasons].sort(([a,x],[b,y])=>y-x || a.localeCompare(b));
    const reviewed=files.filter(row=>row.status==="passed"&&row.review?.approved).length;
    return {arch,reviewed,host:process.platform+"/"+process.arch,bun:Bun.version,total:files.length,counts,groups,files};
  } finally {
    rmSync(cwd,{recursive:true,force:true});
  }
}

if(import.meta.main){
  const args=process.argv.slice(2);
  const roots=args.filter(a=>!a.startsWith("--"));
  const arches=args.filter(a=>a.startsWith("--arch="));
  if(roots.length>1 || arches.length>1 || args.some(a=>a.startsWith("--") && a!=="--json" &&
      !a.startsWith("--arch=") && !isSourceOption(a)))
    throw Error("用法：bun tests/translation-audit.ts [來源目錄] [--arch=arm64|x64] [--json] [來源選項]");
  const report=await auditTree(roots[0]??"compiler",arches[0]?.slice(7)??process.arch,args);
  if(args.includes("--json"))console.log(JSON.stringify(report));
  else{
    console.log("Rust",report.arch,"AOT",report.host,"Bun",report.bun);
    console.log(report.total,"files",report.counts);
    for(const [reason,count] of report.groups.slice(0,15))console.log(count,reason);
    for(const row of report.files)if(row.status!=="unsupported")
      console.log(row.file,row.score===undefined?"-":(row.score*100).toFixed(2)+"%",row.status,row.review?reviewReport({score:row.score!,rawScore:row.rawScore!,review:row.review}):"",row.detail??"");
  }
  if(!report.total || report.counts.passed!==report.total)process.exitCode=1;
}
