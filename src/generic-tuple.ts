import type {Use} from "./use";
import { groupEnd, tsName } from "./rust";
import { similarity } from "./similarity";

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
function fieldType(f:Field,param:string,prefix="ty."):string {
  if (f.path[0]===param) return f.path.length===1 ? param : param+'["'+f.path[1]+'"]';
  const args=f.args.map(arg=>fieldType(arg,param,prefix));
  return prefix+f.path.at(-1)+(args.length ? "<"+args.join(", ")+">" : "");
}
export function tupleShape(input:GenericTuple,resolve:(path:string[],arity:number)=>boolean) {
  const {name,param,bound,branches}=input;
  function valid(f:Field):boolean {
    return f.path[0]===param || (resolve(f.path,f.args.length) && f.args.every(valid));
  }
  const lines=['import type * as ty from "./types";',`export { ${name} } from "./types";`,"",
    `export interface ${name}Fields<${param} extends ty.${bound}> {`];
  for (const [i,branch] of branches.entries()) {
    if (!branch.fields.every(valid)) return;
    const fields=branch.fields.map(f=>fieldType(f,param));
    lines.push("    "+branch.name+": "+(fields.length ? "["+fields.join(", ")+"]" : i)+",");
  }
  return [...lines,"}",""].join("\n");
}

function directFields({param,branches}:GenericTuple,prefix="ty.") {
  return branches.map(({name,fields},i)=>"    "+name+": "+(fields.length ? fieldType(fields[0],param,prefix) : i)+",");
}

// A generic field such as Clause<I, I::Arg> needs both the original
// context I and the associated slot I::Arg. Only the first argument can
// refer to the whole context in this projection.
export function contextFields(input:GenericTuple) {
  const {param,branches}=input;
  const fields=branches.flatMap(b=>b.fields).filter(f=>f.path[0]!==param);
  return fields.length>0 && fields.every(f=>f.args[0]?.path.length===1 && f.args[0].path[0]===param &&
    f.args.slice(1).every(a=>a.path.length===2 && a.path[0]===param));
}

// Only include a Rust use item in this projection if the whole group
// supplies these fields. Keep its path, ordering and aliases in the score.
export function namedFields(input:GenericTuple,group:{uses:Use[];source:string},matches:(u:Use)=>boolean){
  if(!contextFields(input)||input.branches.some(b=>b.fields.length>1))return;
  const {bound,name,param,branches}=input;
  const required=new Set([bound]);
  function visit(f:Field):boolean{
    if(f.path[0]===param)return true;
    if(f.path.length!==1)return false;
    required.add(f.path[0]);
    return f.args.every(visit);
  }
  if(!branches.every(b=>b.fields.every(visit))||group.uses.length!==required.size)return;
  const names:string[]=[],aliases:string[]=[];
  const reserved=new Set([...required,param,name,"$Fields","$Context"]);
  for(const u of group.uses){
    if(u.vis||u.glob||u.selfImport||u.extern||!required.delete(u.local)||!matches(u))return;
    const original=u.path.at(-1)!;
    if(original===u.local)names.push(original);
    else{
      if(!id(original)||reserved.has(original))return;
      reserved.add(original);
      names.push(original+" as "+u.local);
      aliases.push("export type { "+u.local+" as "+original+" };");
    }
  }
  const source=group.source+"\n"+input.source;
  const code=['import type { '+names.join(", ")+' } from "./ty";',"",
    `export type ${name}<${param} extends ${bound}> = {`,
    ...directFields(input,""),"}",""].join("\n");
  return {source,code,aliases};
}

// For single fields the constructor already knows the arity.
// Keep the field itself instead of wrapping it in a one-element tuple.
export function compactShape(input:GenericTuple,code:string) {
  const {name,param,bound,branches}=input;
  if (branches.some(b=>b.fields.length>1) || similarity(input.source,code)>=0.6) return;
  if (branches.some(b=>b.fields.some(f=>f.path[0]!==param))) {
    if (!contextFields(input)) return;
    return ['import type * as ty from "./ty";',"",`export type ${name}<${param} extends ty.${bound}> = {`,
      ...directFields(input),"}",""].join("\n");
  }
  return [`export interface ${name}<${param} extends import("./types").${bound}> {`,
    ...directFields(input),
    "}",""].join("\n");
}

// Related enums from one Rust module can share a single type-only import.
// Their constructor modules still require their own exact set of slots.
export function sharedFields(input:GenericTuple,inputs:GenericTuple[]) {
  if (inputs.length<2 || !inputs.includes(input)) return;
  const {bound}=inputs[0];
  const source=inputs.map(e=>e.source).join("\n");
  const code=[`import type { ${bound} } from "./ty";`,...inputs.flatMap(e=>[
    "",`export type ${e.name}<${e.param} extends ${bound}> = {`,...directFields(e),"}",
  ]),""].join("\n");
  if (similarity(source,code)<0.6) return;
  const slots=new Set(inputs.flatMap(e=>[...e.slots]));
  const trait=[`export interface ${bound} {`,...[...slots].map(slot=>
    "    readonly "+slot+(inputs.every(e=>e.slots.has(slot)) ? "" : "?")+": unknown;"),"}",""].join("\n");
  return {source,code,trait};
}

