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

// A checked cast from a dependency's tuple constant can be folded after
// expanding the local macro. Both paths must select the same tuple field.
export function checkedConstants(tokens:string[]) {
  if (!tokens.includes("macro_rules") || !tokens.includes("i128") || !tokens.includes("assert")) return;
  const t=tokens.filter(x=>!x.startsWith("//"));
  const imports:Directives={uses:[],modules:[]};
  if (t[0]!=="use") return;
  let i=readDirective(t,0,imports);
  const [scalar]=imports.uses;
  if (imports.uses.length!==1 || scalar.vis || scalar.glob || !identifier(scalar.local) ||
      t[i]!=="macro_rules" || t[i+1]!=="!" || !identifier(t[i+2]) || t[i+3]!=="{") return;
  const macro=t[i+2],open=i+3;
  i=groupEnd(t,open);
  const rules=importRules(t.slice(open+1,i-1));
  const reserved=new Set([macro,scalar.local,"u64","i128","assert"]);
  if (reserved.size!==5) return;
  const casts:{name:string;type:string;path:string[]}[]=[],literals:{name:string;type:string;literal:string}[]=[];
  function skipLints(body:string[],start:number) {
    while (body[start]==="#" && body[start+1]==="[") {
      const end=groupEnd(body,start+1);
      if (!/^allow \( \w+ \)$/.test(body.slice(start+2,end-1).join(" "))) break;
      start=end;
    }
    return start;
  }
  while (i<t.length) {
    const call=t[i]===macro && t[i+1]==="!" && t[i+2]==="(";
    let body:string[];
    if (call) {
      if (literals.length || t[i+4]!==":" || t[i+6]!==")" || t[i+7]!==";") return;
      const args=t.slice(i+3,i+6);
      body=expandImports(rules,args) ?? [];
      i+=8;
      const start=skipLints(body,0);
      if (body[start+5]!==args[0] || body[start+7]!==args[2]) return;
    } else {
      i=skipLints(t,i);
      body=t.slice(i,i+11);
      i+=11;
    }
    const row=body.slice(skipLints(body,0)),name=row[5],type=row[7];
    if (!identifier(name) || reserved.has(name) || (type!==scalar.local && type!=="u64") ||
        row.slice(0,9).join(" ")!=="pub ( crate ) const "+name+" : "+type+" =") return;
    reserved.add(name);
    if (!call) {
      if (row[10]!==";") return;
      literals.push({name,type,literal:row[9]});
      continue;
    }
    const path=[""];
    let j=9;
    while (row[j]==="::" && identifier(row[j+1])) {
      path.push(row[j+1]);
      j+=2;
    }
    if (path.length<3 || path.at(-1)!==name ||
        row.slice(j).join(" ")!==". 0 as "+type+" ; const _ : ( ) = assert ! ( "+name+
          " as i128 == "+row.slice(9,j).join(" ")+" . 0 as i128 ) ;") return;
    casts.push({name,type,path});
  }
  if (casts.length) return {scalar,macro,casts,literals};
}
export type CheckedConstants=NonNullable<ReturnType<typeof checkedConstants>>;
