// A family of enums with associated Symbol tables, Display, FromStr and
// boolean predicates. No implicit string/display or invented derive bodies.
import {bind,inside,read} from "./choice-head";
import {EnumPredicates,type Choice} from "./enum-predicate";
import {parts,type Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {attributes} from "./record-index";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

// A variadic array of alternating keys and actions loses call targets in
// native builds. Use ordinary typed parameters and force only one arm.
function matcher(n:number){
  const slots=Array.from({length:n},(_,i)=>i);
  return [
    "export function match"+n+"<T,R>(value: T,",
    ...slots.map(i=>"    key"+i+": T, then"+i+": () => R,"),
    "    otherwise: () => R,",
    "): R {",
    ...slots.map(i=>"    if (value === key"+i+") return then"+i+"();"),
    "    return otherwise();",
    "}",
  ].join("\n");
}
function support(v:EnumPredicates,tags:string){
  const table=[...v.symbols].map(([k,val])=>k+": "+JSON.stringify(val));
  return `import { type fmt, type Option, type Result, Ok as success, Err as failure } from "@rc2ts/compat";
export { type fmt, type str, type bool, type u32, type Box, type Option, type Result, unreachable } from "@rc2ts/compat";
export type Formatter = fmt.Formatter;
export type Symbol = string;
export const sym = {
${indent(table.join(",\n"))}
} as const;
${tags}
export interface Ty { readonly kind: TyKind }
// Distinct success classes preserve the concrete value type through
// the same Result ABI, including in a mixed family of parsed enums.
${[...v.enums.values()].map(({alias})=>[
  "class Success"+alias+"<T> {",
  "    readonly ok = true;",
  "    constructor(readonly value: T) {}",
  "}",
  "export function Ok"+alias+"<T>(value: T): Result<T,void> { return new Success"+alias+"(value); }",
].join("\n")).join("\n")}
export function Err() { return failure(undefined); }
export function matches<T>(subject: T, ...choices: T[]) { return choices.includes(subject); }

// Render only the validated literal or one Debug Option<u32>. In
// particular a failed writer must not see any subsequent fragments.
export function write(f: Formatter, pattern: string, value?: Option<number>): fmt.Result {
    const at = pattern.indexOf("{:?}");
    if (at < 0) return f.write_str(pattern);
    if (value === undefined) throw Error("missing Option");
    if (at > 0) {
        const prefix = f.write_str(pattern.slice(0, at));
        if (!prefix.ok) return prefix;
    }
    if (value === null) {
        const none = f.write_str("None");
        if (!none.ok) return none;
    } else {
        for (const part of ["Some", "(", String(value), ")"]) {
            const written = f.write_str(part);
            if (!written.ok) return written;
        }
    }
    return at + 4 < pattern.length ? f.write_str(pattern.slice(at + 4)) : success(undefined);
}

${[...v.arities].map(matcher).join("\n\n")}
`;
}
export function enumPredicateModule(input:Row,index:()=>RecordIndex){
  if(!["enum","Display","FromStr","matches","TyKind","Symbol","Option","write","sym","from_str"].every(k=>input.includes(k)))return;
  const ctx=index(),scope=ctx.scope;
  const ast=scope.find(["TyKind"])?.owner;
  need(ast&&scope.find(["Ty"])?.owner===ast&&scope.find(["Symbol"])?.symbolType,"syntax tags and interned symbols");
  signature(ast,"pub kind:TyKind,");
  const kind=ast.source().items.get("TyKind")!;
  const kinds=parts(kind.row.slice(kind.row.indexOf("{")+1,-1)).filter(r=>r[1]==="(").map(r=>r[0]);
  const v=new EnumPredicates(scope,new Set(kinds));
  for(const [path,external] of [["Display","core::fmt::Display"],["Formatter","core::fmt::Formatter"],["fmt::Result","core::fmt::Result"],
    ["FromStr","core::str::traits::FromStr"]])
    need(scope.find(path.split("::"))?.external===external,"unresolved "+path);
  for(const k of ["Ok","Err","Box","Option","Result","write","matches"])need(scope.prelude(k),"shadowed "+k);
  for(const k of ["bool","u32","str"])need(scope.primitive(k),"primitive "+k);

  const tokens:Row=[],comments=new Map<number,Row>();
  for(const token of input){
    if(!token.startsWith("//"))tokens.push(token);
    else{
      if(!comments.has(tokens.length))comments.set(tokens.length,[]);
      comments.get(tokens.length)!.push(token);
    }
  }
  function notes(from:number,to=from+1){
    const list:Row=[];
    for(let i=from;i<to;i++){
      if(comments.has(i))list.push(...comments.get(i)!);
      comments.delete(i);
    }
    return list;
  }
  const d:Directives={uses:[],modules:[]};
  let start=0;
  for(const u of scope.source().uses){
    need(readDirective(u,0,d)===u.length&&tokens.slice(start,start+u.length).join(" ")===u.join(" "),"predicate imports");
    start+=u.length;
  }
  const required=new Set(["fmt","Display","Formatter","FromStr","Symbol","sym","Ty","TyKind"]);
  const derives=new Set(["Clone","Copy","Eq","PartialEq","Debug","Encodable","Decodable","StableHash"]);
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&
    (required.delete(u.local)||derives.has(u.local)),"unexpected import "+u.local);
  need(!required.size,"missing enum imports");
  const outputs:(()=>string)[]=[],helpers=["fmt","Formatter","write","Symbol","sym","Ty","TyKind","bool","u32","str","Box","Option","Result","Err","matches","unreachable"];
  const names=new Set(helpers),params=new Set<string>();
  function reserve(id:string){
    need(!names.has(id)&&!params.has(id)&&!/^match\d+$/.test(id),"name collision "+id);
    names.add(id);
    return id;
  }
  let globIndex=0;
  for(let i=start;i<tokens.length;){
    const at=i,{attrs,end}=attributes(tokens,i);
    i=itemEnd(tokens,end);
    need(i>end,"enum item");
    const row=tokens.slice(end,i);
    const before=notes(at,end+1);
    if(before.length)outputs.push(()=>before.join("\n"));
    if(row[1]==="enum"){
      const name=reserve(typeName(read(row,"pub enum @name @@variants").name[0]));
      const initials=name.replace(/[^A-Z]/g,"");
      const short=initials.slice(-1);
      const alias=reserve(typeName([short,initials].find(k=>k&&!names.has(k)&&!scope.source().items.has(k))??name+"Value"));
      const keys=parts(inside(read(attrs[0]??[],"derive @@traits").traits,"("));
      need(attrs.length===1&&keys.every(k=>k.length===1&&derives.has(k[0]))&&
        ["Eq","PartialEq","Copy","Clone"].every(k=>keys.some(r=>r[0]===k)),"copyable comparable enum");
      const c:Choice={name,alias,units:new Set(),fields:[],methods:new Set(),statics:[]};
      v.enums.set(name,c);
      helpers.push(reserve("Ok"+alias));
      const entries:Row=[];
      let pos=end+4;
      for(const r of parts(row.slice(4,-1))){
        const key=memberName(r[0]);
        entries.push(...notes(pos,pos+r.length+1));
        pos+=r.length+1;
        need(!c.units.has(key)&&key!==c.payload,"duplicate case");
        if(r.length===1){
          c.units.add(key);
          entries.push(key+": new "+alias+",");
        }else{
          need(!c.payload&&bind(r,"@key(Option<u32>)"),"single option case");
          c.payload=key;
          entries.push(key+"(s: Option<u32>) { return new "+alias+"(s); },");
        }
      }

      outputs.push(()=>{
        need(c.methods.has("fmt")&&c.methods.has("from_str")&&c.methods.size>=3,"complete enum conversions");
        const fields=c.payload?["constructor(readonly v0?: Option<u32>) {}"]: [];
        return ["export type "+name+" = "+alias+";","class "+alias+" {",indent([...fields,...c.fields].join("\n")),"}",
          "export const "+name+" = {",indent([...entries,c.statics.join(",\n")].join("\n")),"} as const;"].join("\n");
      });
      globIndex=outputs.length;
      continue;
    }
    need(!attrs.length,"unexpected item attributes");
    let line:string;
    if(row[0]==="impl"){
      const a=bind(row,"impl @trait for @name @@methods")??read(row,"impl @name @@methods");
      const c=v.choice(a.name[0]),methods=inside(a.methods);
      if(a.trait){
        const tr=a.trait[0];
        need(tr==="FromStr"||tr==="Display","conversion trait");
        reserve((tr==="Display"?"fmt":"from_str")+c.alias);
        line=tr==="Display"?v.display(methods,c):v.parse(methods,c);
      }else{
        const all:Row=[];
        for(let j=0;j<methods.length;){
          const next=itemEnd(methods,j);
          need(next>j,"associated method");
          const m=methods.slice(j,next);
          j=next;
          const fn=bind(m,"pub fn @name(&self)->bool @@body");
          const name=reserve(typeName(m[2]));
          if(!fn)all.push(v.labels(m,c));
          else{
            need(!c.methods.has(name)&&name!=="fmt"&&name!=="from_str","predicate name");
            const body=v.body(inside(fn.body),new Map([["self",c.name]]));
            c.methods.add(name);
            c.fields.push(name+" = "+name);
            all.push("function "+name+"(this: "+c.name+"): bool "+body);
          }
        }
        line=all.join("\n");
      }
    }else{
      const head=read(row,"pub fn @name @@args->bool @@body");
      const name=reserve(typeName(head.name[0])),vars=new Map<string,string>();
      const args=parts(inside(head.args,"(")).map(arg=>{
        const a=bind(arg,"@id:&Box<Ty>")??read(arg,"@id:@ty");
        const k=typeName(a.id[0]),ty=a.ty?v.choice(a.ty[0]).name:"Ty";
        need(!names.has(k)&&!vars.has(k)&&!/^match\d+$/.test(k),"predicate binding");
        params.add(k);
        vars.set(k,ty);
        return k+": "+(a.ty?ty:"Box<Ty>");
      });
      need(vars.size,"predicate parameters");
      line="export function "+name+"("+args.join(", ")+"): bool "+v.body(inside(head.body),vars);
    }
    const rest=notes(end+1,i);
    outputs.push(()=>[...rest,line].join("\n"));
  }
  const aliases:Row=[];
  for(const [type,keys] of v.globs)aliases.push("const { "+[...keys].map(reserve).join(", ")+" } = "+type+";");
  if(aliases.length)outputs.splice(globIndex,0,()=>aliases.join("\n"));
  const imports=helpers.concat([...v.arities].map(n=>"match"+n));
  const result=[...notes(0,start),"import { "+imports.join(", ")+" } from "+JSON.stringify(ctx.relative(scope,"imports"))+";",
    "",outputs.map(f=>f()).join("\n\n"),...notes(tokens.length),""].join("\n");
  need(!comments.size&&v.enums.size&&v.symbols.size&&v.arities.size,"unconsumed enum input");
  ctx.provide(scope,"imports",support(v,variantTags(ast,"TyKind")));
  return result;
}
