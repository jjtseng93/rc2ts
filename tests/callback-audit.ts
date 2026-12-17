// Read-only sample of two-segment function items passed to common methods.
// Count occurrences, including inactive source, so changes remain visible.
import {relative,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {isSourceOption,lockedDependencies,sourceOptions} from "../src/source-options";

const methods=new Set(["map","filter","and_then","reduce","is_some_and","flat_map","filter_map","any","all"]);
const args=Bun.argv.slice(2);
for (const arg of args)
  if (!isSourceOption(arg) && !arg.startsWith("--arch=") && arg!=="--json")
    throw new Error("未知選項 "+arg);
const arch=args.find(arg=>arg.startsWith("--arch="))?.slice(7) ?? process.arch;
const sources=sourceOptions(args);
const index=moduleIndex("compiler","output",hostCfg(arch),sources.macroFiles,sources.library,
  sources.crateSources,lockedDependencies(sources.locks),undefined,undefined,sources.targets);
const records:{file:string;line:number;offset:number;path:string;provider?:string;traitDeclaration?:string;error?:string}[]=[];

for (const file of [...new Bun.Glob("**/*.rs").scanSync("compiler")].sort()) {
  const src=resolve("compiler",file),body=await Bun.file(src).text();
  if (!body.includes("::")) continue;
  const offsets:number[]=[],t=rustTokens(body,false,offsets);
  for (let i=3;i+3<t.length;i++) {
    if (t[i-3]!=="." || !methods.has(t[i-2]) || t[i-1]!=="(" || !/^[A-Z]\w*$/.test(t[i]) ||
        t[i+1]!=="::" || !/^\w+$/.test(t[i+2]) || t[i+3]!==")") continue;
    const offset=offsets[i],line=body.slice(0,offset).split("\n").length;
    const site={file,line,offset,path:t[i]+"::"+t[i+2]};
    try {
      const item=index.resolvePathAt(src,offset);
      if (!item?.file) records.push(site);
      else records.push({...site,provider:relative(process.cwd(),item.file),traitDeclaration:item.traitDeclaration});
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      records.push({...site,error:e.message});
    }
  }
}
const missing=records.filter(r=>!r.provider);
const summary={arch,total:records.length,located:records.length-missing.length,
  traitDeclarations:records.filter(r=>r.traitDeclaration).length,missing:missing.length};
if (args.includes("--json")) console.log(JSON.stringify({...summary,records}));
else {
  console.log(summary);
  for (const site of missing) console.log(site.file+":"+site.line,site.path,site.error ?? "");
}
