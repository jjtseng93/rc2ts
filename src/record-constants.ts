import { integerText } from "./package-constants";
import { groupEnd, tsName } from "./rust";
import { checkSimilarity } from "./similarity";

type Field={field:string;type:string;source:string};
export type RecordConstant={field:string;literal:string;source:string};

function safe(id:string) {
  return !!id && /^[a-zA-Z_]\w*$/.test(id) && tsName(id)===id && !["__proto__","constructor","prototype","this"].includes(id);
}

// Only a complete, single-field representation can be materialized this way.
export function scalarRecord(tokens:string[],start:number,end:number):Field|undefined {
  const name=tokens[start+1],field=tokens[start+3],type=tokens[start+5];
  if (!safe(name) || !safe(field) || tokens[start+2]!=="{" || tokens[start+4]!==":" ||
      !["u8","u16","u32","u64"].includes(type) || end!==start+(tokens[start+6]==="," ? 7 : 6)) return;
  return {field,type,source:"pub "+tokens.slice(start,end+1).join(" ")};
}

// Scan direct impl members only. The impl can precede its struct.
export function recordConstants(tokens:string[],start:number,end:number) {
  const name=tokens[start+1],members=new Map<string,RecordConstant>();
  for (let i=start+3;i<end;i++) {
    if (["(","[","{"].includes(tokens[i])) { i=groupEnd(tokens,i)-1; continue; }
    if (tokens[i]!=="pub" || tokens[i+1]!=="const" || tokens[i+3]!==":" ||
        ![name,"Self"].includes(tokens[i+4]) || tokens[i+5]!=="=" || ![name,"Self"].includes(tokens[i+6]) ||
        tokens[i+7]!=="{" || tokens[i+9]!==":") continue;
    const id=tokens[i+2],close=i+(tokens[i+11]==="," ? 12 : 11);
    if (!safe(id) || tokens[close]!=="}" || tokens[close+1]!==";") continue;
    members.set(id,{field:tokens[i+8],literal:members.has(id) ? "" : tokens[i+10],source:tokens.slice(i,close+2).join(" ")});
    i=close+1;
  }
  return members;
}

export function recordModule(name:string,record:Field,members:Map<string,RecordConstant>,spec:string) {
  // Keep the declaration's nominal identity. Values from type-only consumers
  // need not expose the storage that is available on these constants.
  const js=record.type==="u64" ? "bigint" : "number";
  const lines=['export type '+name+' = import('+JSON.stringify(spec)+').'+name+
    ' & { readonly '+record.field+'?: '+js+' };','export namespace '+name+' {'];
  const source=[record.source,"impl "+name+" {"];
  for (const [id,member] of members) {
    const value=integerText(member.literal,record.type);
    if (member.field!==record.field || value===undefined) throw new SyntaxError("無法確認結構常數 "+name+"::"+id);
    lines.push("    export const "+id+": "+name+" = <"+name+">{ "+record.field+": "+value+" };");
    source.push(member.source);
  }
  const ts=[...lines,"}"].join("\n")+"\n";
  checkSimilarity(name,[...source,"}"].join("\n"),ts);
  return ts;
}
