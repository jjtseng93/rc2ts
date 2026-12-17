import { checkSimilarity } from "./similarity";
import { tsName } from "./rust";

// Project a trait made entirely of associated types. Bounds are type slots,
// not runtime fields or proof that a Rust trait has been implemented.
export function associatedTypes(name:string,body:string[],required:Set<string>,direct?: (bound:string)=>void) {
  const bounds=new Set<string>(),members=new Map<string,string[]>();
  const id=(s:string)=>!!s && /^[A-Za-z_]\w*$/.test(s) && tsName(s)===s;
  for (let i=0;i<body.length;) {
    if (body[i++]!=="type") throw new SyntaxError("需要純關聯型別 trait "+name);
    const member=body[i++];
    if (!id(member) || members.has(member)) throw new SyntaxError("無效的關聯型別 "+member);
    const constraints:string[]=[];
    if (body[i]===":") {
      do {
        const bound=body[++i];
        if (!id(bound) || bound===name || bound==="T") throw new SyntaxError("無法解析關聯型別約束 "+member);
        constraints.push(bound);
        bounds.add(bound);
        i++;
      } while (body[i]==="+");
    }
    if (body[i++]!==";") throw new SyntaxError("未支援的關聯型別 "+member);
    members.set(member,constraints);
  }
  for (const member of required) if (!members.has(member)) throw new SyntaxError("未知的關聯型別 "+name+"::"+member);
  if (direct) for (const bound of bounds) direct(bound);
  const params=["T = unknown",...[...bounds].map(b=>b+" = T")];
  const head=direct ? "export interface "+tsName(name) : "export type usize = number\nexport interface Types";
  const ts=[head+"<"+params.join(", ")+"> {",
    ...[...members].map(([key,types])=>"    "+key+": "+(types.join(" & ") || "T")+";"),"}",""].join("\n");
  checkSimilarity(name,"pub trait "+name+" { "+body.join(" ")+" }",ts);
  return direct ? ts.trimEnd() : ts;
}

// A local trait alias and its reexport must agree on every component,
// including the additional Self bound introduced by a blanket impl.
export function traitIntersection(name:string,region:string,members:string[],bound?:string) {
  const args="<$"+region+", Self>";
  return "export type "+name+"<$"+region+", Self extends Types"+(bound ? " & "+bound+args : "")+"> = "+
    members.map(id=>id+args).join(" & ")+";";
}
