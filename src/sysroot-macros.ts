import {resolve} from "node:path";
import {moduleIndex} from "./modules";
import {macroSource} from "./macro-source";
import {identifierName,identifierToken,rustTokens} from "./rust";

// Keep Rust macro definitions verbatim. Resolve literal $crate paths before
// bundling so the native front end needs no filesystem checkout of std.
export async function sysrootMacros(library=resolve(import.meta.dir,"../../rust/library"),
  names=["print","println","eprint","eprintln"]){
  const root=resolve(import.meta.dir,".."),out=resolve(root,"output");
  const index=moduleIndex(resolve(root,"compiler"),out,undefined,undefined,library);
  const macros:{name:string,source:string}[]=[];
  const paths=new Map<string,{path:string,kind:string,id:string}>();
  const kinds=new Map([["mod","Mod"],["fn","Fn"],["macro","Macro"]]);
  for(const name of names){
    const def=index.resolveSysrootPath("std",[name],"macro");
    if(!def?.file || def.kind!=="macro")throw SyntaxError("missing macro "+name);
    const source=macroSource(await Bun.file(def.file).text(),def.name);
    macros.push({name,source});
    const tokens=rustTokens(source);
    for(let i=0;i<tokens.length;i++){
      if(tokens[i]!=="$" || tokens[i+1]!=="crate")continue;
      const parts:string[]=[];
      let at=i+2;
      while(tokens[at]==="::" && identifierToken(tokens[at+1])){
        parts.push(identifierName(tokens[at+1]));
        at+=2;
        const macro=tokens[at]==="!";
        const resolved=index.resolveSysrootPath("std",parts,macro?"macro":undefined);
        const kind=resolved && kinds.get(resolved.kind);
        const path=parts.join("::");
        if(!resolved || !kind)throw SyntaxError("unsupported $crate::"+path);
        const key=(macro?"macro:":"value:")+path;
        paths.set(key,{path,kind,id:resolved.canonical});
      }
    }
  }
  const target=resolve(out,"@deps/sysroot-std/macros.data.ts");
  const ts="// Generated sysroot metadata. Macro definitions remain Rust source.\nexport default "+JSON.stringify({macros,paths:[...paths.values()]},null,2)+";\n";
  return {target,ts};
}

if(import.meta.main){
  const {target,ts}=await sysrootMacros(process.argv[2]);
  await Bun.write(target,ts);
}
