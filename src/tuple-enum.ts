import { checkSimilarity } from "./similarity";
import { tsName } from "./rust";
import { unitEnum } from "./unit-enum";

// A closed group of enums used in patterns such as Outer::A(Inner::B).
// Index each tuple field by its Rust path before choosing any TS spelling.
type Member={name:string;path?:string[]};
export type TupleBranch={local:string; members:Map<string,number|null>};
export type TuplePattern=Map<string,TupleBranch>;

// Unlike a nested single-payload pattern, a branch can bind several
// fields. Retain their paths separately even when a pattern uses "_".
export function tupleFields(body:string[]) {
  const fields=new Map<string,string[][]>();
  const id=(s:string)=>!!s && /^[a-zA-Z_]\w*$/.test(s) && tsName(s)===s && s!=="__proto__";
  for (let i=0;i<body.length;) {
    const name=body[i++];
    if (!id(name) || fields.has(name)) return;
    const paths:string[][]=[];
    if (body[i]==="(") {
      i++;
      do {
        const path=[body[i++]];
        while (body[i]==="::") { i++; path.push(body[i++]); }
        if (!path.every(id)) return;
        paths.push(path);
        if (body[i]!==",") break;
        i++;
      } while (body[i]!==")");
      if (body[i++]!==")") return;
    }
    if (i<body.length && body[i++]!==",") return;
    fields.set(name,paths);
  }
  if (fields.size) return fields;
}

export function tupleMembers(body:string[]):Member[]|undefined {
  const fields=tupleFields(body);
  if (!fields || [...fields.values()].some(paths=>paths.length>1)) return;
  return [...fields].map(([name,paths])=>({name,path:paths[0]}));
}

export function tupleProjection(key:string,outer:string,group:Map<string,Member[]>,source:string,
                                resolve:(path:string[])=>string) {
  const lines:string[]=[];
  const variants=new Set([...group].filter(([,items])=>items.some(m=>m.path)).map(([name])=>name));
  for (const [name,items] of group) {
    if (!variants.has(name)) {
      lines.push(unitEnum(name,items.map(m=>({name:m.name,docs:[]}))));
      continue;
    }
    lines.push("export const "+name+" = {");
    items.forEach(({name:member,path},index)=>{
      let value=String(index);
      if (path) {
        const field=resolve(path);
        const type=variants.has(field) ? "Variant<typeof "+field+">" : field;
        value="(v: "+type+") => ({ v"+index+": v })";
      }
      lines.push("    "+member+": "+value+",");
    });
    lines.push("} as const;");
  }
  lines.push("export type "+outer+" = Match<typeof "+outer+">;");
  return (imports:string[])=>{
    const ts=[...imports,...lines].join("\n")+"\n";
    checkSimilarity(key,source,ts);
    return ts;
  };
}