// A type-only import breaks the cycle with the field declaration. Use
// literal keys and fixed arities so Bun sees each constructor directly.
export function tupleConstructors(input:GenericTuple,module:string,imports:string[],compact:boolean) {
  const {name,param,bound,slots,branches}=input;
  const context=compact && contextFields(input);
  const lines=[`import type { ${name}${compact ? "" : "Fields"} as $Fields } from "${module}";`,...imports,"",
    ...(context ? [`type $Context<I extends ${bound}> = "$context" extends keyof I ? I["$context"] : I;`] : []),
    `export interface ${bound} {`,...(context ? ["    readonly $context?: unknown;"] : []),
    ...[...slots].map(slot=>"    readonly "+slot+": unknown;"),"}",""];
  const generic="<"+param+" extends "+bound+">";
  lines.push(`export type ${name}${generic} =`);
  const ctors=[`export const ${name} = {`];
  for (const [i,branch] of branches.entries()) {
    const n=branch.fields.length,field=`$Fields<${param}>["${branch.name}"]`;
    const payload=field+(n===1 && !compact ? "[0]" : "");
    lines.push("    | "+(n ? `{ v${i}: ${payload} }` : field));
    if (!n) ctors.push(`    ${branch.name}: ${i},`);
    else {
      const args=branch.fields.map((_,j)=>"a"+j);
      // Infer each argument before widening to the trait slot. Otherwise
      // inferring I from I["Ty"] alone loses the concrete argument type.
      const inputs=args.map((_,j)=>"$A"+j);
      const bounds=inputs.map((arg,j)=>{
        const slot=compact ? field : field+"["+j+"]";
        return arg+" extends "+slot+" = "+slot;
      });
      const params=args.map((arg,j)=>arg+": "+inputs[j]);
      const value=n===1 ? args[0] : "["+args.join(", ")+"]";
      const result=n===1 ? inputs[0] : "["+inputs.join(", ")+"]";
      ctors.push(`    ${branch.name}<${param} extends ${bound}, ${bounds.join(", ")}>(${params.join(", ")}): { v${i}: ${result} } { return { v${i}: ${value} }; },`);
    }
  }
  lines[lines.length-1]+=";";
  return [...lines,"",...ctors,"} as const;",""].join("\n");
}

// An applied alias E<'r> = module::Enum<Context<'r>> gets its type
// arguments from the implementation in the context's defining module.
export function appliedAlias(t:string[],open:number) {
  if (t[open]!=="=" || t[open+2]!=="::" || t[open+4]!=="<" || t[open+6]!=="<" ||
      t[open+7]!=="'" || t[open+8]!==t[open-2] || t.slice(open+9,open+12).join(" ")!=="> > ;") return;
  const module=t[open+1],name=t[open+3],context=t[open+5],region=t[open-2];
  if (![module,name,context].every(id) || new Set([module,t[open-5],context]).size!==3) return;
  return {module,name,context,region,source:t.slice(open-7,open+12).join(" ")};
}

export function slotImpl(t:string[],start:number) {
  if (t[start+6]!=="for" || t[start+12]!=="{" || !id(t[start+5]) || !id(t[start+7])) return;
  const region=t[start+3];
  if (t.slice(start+1,start+5).join(" ")!=="< ' "+region+" >" ||
      t.slice(start+8,start+12).join(" ")!=="< ' "+region+" >") return;
  const fields=new Map<string,string[]>(),end=groupEnd(t,start+12)-1;
  for (let i=start+13;i<end;i++) {
    if (["(","[","{"].includes(t[i])) { i=groupEnd(t,i)-1; continue; }
    if (t[i]!=="type" || t[i+2]!=="=") continue;
    const stop=t.indexOf(";",i+3);
    if (stop<0 || stop>=end || fields.has(t[i+1])) return;
    fields.set(t[i+1],t.slice(i+3,stop));
    i=stop;
  }
  if (fields.size) return {trait:t[start+5],context:t[start+7],region,fields};
}

// Simple named types, lifetime applications and single-argument wrappers.
// A borrow of the same region is represented by the shared TS value.
export function slotType(t:string[],region:string,resolve:(path:string[],arity:number,lifetime:boolean)=>string|undefined) {
  let i=0;
  if (t.slice(0,3).join(" ")==="& ' "+region) i=3;
  function read():string|undefined {
    const path=[t[i++]];
    while (t[i]==="::") { i++; path.push(t[i++]); }
    if (!path.every(id)) return;
    if (t[i]!=="<") return resolve(path,0,false);
    i++;
    if (t[i]==="'") {
      if (t[++i]!==region || t[++i]!==">") return;
      i++;
      return resolve(path,0,true);
    }
    const inner=read(),outer=resolve(path,1,false);
    if (inner && outer && t[i++]===">") return outer+"<"+inner+">";
  }
  const type=read();
  if (i===t.length) return type;
}
