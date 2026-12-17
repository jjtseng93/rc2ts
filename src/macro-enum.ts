import { groupEnd, tsName } from "./rust";
import { checkSimilarity, similarity } from "./similarity";
import { unitEnum } from "./unit-enum";

// Only accept implicit discriminants and at most one final single-field variant.
// A serde rename changes the wire spelling, never the discriminant.
function renderMacroEnum(name:string,body:string[],key:string,isCow:(path:string[])=>boolean) {
  const members=new Set<string>();
  let constructor:string|undefined;
  const invalid=()=>new SyntaxError("尚未支援的巨集列舉 "+key);
  if (tsName(name)!==name || !/^[A-Za-z_]\w*$/.test(name)) throw invalid();
  for (let i=0;i<body.length;) {
    if (constructor) throw invalid();
    while (body[i]==="#") {
      const end=groupEnd(body,i+1);
      if (body.slice(i,end).join(" ")!=="# [ default ]" && !/^# \[ serde \( rename = ".*" \) \]$/.test(body.slice(i,end).join(" "))) throw invalid();
      i=end;
    }
    const id=body[i++];
    if (!id || !/^[A-Za-z_]\w*$/.test(id) || members.has(id) || id==="__proto__") throw invalid();
    if (body[i]==="(") {
      const end=groupEnd(body,i);
      const field=body.slice(i+1,end-1);
      const path=field.slice(0,-3);
      if (field.slice(-3).join(" ")!=="< str >" || !path.length || path.length%2===0 ||
          path.some((s,j)=>j%2 ? s!=="::" : !/^[A-Za-z_]\w*$/.test(s)) ||
          !isCow(path.filter(s=>s!=="::"))) throw invalid();
      constructor=id;
      i=end;
    } else members.add(id);
    if (i<body.length && body[i++]!==",") throw invalid();
  }
  if (!members.size) throw invalid();
  const ts=constructor ? [
    "export const "+name+" = {",
    ...[...members].map((id,i)=>"    "+id+": "+i+","),
    "    "+constructor+": (v: string) => ({ tag: "+members.size+" as const, v })",
    "} as const;",
  ].join("\n") : unitEnum(name,[...members].map(name=>({name,docs:[]})));
  return {source:"pub enum "+name+" { "+body.join(" ")+" }",ts,constructor,members};
}

// A type-only reference may still use an opaque declaration when the
// runtime representation is unavailable. Value uses must pass the gate.
export function macroEnumPattern(...args:Parameters<typeof renderMacroEnum>) {
  try {
    const {source,ts,members,constructor}=renderMacroEnum(...args);
    if (constructor && similarity(source,ts)>=0.6) return {members,constructor};
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
}

export function macroEnum(...args:Parameters<typeof renderMacroEnum>) {
  const {source,ts}=renderMacroEnum(...args);
  checkSimilarity(args[2],source,ts);
  return ts+"\n";
}
