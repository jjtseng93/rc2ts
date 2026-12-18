import {groupEnd,rustTokens} from "./rust";

// Select a definition from the local standard library checkout without
// evaluating the surrounding module or changing any of the rule text.
export function macroSource(source:string,name:string) {
  const offsets:number[]=[];
  const t=rustTokens(source,false,offsets);
  let found:string|undefined;
  for(let i=0;i<t.length;i++) {
    if(["(","[","{"].includes(t[i])) {i=groupEnd(t,i)-1;continue;}
    if(t[i]!=="macro_rules" || t[i+1]!=="!" || t[i+2]!==name)continue;
    if(found!==undefined)throw SyntaxError("ambiguous macro "+name);
    const end=groupEnd(t,i+3);
    found=source.slice(offsets[i],offsets[end-1]+1);
    i=end-1;
  }
  if(found===undefined)throw SyntaxError("missing macro "+name);
  return found;
}

if(import.meta.main) {
  const [,,file,name]=process.argv;
  if(!file || !name)throw Error("bun src/macro-source.ts <file.rs> <name>");
  console.log(macroSource(await Bun.file(file).text(),name));
}
