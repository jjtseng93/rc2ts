import { checkSimilarity } from "./similarity";
import { groupEnd, tsName } from "./rust";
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

export function tupleObject(name:string,items:Member[],resolve:(path:string[])=>string) {
  const lines=["export const "+name+" = {"];
  items.forEach(({name:member,path},index)=>{
    let value=String(index);
    if (path) {
      const type=resolve(path);
      value="(v: "+type+") => ({ v"+index+": v })";
    }
    lines.push("    "+member+": "+value+",");
  });
  return [...lines,"} as const;"].join("\n");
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
    lines.push(tupleObject(name,items,path=>{
      const field=resolve(path);
      return variants.has(field) ? "Variant<typeof "+field+">" : field;
    }));
  }
  lines.push("export type "+outer+" = Match<typeof "+outer+">;");
  return (imports:string[])=>{
    const ts=[...imports,...lines].join("\n")+"\n";
    checkSimilarity(key,source,ts);
    return ts;
  };
}

// One unit and one single-field variant. A separate discriminator keeps
// a payload containing undefined distinct from the unit for any T.
export function genericChoice(tokens:string[],start:number) {
  const name=tokens[start],param=tokens[start+2];
  const id=(s:string)=>!!s && /^[a-zA-Z_]\w*$/.test(s) && tsName(s)===s && s!=="__proto__";
  if (!id(name) || !id(param) || name===param || tokens[start+1]!=="<" ||
      tokens[start+3]!==">" || tokens[start+4]!=="{") return;
  let end=groupEnd(tokens,start+4);
  const body=tokens.slice(start+5,end-1),members=tupleMembers(body.filter(t=>!t.startsWith("//")));
  const unit=members?.find(m=>!m.path),data=members?.find(m=>m.path);
  if (members?.length!==2 || !unit || !data || data.path?.length!==1 || data.path[0]!==param ||
      members.some(m=>["constructor","prototype","name","length","caller","arguments"].includes(m.name))) return;
  const lines=["export class "+name+"<"+param+"> {"];
  let i=0;
  for (const member of members) {
    while (body[i]?.startsWith("//")) lines.push("    "+body[i++]);
    if (body[i++]!==member.name) return;
    if (member===unit) lines.push("    static get "+unit.name+"() { return new "+name+"<never>() }");
    else {
      while (body[i]?.startsWith("//")) lines.push("    "+body[i++]);
      i=groupEnd(body,i);
      const arg=name==="v" ? "value" : "v";
      lines.push("    static "+data.name+"<"+param+">("+arg+": "+param+") { return new "+name+"("+arg+", true) }");
    }
    if (body[i]===",") i++;
  }
  lines.push("    private constructor(readonly v?: "+param+", private tag = false) {}");
  let method:string|undefined;
  // Consume only the complete inherent predicate, never skip other methods.
  if (tokens.slice(end,end+9).join(" ")==="impl < "+param+" > "+name+" < "+param+" > {") {
    const stop=groupEnd(tokens,end+8);
    const impl=tokens.slice(end+9,stop-1);
    while (impl[0]?.startsWith("//")) lines.push("    "+impl.shift());
    method=impl[2];
    if (!id(method) || ["constructor","tag","v"].includes(method)) return;
    const prefix="pub fn "+method+" ( & self ) -> bool { matches ! ( self , ";
    if (![name,"Self"].some(owner=>impl.join(" ")===prefix+owner+" :: "+data.name+" ( _ ) ) }")) return;
    lines.push("    "+method+"(): this is { v: "+param+" } { return this.tag }");
    end=stop;
  }
  return {end,method,code:[...lines,"}"].join("\n")};
}
