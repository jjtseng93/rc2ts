import {expandImports,importRules} from "./macro-imports";
import {groupEnd,tsName} from "./rust";
import {readDirective, type Directives} from "./use";

const identifier=(s:string)=>!!s && /^[\p{ID_Start}_][\p{ID_Continue}_]*$/u.test(s) && s!=="_" && tsName(s)===s;

// A local macro can turn rows of integer literals into typed constants
// inside a private module. Verify its expansion before flattening the glob.
export function constantTable(tokens:string[]) {
  if (!tokens.includes("transparent") || !tokens.includes("macro_rules")) return;
  const t=tokens.filter(token=>!token.startsWith("//"));
  const directives:Directives={uses:[],modules:[]};
  if (t[0]!=="use") return;
  let i=readDirective(t,0,directives);
  i=readDirective(t,i,directives);
  const [scalar,glob]=directives.uses;
  if (directives.uses.length!==2 || scalar.glob || scalar.vis || !identifier(scalar.local) ||
      !glob.glob || glob.vis!=="crate" || glob.path.length!==2 || glob.path[0]!=="self") return;
  const module=glob.path[1];
  let transparent=false;
  while (t[i]==="#") {
    const end=groupEnd(t,i+1),attr=t.slice(i+2,end-1).join(" ");
    if (attr==="repr ( transparent )" && !transparent) transparent=true;
    else if (!/^derive \( (Copy|Clone)( , (Copy|Clone))* \)$/.test(attr)) return;
    i=end;
  }
  if (!transparent || t.slice(i,i+5).join(" ")!=="pub ( crate ) struct") return;
  const name=t[i+5];
  if (!identifier(name) || t.slice(i+6,i+12).join(" ")!=="( "+scalar.local+" ) ; macro_rules !") return;
  const macro=t[i+12],open=i+13;
  if (!identifier(macro) || t[open]!=="{") return;
  const end=groupEnd(t,open);
  if (t[end]!==macro || t[end+1]!=="!" || t[end+2]!=="{" || groupEnd(t,end+2)!==t.length) return;
  const args=t.slice(end+3,-1),tag=args[0];
  if (!tag || !identifier(tag) || new Set([name,tag,scalar.local]).size!==3) return;
  const expanded=expandImports(importRules(t.slice(open+1,end-1)),args);
  if (!expanded) return;
  let pos=0;
  const skipLints=()=>{
    while (expanded[pos]==="#") {
      const end=groupEnd(expanded,pos+1);
      if (!/^(expect|allow) \( \w+ \)$/.test(expanded.slice(pos+2,end-1).join(" "))) return;
      pos=end;
    }
  };
  skipLints();
  if (expanded.slice(pos,pos+8).join(" ")!=="mod "+module+" { use super :: "+name+" ;") return;
  pos+=8;
  const rows=new Map<string,string>();
  for (let j=0;j<args.length;j+=6) {
    const id=args[j+2],literal=args[j+4];
    if (args[j]!==tag || args[j+1]!=="(" || args[j+3]!=="," || args[j+5]!==")" ||
        !identifier(id) || rows.has(id) || [name,tag,scalar.local].includes(id) ||
        !/^(0|[1-9]\d*)$/.test(literal) || Number(literal)>0xffff_ffff) return;
    skipLints();
    const expected=["pub","(","crate",")","const",id,":",name,"=",name,"(",literal,")",";"];
    if (!expected.every((token,k)=>expanded[pos+k]===token)) return;
    pos+=expected.length;
    rows.set(id,literal);
  }
  if (expanded[pos]!=="}" || pos+1!==expanded.length) return;
  return {scalar,module,name,tag,rows};
}

export type ConstantTable=NonNullable<ReturnType<typeof constantTable>>;
