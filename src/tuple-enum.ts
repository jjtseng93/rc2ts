import { checkSimilarity } from "./similarity";
import { tsName } from "./rust";
import { unitEnum } from "./unit-enum";

// A closed group of enums used in patterns such as Outer::A(Inner::B).
// Index each tuple field by its Rust path before choosing any TS spelling.
type Member={name:string;path?:string[]};
export type TupleBranch={local:string; members:Map<string,number|null>};
export type TuplePattern=Map<string,TupleBranch>;

export function tupleMembers(body:string[]):Member[]|undefined {
  const members=new Map<string,Member>();
  const id=(s:string)=>!!s && /^[a-zA-Z_]\w*$/.test(s) && tsName(s)===s && s!=="__proto__";
  for (let i=0;i<body.length;) {
    const name=body[i++];
    if (!id(name) || members.has(name)) return;
    const member:Member={name};
    if (body[i]==="(") {
      i++;
      const path=[body[i++]];
      while (body[i]==="::") { i++; path.push(body[i++]); }
      if (body[i]===",") i++;
      if (body[i++]!==")" || !path.every(id)) return;
      member.path=path;
    }
    if (i<body.length && body[i++]!==",") return;
    members.set(name,member);
  }
  if (members.size) return [...members.values()];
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
