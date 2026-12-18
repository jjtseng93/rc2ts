// Read-only samples of callbacks or paths with explicit receiver arguments.
// Count occurrences, including inactive source, so changes remain visible.
import {relative,resolve} from "node:path";
import {turbofish as explicitArgs,genericParameterNames} from "../src/associated-functions";
import {associatedBinding,importKeyword,leadingSeparator,qualifiedMember} from "../src/path-context";
import {moduleIndex} from "../src/modules";
import {hostCfg,identifierName,identifierToken,rustTokens} from "../src/rust";
import {isSourceOption,lockedDependencies,sourceOptions} from "../src/source-options";

const methods=new Set(["map","filter","and_then","reduce","is_some_and","flat_map","filter_map","any","all"]);
const args=Bun.argv.slice(2);
const turbofish=args.includes("--turbofish");
const projections=args.includes("--projections");
const qualified=args.includes("--qualified");
const bindings=args.includes("--bindings");
const anonymous=args.includes("--anonymous");
const absolute=args.includes("--absolute");
const generic=args.includes("--generic-members");
const modes=["--absolute","--anonymous","--bindings","--qualified","--projections","--turbofish","--generic-members"];
if (modes.filter(mode=>args.includes(mode)).length>1) throw new Error(modes.join("、")+" 需分開執行");
const expansions=args.includes("--expansions");
const published=args.filter(arg=>arg.startsWith("--published=")).map(arg=>arg.slice("--published=".length));
const sharedOutputs=args.filter(arg=>arg.startsWith("--shared-output=")).map(arg=>arg.slice("--shared-output=".length));
for (const arg of args)
  if (!arg.startsWith("--published=") && !arg.startsWith("--shared-output=") && !isSourceOption(arg) && !arg.startsWith("--arch=") && arg!=="--json" && !modes.includes(arg) && arg!=="--expansions")
    throw new Error("未知選項 "+arg);
const arch=args.find(arg=>arg.startsWith("--arch="))?.slice(7) ?? process.arch;
const sources=sourceOptions(args);
const index=moduleIndex("compiler","output",hostCfg(arch,sources.targets.targetOS),sources.macroFiles,sources.library,
  sources.crateSources,lockedDependencies(sources.locks),sources.outDirs,sources.macroEnv,{...sources.targets,published,sharedOutputs});
type Site={file:string;line:number;offset:number;path:string;provider?:string;generatedSource?:NonNullable<ReturnType<typeof index.resolvePath>>["generatedSource"];traitDeclaration?:string;error?:string};
const records:Site[]=[];
type AttributeInput=NonNullable<ReturnType<typeof index.resolveAttributeInputAt>>;
const inputs:(Site & {attribute:string;macroFile?:string;fn:string;candidate:string;forwarding?:AttributeInput["forwarding"]})[]=[];
const expanded:(Site & {macro:string;bindingName?:string;producer?:string;callOffset?:number;occurrence:number;caller?:string;receiver?:string;parameter?:string;target?:string;targetKind?:string;inline?:string[];invocation?:number})[]=[];

