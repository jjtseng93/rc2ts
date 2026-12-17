import { groupEnd, tsName } from "./rust";
import { numericEnum } from "./unit-enum";

// Structural values only. repr(C) does not give JS objects a native ABI.
export function cRecords(tokens:string[],compat:string) {
  if (!tokens.includes("repr") || !tokens.includes("struct")) return;
  const scalars=new Set<string>(),names=new Set<string>();
  const enums=new Map<string,Map<string,number>>();
  const layouts=new Map<string,Map<string,string>>();
  const constants=new Map<string,Set<string>>();
  const lines:string[]=[];
  let i=0,records=0;
  function take(...parts:string[]) {
    if (!parts.every((part,j)=>tokens[i+j]===part)) return false;
    i+=parts.length;
    return true;
  }
  function docs(indent="") {
    while (tokens[i]?.startsWith("//")) lines.push(indent+tokens[i++]);
  }
  function name() {
    const id=tokens[i++];
    if (id && /^[a-zA-Z_]\w*$/.test(id) && tsName(id)===id &&
        !["constructor","prototype","__proto__","name","length","caller","arguments","Self"].includes(id)) return id;
  }
  function visibility() {
    if (take("pub","(","crate",")")) return "crate";
    if (take("pub")) return "pub";
  }
  while (i<tokens.length) {
    docs();
    if (i===tokens.length) break;
    let repr=false;
    while (tokens[i]==="#" && tokens[i+1]==="[") {
      const end=groupEnd(tokens,i+1);
      const attr=tokens.slice(i,end).join(" ");
      if (attr==="# [ repr ( C ) ]") repr=true;
      else if (!/^# \[ derive \( (?:Copy|Clone|Debug)(?: , (?:Copy|Clone|Debug))* \) \]$/.test(attr)) return;
      i=end;
    }
    const vis=visibility(),kind=tokens[i++],id=name();
    if (!repr || !vis || !id || names.has(id) || /^[ui](8|16|32)$/.test(id) || !take("{")) return;
    if (kind==="enum") {
      const end=groupEnd(tokens,i-1);
      const body=tokens.slice(i,end-1);
      if (body.includes("#") || body.some(t=>t.startsWith("//"))) return;
      const result=numericEnum(id,body,id);
      enums.set(id,result.discriminants);
      lines.push(result.ts.trimEnd(),"");
      names.add(id);
      i=end;
      continue;
    }
    if (kind!=="struct") return;
    records++;
    lines.push("export class "+id+" {");
    const fields=new Map<string,string>();
    while (!take("}")) {
      docs("    ");
      if (visibility()!==vis) return;
      const field=name();
      if (!field || fields.has(field) || !take(":")) return;
      const type=name();
      if (!type) return;
      if (/^[ui](8|16|32)$/.test(type)) scalars.add(type);
      else if (!names.has(type)) return;
      fields.set(field,type);
      lines.push("    declare "+field+": "+type+";");
      if (!take(",") && tokens[i]!=="}") return;
    }
    if (!fields.size) return;
    layouts.set(id,fields);
    names.add(id);
    if (take("impl",id,"{")) {
      const members=new Set<string>();
      constants.set(id,members);
      while (!take("}")) {
        docs("    ");
        if (visibility()!==vis || !take("const")) return;
        const member=name();
        if (!member || members.has(member) || !take(":","Self","=","Self","{")) return;
        members.add(member);
        const remaining=new Map(fields),values:string[]=[];
        while (!take("}")) {
          const field=name();
          const type=field && remaining.get(field);
          if (!field || !type || !take(":")) return;
          remaining.delete(field);
          if (scalars.has(type)) {
            const value=tokens[i++];
            const limit=2**(Number(type.slice(1))-(type.startsWith("i") ? 1 : 0));
            if (!/^(0|[1-9]\d*)$/.test(value) || Number(value)>=limit) return;
            values.push(field+": "+value);
          } else {
            if (!take(type,"::")) return;
            const variant=name();
            if (!variant || !enums.get(type)?.has(variant)) return;
            values.push(field+": "+type+"."+variant);
          }
          if (!take(",") && tokens[i]!=="}") return;
        }
        if (remaining.size || !take(";")) return;
        // A Rust const literal denotes a fresh value at each use.
        lines.push("    static get "+member+"(): "+id+" { return { "+values.join(", ")+" }; }");
      }
    }
    lines.push("}","");
  }
  if (!records) return;
  if (scalars.size) lines.unshift("import type { "+[...scalars].join(", ")+" } from "+JSON.stringify(compat)+";","");
  return {ts:lines.join("\n"),constants,layouts};
}
