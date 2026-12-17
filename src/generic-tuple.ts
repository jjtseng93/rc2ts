import { groupEnd, tsName } from "./rust";
import { checkSimilarity } from "./similarity";

// Collect only direct, non-generic type slots. Associated types inside
// method bodies, macros or where predicates cannot supply these names.
export function traitSlots(t:string[],start:number) {
  if (!["{",":"].includes(t[start])) return;
  let i=start;
  while (i<t.length && !["{",";"].includes(t[i])) {
    if (["(","["].includes(t[i])) i=groupEnd(t,i);
    else i++;
  }
  if (t[i]!=="{") return;
  const slots=new Set<string>(),end=groupEnd(t,i);
  for (++i;i<end-1;i++) {
    if (["(","[","{"].includes(t[i])) { i=groupEnd(t,i)-1; continue; }
    if (t[i]==="type" && [":",";","="].includes(t[i+2])) slots.add(t[i+1]);
  }
  return slots.size ? slots : undefined;
}

type Field={path:string[];args:Field[]};
type Branch={name:string;fields:Field[]};
const id=(s:string)=>!!s && /^[a-zA-Z_]\w*$/.test(s) && tsName(s)===s && s!=="__proto__";

// A single bounded type parameter, tuple and unit variants only. Nested
// generic arguments are parsed separately from tuple field separators.
export function genericTuple(t:string[],start:number,brace:number) {
  const name=t[start],param=t[start+2],bound=t[start+4];
  if (brace!==start+6 || t[start+1]!=="<" || t[start+3]!==":" || t[start+5]!==">" ||
      ![name,param,bound].every(id) || new Set([name,param,bound,"ty"]).size!==4) return;
  const end=groupEnd(t,brace)-1,branches:Branch[]=[],names=new Set<string>(),slots=new Set<string>();
  let i=brace+1;
  function field():Field|undefined {
    const path=[t[i++]];
    while (t[i]==="::") { i++; path.push(t[i++]); }
    if (!path.every(id)) return;
    const args:Field[]=[];
    if (t[i]==="<") {
      i++;
      while (i<end && t[i]!==">") {
        const arg=field();
        if (!arg) return;
        args.push(arg);
        if (t[i]!==",") break;
        i++;
      }
      if (!args.length || t[i++]!==">") return;
    }
    if (path[0]===param) {
      if (path.length>2 || args.length) return;
      if (path.length===2) slots.add(path[1]);
    }
    return {path,args};
  }
  while (i<end) {
    const name=t[i++],fields:Field[]=[];
    if (!id(name) || names.has(name)) return;
    names.add(name);
    if (t[i]==="(") {
      i++;
      while (i<end && t[i]!==")") {
        const f=field();
        if (!f) return;
        fields.push(f);
        if (t[i]!==",") break;
        i++;
      }
      if (!fields.length || t[i++]!==")") return;
    }
    if (i<end && t[i++]!==",") return;
    branches.push({name,fields});
  }
  if (i===end && slots.size) return {name,param,bound,branches,slots,source:"pub enum "+t.slice(start,end+1).join(" ")};
}

type GenericTuple=NonNullable<ReturnType<typeof genericTuple>>;
export function tupleShape(input:GenericTuple,resolve:(path:string[],arity:number)=>boolean) {
  const {name,param,bound,branches}=input;
  function render(f:Field):string|undefined {
    if (f.path[0]===param) return f.path.length===1 ? param : param+'["'+f.path[1]+'"]';
    if (!resolve(f.path,f.args.length)) return;
    const args=f.args.map(render);
    if (args.includes(undefined)) return;
    return "ty."+f.path.at(-1)+(args.length ? "<"+args.join(", ")+">" : "");
  }
  const lines=['import type * as ty from "./types";',`export { ${name} } from "./types";`,"",
    `export interface ${name}Fields<${param} extends ty.${bound}> {`];
  for (const [i,branch] of branches.entries()) {
    const fields=branch.fields.map(render);
    if (fields.includes(undefined)) return;
    lines.push("    "+branch.name+": "+(fields.length ? "["+fields.join(", ")+"]" : i)+",");
  }
  return [...lines,"}",""].join("\n");
}

// A type-only import breaks the cycle with the field declaration. Use
// literal keys and fixed arities so Bun sees each constructor directly.
export function tupleConstructors(input:GenericTuple,key:string,code:string,module:string,imports:string[]) {
  checkSimilarity(key,input.source,code);
  const {name,param,bound,slots,branches}=input;
  const lines=[`import type { ${name}Fields as $Fields } from "./${module}";`,...imports,"",
    `export interface ${bound} {`,...[...slots].map(slot=>"    readonly "+slot+": unknown;"),"}",""];
  const generic="<"+param+" extends "+bound+">";
  lines.push(`export type ${name}${generic} =`);
  const ctors=[`export const ${name} = {`];
  for (const [i,branch] of branches.entries()) {
    const n=branch.fields.length,field=`$Fields<${param}>["${branch.name}"]`;
    const payload=field+(n===1 ? "[0]" : "");
    lines.push("    | "+(n ? `{ v${i}: ${payload} }` : field));
    if (!n) ctors.push(`    ${branch.name}: ${i},`);
    else {
      const args=branch.fields.map((_,j)=>"a"+j);
      const params=args.map((arg,j)=>arg+": "+field+"["+j+"]");
      const value=n===1 ? args[0] : "["+args.join(", ")+"]";
      ctors.push(`    ${branch.name}${generic}(${params.join(", ")}): { v${i}: ${payload} } { return { v${i}: ${value} }; },`);
    }
  }
  lines[lines.length-1]+=";";
  return [...lines,"",...ctors,"} as const;",""].join("\n");
}
