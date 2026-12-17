import {groupEnd,tsName} from "./rust";
import {readDirective,type Directives} from "./use";

// A module consisting entirely of factories can supply the value namespace
// of a record declared elsewhere. No JS initializer may depend on the record.
export function factoryModule(tokens:string[]) {
  if (tokens[0]!=="use" || !tokens.includes("impl")) return;
  const d:Directives={uses:[],modules:[]};
  const i=readDirective(tokens,0,d),binding=d.uses[0];
  if (d.uses.length!==1 || binding.glob || binding.vis) return;
  const methods:string[]=[];
  for (let pos=i;pos<tokens.length;) {
    if (tokens[pos]!=="impl" || tokens[pos+1]!==binding.local || tokens[pos+2]!=="{") return;
    const end=groupEnd(tokens,pos+2);
    methods.push(...tokens.slice(pos+3,end-1));
    pos=end;
  }
  if (!methods.length) return;
  // Ignore other kinds of impl modules, including instance methods.
  for (let j=0;j<methods.length;) {
    if (methods[j++]!=="pub") return;
    if (methods[j]==="const") j++;
    if (methods[j++]!=="fn" || methods[j+1]!=="(") return;
    j=groupEnd(methods,j+1);
    if (methods[j++]!=="->" || !["Self",binding.local].includes(methods[j++]) ||
        methods[j]!=="{" || !["Self",binding.local].includes(methods[j+1]) || methods[j+2]!=="{") return;
    j=groupEnd(methods,j);
  }
  return {binding,methods,source:tokens.join(" ")};
}

const scalar=/^(?:bool|[ui](?:8|16|32|64|size))$/;
function identifier(id:string) {
  return /^[a-zA-Z_]\w*$/.test(id) && tsName(id)===id && !["__proto__","constructor","prototype","_"].includes(id);
}

export function renderFactories(plan:NonNullable<ReturnType<typeof factoryModule>>,layout:string[],compat:string) {
  const fields=new Map<string,string>();
  for (let i=0;i<layout.length;) {
    if (layout[i++]!=="pub") return;
    const id=layout[i++];
    if (!identifier(id) || fields.has(id) || layout[i++]!==":" || !scalar.test(layout[i])) return;
    fields.set(id,layout[i++]);
    if (i<layout.length && layout[i++]!==",") return;
  }
  const methods=new Set<string>(),types=new Set<string>(),lines:string[]=[];
  const t=plan.methods;
  for (let i=0;i<t.length;) {
    i++; // pub
    if (t[i]==="const") i++;
    i++; // fn
    const name=t[i++];
    if ((name!=="new" && !identifier(name)) || methods.has(name)) return;
    methods.add(name);
    const args=new Map<string,string>();
    i++;
    while (t[i]!==")") {
      const arg=t[i++];
      if (!identifier(arg) || args.has(arg) || t[i++]!==":" || !scalar.test(t[i])) return;
      types.add(t[i]);
      args.set(arg,t[i++]);
      if (t[i]!==")" && t[i++]!==",") return;
    }
    i+=6; // ) -> Self { Self {
    const remaining=new Map(fields),values:string[]=[];
    while (t[i]!=="}") {
      const field=t[i++],type=remaining.get(field);
      if (!type) return;
      remaining.delete(field);
      let value=field;
      if (t[i]===":") { i++; value=t[i++]; }
      if (args.get(value)!==type && !(type==="bool" && ["true","false"].includes(value))) return;
      values.push(field===value ? field : field+": "+value);
      if (t[i]!=="}" && t[i++]!==",") return;
    }
    if (remaining.size || t[++i]!=="}") return;
    i++;
    const params=[...args].map(([id,type])=>id+": "+type).join(", ");
    const head=name==="new" ? "function $new" : "export function "+name;
    lines.push(head+"("+params+") {","    return { "+values.join(", ")+" };","}");
    if (name==="new") lines.push("export { $new as new };");
    lines.push("");
  }
  const imports:string[]=[];
  if (types.delete("bool")) imports.push("type bool = boolean;");
  if (types.size) imports.push("import type { "+[...types].join(", ")+" } from "+JSON.stringify(compat)+";");
  return {code:[...imports,...lines].join("\n"),methods,fields};
}
