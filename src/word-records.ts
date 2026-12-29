// Single-field unsigned records with inherent operations and independent
// trait implementations. Keep method bodies in the original module. A
// table per module gives each (trait, receiver) pair its own Native slot.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName,recordFields,typeName} from "./record-fields";
import {attributes,declaration,type RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {itemEnd,rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type RecordModel={name:string,field:string,ty:string,methods:Map<string,string>};
type Model={records:Map<string,RecordModel>,fmt:Row,hash:Row,traits:Row,assoc:string};
function dependency(scope:RecordScope,name:string,owner:string,signature:string){
  const b=scope.find([name]),tokens=b?.owner.packageTokens?.(),expected=rustTokens(signature);
  need(b?.owner.id===owner&&b.owner.registry?.startsWith("rustc-stable-hash-")&&
    tokens?.some((_,i)=>expected.every((t,j)=>tokens[i+j]===t)),"unverified trait or tuple "+name);
}
function api(module:string,m:Model){
  const table:Row=[];
  for(const r of m.records.values()){
    const members=[...r.methods.values()].map(t=>t+";").map(indent);
    table.push("    "+r.name+"(methods: {",...members.map(indent),"    }) {",
      "        Object.freeze(methods);","        return methods;","    }");
  }
  return [
    'import type { '+[...m.records.keys()].join(", ")+' } from "./'+module+'";',
    'import { u64 as U64, type U64 as u64, type U128 as u128, unsigned_fmt as fmt } from "@rc2ts/host";',
    'export { U64 as u64, U128 as u128, unsigned_fmt as fmt, format_word as word } from "@rc2ts/host";',
    "export class SipHasher128Hash {",
    "    readonly "+m.assoc+": { readonly _0: u64, readonly _1: u64 };",
    "    constructor([a, b]: readonly [u64, u64]) {",
    "        this."+m.assoc+" = { _0: U64.check(a), _1: U64.check(b) };",
    "    }","}",
    "export namespace std {",
    "    export namespace hash {",
    "        export interface Hasher { write_u64(n: u64): void }",
    "    }","}",
    "class Formats {",...m.fmt.map(indent),"}",
    "class HashTable {",...m.hash.map(indent),"}",
    "class Std { readonly hash = new HashTable(); }","class Table {","    readonly fmt = new Formats();","    readonly std = new Std();",
    ...m.traits.map(indent),...table,"}","export const impl = new Table();",""
  ].join("\n");
}
function inherent(row:Row,m:Model,r:RecordModel){
  const {name,field,ty}=r;
  const code:Row=["export const "+name+" = impl."+name+"({"];
  const add=(key:string,sig:string,text:string)=>{
    need(!r.methods.has(memberName(key)),"duplicate operation");
    r.methods.set(key,sig);code.push(indent(text+","));
  };
  for(let i=0;i<row.length;){
    const end=itemEnd(row,attributes(row,i).end),d=declaration(row.slice(i,end));
    const body=d.row.slice(d.start),a:Capture={field,name,ty};
    need(d.vis==="pub"&&d.attrs.every(x=>shape(x,"inline")),"public word operation");
    if(shape(body,"const @key:@name=@name{@field:0};",a)){
      add(a.key,"readonly "+a.key+": "+name,"get "+a.key+"(): "+name+" { return { "+field+": 0n } }");
    }else if(shape(body,"fn @fn(@arg:@ty)->Self{Self{@field:@arg}}",a)){
      const params="("+typeName(a.arg)+": "+ty+"): "+name;
      add(a.fn,JSON.stringify(a.fn)+params,a.fn+params+" { return { "+field+": "+a.arg+" } }");
    }else if(shape(body,"fn @fn(self)->@ty{self.@field}",a)){
      add(a.fn,a.fn+"(self: "+name+"): "+ty,a.fn+"(self): "+ty+" { return self."+field+" }");
    }else if(shape(body,"fn @fn(self,@other:Self)->Self{Self{@field:self.@field.wrapping_add(@other.@field)}}",a)){
      distinct([a.other,ty,"self"]);
      const tail=", "+a.other+": "+name+"): "+name;
      add(a.fn,a.fn+"(self: "+name+tail,a.fn+"(self"+tail+" { return { "+field+": new "+ty+
        "(self."+field+").wrapping_add("+a.other+"."+field+") } }");
    }else{
      requireShape(body,"fn @fn(self)->@target{@target{@slot:self.@field as u64}}",a);
      const t=m.records.get(a.target);
      need(t?.ty==="u64"&&t.field===a.slot&&ty==="u128","narrower word");
      add(a.fn,a.fn+"(self: "+name+"): "+a.target,a.fn+"(self): "+a.target+" { return { "+t.field+": u64.cast(self."+field+") } }");
    }
    i=end;
  }
  need(r.methods.size,"empty word implementation");
  code[code.length-1]=code.at(-1)!.slice(0,-1);
  return [...code,"})"];
}
function trait(row:Row,m:Model,r:RecordModel){
  const {name,field,ty}=r,a:Capture={name,field,ty,hash:m.assoc};
  const bit="BitXorAssign_for"+name,from="FromStableHash_for"+name,hash="Hash_for"+name;
  if(shape(row,"impl BitXorAssign<@ty> for @name{#[inline]fn bitxor_assign(&mut self,@rhs:@ty){self.@field^=@rhs;}}",a)){
    m.traits.push("declare "+bit+": { bitxor_assign(self: "+name+", rhs: "+ty+"): void };");
    return ["impl."+bit+" = {","    bitxor_assign(self, "+typeName(a.rhs)+": "+ty+") { self."+field+" ^= "+a.rhs+" }","}"];
  }
  if(row[1]==="FromStableHash"){
    const short=ty==="u64";
    requireShape(row,"impl FromStableHash for @name{type Hash=@hash;#[inline]fn from(@hash([@lo,"+
      (short?"_":"@hi")+"]):Self::Hash)->Self{Self{@field:"+(short?"@lo":"u128::from(@lo)|(u128::from(@hi)<<64)")+"}}}",a);
    distinct([a.lo,...short?[]:[a.hi],"u128"]);
    m.traits.push("declare "+from+": { readonly Hash: typeof SipHasher128Hash; from(value: SipHasher128Hash): "+name+" };");
    const vars=(short?[a.lo]:[a.lo,a.hi]).map((id,i)=>id==="_"+i?id:"_"+i+": "+id).join(", ");
    const value=short?a.lo:"u128.from("+a.lo+") | (u128.from("+a.hi+") << 64n)";
    return ["impl."+from+" = new class {","    Hash = "+m.assoc+";",
      "    from({ "+m.assoc+": { "+vars+" } }: "+m.assoc+"): "+name+" { return { "+field+": "+value+" } }","}"];
  }
  if(row[1]==="fmt"){
    const debug=row[3]==="Debug",kind=debug?"Debug":"LowerHex";
    requireShape(row,"impl fmt::"+kind+" for @name{fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{"+
      (debug?"self.@field.fmt(@f)":"fmt::LowerHex::fmt(&self.@field,@f)")+"}}",a);
    distinct([a.f,"self","fmt","fmt_","word"]);
    const key=kind+"_for"+name;
    m.fmt.push("declare "+key+": (self: "+name+", f: fmt.Formatter) => fmt.Result;");
    return ["impl.fmt."+key+' = function fmt_(self, '+a.f+': fmt.Formatter<"_">): fmt.Result {',
      "    return "+(debug?"word(self."+field+").fmt("+a.f+")":"fmt.LowerHex.fmt(self."+field+", "+a.f+")"),"}"];
  }
  requireShape(row,"impl std::hash::Hash for @name{fn hash<@H:std::hash::Hasher>(&self,@h:&mut @H){"+
    "@h.write_u64(self.@truncate().@get());}}",a);
  distinct([a.H,a.h,"self",...m.records.keys()]);
  const target=[...m.records.values()].find(t=>t.ty==="u64");
  need(target&&r.methods.get(a.truncate)===a.truncate+"(self: "+name+"): "+target.name&&
    target.methods.get(a.get)===a.get+"(self: "+target.name+"): u64","word hasher input");
  m.hash.push("declare "+hash+": { hash<H extends std.hash.Hasher>(self: "+name+", h: H): void };");
  return ["impl.std.hash."+hash+" = {","    hash<"+a.H+" extends std.hash.Hasher>(self: "+name+", "+a.h+": "+a.H+") {",
    "        "+a.h+".write_u64("+target.name+"."+a.get+"("+name+"."+a.truncate+"(self)))","    }","}"];
}

export function wordRecords(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["struct","impl","FromStableHash","BitXorAssign","LowerHex","u64","u128"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan)return;
  const ctx=resolve.recordIndex(),s=ctx.scope,module=basename(s.file,".rs");
  const m:Model={records:new Map(),fmt:[],hash:[],traits:[],assoc:""};
  const uses=plan.groups.flat();
  if(uses.length!==4)return;
  distinct(uses.map(u=>u.local));
  for(const u of uses){
    const n=typeName(u.local),b=s.find([n]),path=u.path.join("::");
    need(!u.glob&&b&&sameBinding(s.find(u.path),b),"verified word import "+path);
    if(path==="rustc_stable_hash::SipHasher128Hash"){
      dependency(s,n,"rustc_stable_hash::sip128","pub struct SipHasher128Hash(pub [u64;2]);");
      m.assoc=n;
    }else if(path==="rustc_stable_hash::FromStableHash"&&n==="FromStableHash"){
      dependency(s,n,"rustc_stable_hash::stable_hasher","pub trait FromStableHash:Sized{type Hash;fn from(hash:Self::Hash)->Self;}");
    }else need(path==="std::fmt"&&n==="fmt"&&b.external==="alloc::fmt"||
      path==="std::ops::BitXorAssign"&&n==="BitXorAssign"&&b.external==="core::ops::bit::BitXorAssign","word imports");
  }
  need(m.assoc&&s.primitive("u64")&&s.primitive("u128"),"word widths");
  for(const name of ["Debug","LowerHex","Formatter","Result"])
    need(s.find(["fmt",name])?.external==="core::fmt::"+name,"standard formatting "+name);
  for(const name of ["Hash","Hasher"])
    need(s.find(["std","hash",name])?.external==="core::hash::"+name,"standard hashing "+name);
  const text=new Map<number,Row>(),types=new Set<string>();
  for(const {kind,d,at} of plan.items){
    if(kind!=="struct")continue;
    const row=d.row.slice(d.start),name=typeName(row[1]);
    need(d.vis==="pub"&&row[2]==="{"&&row.at(-1)==="}","word record");
    const fields=recordFields(row.slice(3,-1)),[v]=fields.values(),ty=v?.type.join("");
    need(fields.size===1&&v&&!v.vis&&!v.initial&&(ty==="u64"||ty==="u128")&&!types.has(ty),"single unsigned field");
    need(!m.records.has(name),"duplicate word type");
    types.add(ty);
    const used=new Set<string>();
    const comments=d.attrs.map(a=>{
      need(a[0]==="derive"&&a[1]==="(","word derive");
      for(const [key,...rest] of parts(a.slice(2,-1))){
        need(!rest.length&&!used.has(key)&&s.prelude(key)&&
          ["Copy","Clone","Eq","PartialEq","PartialOrd","Ord","Default","Hash"].includes(key),"word trait "+key);
        used.add(key);
      }
      return attributeComment(["#","[",...a,"]"]);
    });
    need(used.has("Copy")&&used.has("Clone"),"copyable word");
    m.records.set(name,{name,ty,field:v.name,methods:new Map()});
    text.set(at,[...comments,"export type "+name+" = { "+v.name+": "+ty+", }"]);
  }
  distinct([...m.records.keys(),m.assoc,"word","impl","std","u64","u128","fmt"]);
  // Method bodies may refer to a later inherent impl. Resolve that pass
  // first while still emitting every impl in original declaration order.
  const seen=new Set<string>();
  for(const pass of [true,false])for(const {kind,d,at} of plan.items){
    if(kind!=="impl")continue;
    const row=d.row,open=row.indexOf("{"),inherentImpl=open===2;
    if(pass!==inherentImpl)continue;
    const name=row[open-1],r=m.records.get(name),key=name+"::"+row[1]+(row[1]==="fmt"?row[3]:"");
    need(r&&!seen.has(key)&&row[0]==="impl","unique word implementation "+name);
    seen.add(key);
    text.set(at,pass?inherent(row.slice(open+1,-1),m,r):trait(row,m,r));
  }
  need(types.size===2&&m.traits.length&&m.hash.length&&m.fmt.length&&[...m.records.values()].every(r=>r.methods.size),"complete word records");
  ctx.provide(s,"api",api(module,m));
  return ['import { fmt, SipHasher128Hash as '+m.assoc+', u64, u128, std, impl, word } from "./'+module+'.api"',"",
    ...plan.items.flatMap(({at})=>[...plan.notes(at+1),...text.get(at)!,""]),...plan.notes(Infinity),"export { impl }",""].join("\n");
}