for (const file of [...new Bun.Glob("**/*.rs").scanSync("compiler")].sort()) {
  const src=resolve("compiler",file),body=await Bun.file(src).text();
  if (!anonymous && !bindings && !body.includes("::")) continue;
  const offsets:number[]=[],t=rustTokens(body,false,offsets);
  const parameters=generic ? genericParameterNames(t) : undefined;
  for (let i=0;i+(anonymous ? 1 : 2)<t.length;i++) {
    if (!generic && !absolute && !anonymous && !bindings && !qualified && (t[i+1]!=="::" || !/^[A-Z]\w*$/.test(t[i]))) continue;
    let start=i,end=i+2;
    let binding;
    if (parameters) {
      if (t[i+1]!=="::" || t[i-1]==="::" || !parameters.has(identifierName(t[i]))) continue;
      if (t[end+1]==="::" && identifierToken(t[end]) && identifierToken(t[end+2])) end+=2;
      if (!identifierToken(t[end])) continue;
    } else if (absolute) {
      if (t[i]!=="::" || !leadingSeparator(t,i) || !/^\p{ID_Start}\p{ID_Continue}*$/u.test(t[i+1]) ||
          importKeyword(t,i+1)!==undefined) continue;
      end=i+1;
      while (t[end+1]==="::" && /^\p{ID_Start}\p{ID_Continue}*$/u.test(t[end+2] ?? "")) end+=2;
    } else if (anonymous) {
      if (t[i]!=="_" || t[i-1]!=="as" || importKeyword(t,i)===undefined) continue;
    } else if (bindings) {
      binding=associatedBinding(t,i);
      if (!binding) continue;
    } else if (qualified) {
      const member=qualifiedMember(t,i);
      if (!member) continue;
      end=member.end;
    } else if (projections) {
      if (t[i]!=="Self" || !/^\w+$/.test(t[i+2]) || t[i+3]!=="::" || !/^\w+$/.test(t[i+4] ?? "")) continue;
      end=i+4;
    } else if (turbofish) {
      while (t[start-1]==="::" && /^\w+$/.test(t[start-2] ?? "")) start-=2;
      const next=explicitArgs(t,i+2)?.next;
      if (!next || t[next]!=="::" || !/^\w+$/.test(t[next+1])) continue;
      end=next+1;
    } else if (t[i-3]!=="." || !methods.has(t[i-2]) || t[i-1]!=="(" ||
               !/^\w+$/.test(t[i+2]) || t[i+3]!==")") continue;
    const offset=offsets[start],line=body.slice(0,offset).split("\n").length;
    const site={file,line,offset,path:anonymous ? t.slice(i-2,i+1).join(" ") : binding ? binding.trait.join("::")+"<"+binding.name+(binding.operator===":" ? ": …>" : " = …>") : qualified || turbofish ? body.slice(offset,offsets[end]+t[end].length) : t.slice(i,end+1).join("")};
    try {
      const directive=anonymous ? index.resolveImportAt(src,offset) : undefined;
      if (directive) site.path=directive.path.join("::")+" as _";
      const item=anonymous ? directive : index.resolvePathAt(src,offset);
      if (!item?.file) {
        const input=generic && index.resolveAttributeInputAt(src,offset);
        if (input && input.candidate.file) {
          const route=input.forwarding;
          inputs.push({...site,fn:input.fn,attribute:input.attribute.name,
            macroFile:input.attribute.file && relative(process.cwd(),input.attribute.file),
            candidate:relative(process.cwd(),input.candidate.file),traitDeclaration:input.candidate.traitDeclaration,
            forwarding:route && {...route,parser:relative(process.cwd(),route.parser),emitter:relative(process.cwd(),route.emitter),
              replay:route.replay && {...route.replay,
                emitted:route.replay.emitted?.map(row=>({...row,positions:row.positions.map(p=>({...p,
                  provider:p.provider && relative(process.cwd(),p.provider)}))})),
                imports:route.replay.imports.map(row=>({...row,provider:row.provider && relative(process.cwd(),row.provider)})),
                patterns:route.replay.patterns.map(row=>({...row,provider:row.provider && relative(process.cwd(),row.provider)}))},
              ruleImports:route.ruleImports.map(row=>({...row,provider:row.provider && relative(process.cwd(),row.provider)})),
              consumer:{...route.consumer,file:route.consumer.file && relative(process.cwd(),route.consumer.file)}}});
        }
        if (expansions) for (const {macro,callOffset,occurrence,item:result,error,caller,producer,invocation,receiver} of index.resolveMacroPathsAt(src,offset))
          expanded.push({...site,macro,bindingName:anonymous || binding?.name.startsWith("$") ? result?.name : undefined,callOffset,occurrence,error,producer,invocation,receiver,caller:caller && relative(process.cwd(),caller),provider:result?.file && relative(process.cwd(),result.file),
            generatedSource:result?.generatedSource,traitDeclaration:result?.traitDeclaration});
        if (expansions && !anonymous) for (const {item:result,caller,target,...details} of index.resolveQuotePathsAt(src,offset))
          expanded.push({...site,...details,caller:relative(process.cwd(),caller),target:relative(process.cwd(),target),
            provider:result?.file && relative(process.cwd(),result.file),generatedSource:result?.generatedSource,traitDeclaration:result?.traitDeclaration});
        records.push(site);
      }
      else records.push({...site,provider:relative(process.cwd(),item.file),generatedSource:item.generatedSource,traitDeclaration:item.traitDeclaration});
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      records.push({...site,error:e.message});
    }
  }
}
const missing=records.filter(r=>!r.provider);
const summary={arch,targetOS:sources.targets.targetOS,total:records.length,located:records.length-missing.length,
  traitDeclarations:records.filter(r=>r.traitDeclaration).length,missing:missing.length};
const siteKey=(r:Site)=>r.file+"@"+r.offset;
const templates=new Set(expanded.map(siteKey));
const expansionSummary=expansions ? {templates:templates.size,total:expanded.length,located:expanded.filter(r=>r.provider).length} : undefined;
// One template can expand in several crates. Require every occurrence to
// have a provider before counting its source position as covered.
const incomplete=new Set(expanded.filter(r=>!r.provider || r.error).map(siteKey));
const candidates=new Set(inputs.map(siteKey));
const complete=(s:Site)=>!s.error && templates.has(siteKey(s)) && !incomplete.has(siteKey(s));
const pending=generic ? missing.filter(s=>!complete(s)) : missing;
const inputOnly=pending.filter(s=>candidates.has(siteKey(s))).length;
// Keep statically replayed attributes separate from actual expansion
// records. A partial match cannot establish the provider of a whole site.
const replayed=new Set(inputs.filter(input=>{
  const replay=input.forwarding?.replay;
  return replay?.emitted?.length && input.traitDeclaration && !replay.unresolved.length &&
    replay.imports.every(row=>row.provider && !row.error) &&
    replay.emitted.every(row=>row.positions.length===row.count && row.positions.every(p=>
      p.provider===input.candidate && p.traitDeclaration===input.traitDeclaration));
}).map(siteKey));
const attributeReplayed=pending.filter(s=>!s.error && replayed.has(siteKey(s))).length;
const genericCoverage=generic ? {direct:summary.located,expanded:missing.length-pending.length,
  attributeReplayed,attributeCandidates:inputOnly-attributeReplayed,unresolved:pending.length-inputOnly} : undefined;
if (args.includes("--json")) console.log(JSON.stringify({...summary,records,
  genericCoverage,
  attributeInputs:generic ? inputs : undefined,
  expansions:expansionSummary && {...expansionSummary,records:expanded}}));
else {
  console.log(summary);
  if (expansionSummary) console.log("巨集展開",expansionSummary);
  if (genericCoverage) console.log("泛型來源位置",genericCoverage);
  for (const site of pending) console.log(site.file+":"+site.line,site.path,
    site.error ?? (replayed.has(siteKey(site)) ? "屬性輸出已重播" : candidates.has(siteKey(site)) ? "屬性輸入候選" : ""));
}
