import { groupEnd } from "./rust";

// Static evidence for declarations written by a Rust source generator.
// Only follow direct calls and literal filenames. Never evaluate build.rs.
function fn(tokens:string[],name:string) {
  const start=tokens.findIndex((t,i)=>t==="fn" && tokens[i+1]===name && tokens[i+2]==="(");
  if (start<0) return;
  const end=groupEnd(tokens,start+2);
  const open=tokens.indexOf("{",end);
  if (open<0) return;
  return {params:args(tokens,start+2),body:tokens.slice(open+1,groupEnd(tokens,open)-1)};
}

function args(tokens:string[],open:number) {
  const result:string[][]=[];
  const end=groupEnd(tokens,open)-1;
  let start=open+1;
  for (let i=start;i<=end;i++) {
    if (i===end || tokens[i]===",") {
      if (i>start) result.push(tokens.slice(start,i));
      start=i+1;
    } else if (["(","[","{"].includes(tokens[i])) i=groupEnd(tokens,i)-1;
  }
  return result;
}

export function outFilename(tokens:string[]) {
  if (tokens.length!==11 || tokens.slice(0,9).join("")!=='concat!(env!("OUT_DIR"),' || tokens[10]!==")") return;
  const match=/^"\/([\w.-]+\.rs)"$/.exec(tokens[9]);
  return match?.[1];
}

export function generatedItems(build:string[],dependency:string,entry:string[],module:(name:string)=>string[]|undefined,filename:string) {
  const main=fn(build,"main")?.body;
  const items:{name:string;kind:string;origin:string}[]=[];
  if (!main || !main.includes('"OUT_DIR"')) return items;
  const names=new Set([dependency]);
  for (let i=0;i<build.length;i++) {
    if (build[i]==="use" && build[i+1]===dependency && build[i+2]==="as") names.add(build[i+3]);
  }
  const seen=new Set<string>();
  function visit(name:string) {
    if (seen.has(name)) return;
    seen.add(name);
    const body=fn(entry,name)?.body;
    if (!body) return;
    for (let i=1;i<body.length;i++) {
      if (body[i]!=="(") continue;
      if (body[i-2]!=="::") {
        if (body[i-2]!==".") visit(body[i-1]);
        continue;
      }
      const fields=args(body,i);
      const slot=fields.findIndex(a=>a.length===1 && a[0]===JSON.stringify(filename));
      if (slot<0) continue;
      const mod=body[i-3], callee:string=body[i-1];
      if (!entry.some((t,k)=>t==="mod" && entry[k+1]===mod && entry[k+2]===";")) continue;
      const source=module(mod);
      const generator=source && fn(source,callee);
      if (!source || !generator) continue;
      const param=generator.params[slot]?.[0];
      const code=generator.body;
      for (let j=0;j<code.length;j++) {
        if (code[j]!=="write" || code[j-1]!=="." || code[j+1]!=="(" || code[j+2]!==param) continue;
        const writer=code[j-2];
        // A fresh Formatter shadows earlier output streams with the same name.
        let start=j;
        while (start>0 && code.slice(start,start+4).join(" ")!=="let mut "+writer+" =") start--;
        if (code[start]!=="let") continue;
        for (let k=start;k<j;k++) {
          if (code[k]!=="(" || code[k-2]==="." || code[k-2]==="::") continue;
          const field=args(code,k).findIndex(a=>a.join("")==="&mut"+writer);
          if (field<0) continue;
          const helper=fn(source,code[k-1]);
          const output=helper?.params[field]?.[0];
          if (!helper || !output) continue;
          const t=helper.body;
          for (let p=0;p<t.length;p++) {
            if (t[p]!==output || t[p+1]!=="." || t[p+2]!=="add_block" || t[p+3]!=="(") continue;
            const decl=/^"pub (enum|struct|trait) (\w+)(?:[< :"])/.exec(t[p+4]);
            if (decl) items.push({name:decl[2],kind:decl[1],origin:dependency+"::"+mod+"::"+code[k-1]+" -> "+filename});
          }
        }
      }
    }
  }
  for (let i=0;i<main.length;i++) {
    if (names.has(main[i]) && main[i+1]==="::" && main[i+3]==="(") visit(main[i+2]);
  }
  return items;
}
