import { groupEnd, itemEnd, rustTokens, tsName } from "./rust";
import { integerText } from "./package-constants";
import { checkSimilarity, similarity } from "./similarity";

type IndexType={name:string;max:string;constants:Map<string,string>;source:string};
const field="private_use_as_methods_instead";
const safe=(name:string)=>/^[A-Za-z_]\w*$/.test(name) && tsName(name)===name &&
  !["Self","assert","u32","usize","u16"].includes(name);

export type IndexConstant={source:string; expr:string; literal?:string};

// Collect only direct members of a non-generic inherent impl. A method body
// or trait impl may use the same names without defining an associated constant.
export function indexConstants(tokens:string[],start:number) {
  const name=tokens[start+1], result=new Map<string,IndexConstant>();
  if (tokens[start]!=="impl" || tokens[start+2]!=="{") return result;
  const end=groupEnd(tokens,start+2)-1;
  for (let pos=start+3;pos<end;) {
    if (tokens[pos]==="#" && tokens[pos+1]==="[") { pos=groupEnd(tokens,pos+1); continue; }
    const next=itemEnd(tokens,pos);
    if (next<=pos || next>end) break;
    const id=tokens[pos+2],member=tokens[pos+8];
    if (tokens[pos]==="pub" && tokens[pos+1]==="const" && safe(id) &&
        !["ZERO","MAX","MAX_AS_U32","__proto__"].includes(id) && tokens[pos+3]===":" &&
        [name,"Self"].includes(tokens[pos+4]) && tokens[pos+5]==="=" &&
        [name,"Self"].includes(tokens[pos+6]) && tokens[pos+7]==="::" && tokens[next-1]===";") {
      const source=tokens.slice(pos,next).join(" ");
      if (next===pos+10 && ["ZERO","MAX"].includes(member)) result.set(id,{source,expr:member});
      if (next===pos+13 && member==="from_u32" && tokens[pos+9]==="(" && tokens[pos+11]===")") {
        const literal=integerText(tokens[pos+10],"u32");
        if (literal!==undefined) result.set(id,{source,expr:"from_u32("+literal+")",literal});
      }
    }
    pos=next;
  }
  return result;
}

// Only lower the verified storage and first inherent impl. A macro with
// the same spelling but different bounds or conversion semantics must fail.
export function indexType(name:string,expansion?:{origin:string;tokens:string[]},privateItem=false):IndexType|undefined {
  if (!safe(name) || expansion?.origin!=="rustc_index_macros::newtype_index") return;
  const t=expansion.tokens, start=t.indexOf("struct"), impl=t.indexOf("impl");
  if (start<1 || t[start-1]!== (privateItem?"]":"pub") || t[start+1]!==name || t[start+2]!=="{" ||
      impl<start || t[impl+1]!==name || t[impl+2]!=="{") return;
  const after=groupEnd(t,start+2), end=groupEnd(t,impl+2);
  if(privateItem&&after!==impl)return;
  const max=t[impl+(privateItem?8:9)];
  if (!max || integerText(max,"u32")!==max) return;
  const storage=t.slice(start+3,after-1).join(" ");
  if (!storage.includes(field+" : u32 ,") ||
      !storage.includes(field+" : pattern_type ! ( u32 is 0 .. = "+max+" ) ,")) return;
  const constants=new Map<string,string>();
  for (let i=after;i<impl;i+=13) {
    const id=t[i+2], value=t[i+10];
    if (!safe(id) || id===name || constants.has(id) || integerText(value,"u32")!==value ||
        Number(value.replaceAll("_",""))>Number(max.replaceAll("_","")) ||
        t.slice(i,i+13).join(" ")!==`pub const ${id} : ${name} = ${name} :: from_u32 ( ${value} ) ;`) return;
    constants.set(id,value);
  }
  const expected=rustTokens(`impl ${name} {
    pub const MAX_AS_U32:u32=${max};
    pub const MAX:Self=Self::from_u32(${max});
    pub const ZERO:Self=Self::from_u32(0);
    #[inline] pub const fn from_usize(value:usize)->Self {
      assert!(value <= (${max} as usize)); unsafe { Self::from_u32_unchecked(value as u32) }
    }
    #[inline] pub const fn from_u32(value:u32)->Self {
      assert!(value <= ${max}); unsafe { Self::from_u32_unchecked(value) }
    }
    #[inline] pub const fn from_u16(value:u16)->Self {
      let value=value as u32; assert!(value <= ${max}); unsafe { Self::from_u32_unchecked(value) }
    }
    #[inline] pub const unsafe fn from_u32_unchecked(value:u32)->Self {
      Self { ${field}:unsafe { std::mem::transmute(value) } }
    }
    #[inline] pub const fn index(self)->usize { self.as_usize() }
    #[inline] pub const fn as_u32(self)->u32 { unsafe { std::mem::transmute(self.${field}) } }
    #[inline] pub const fn as_usize(self)->usize { self.as_u32() as usize }
  }`);
  if (t.slice(impl,end).join(" ")!==(privateItem?expected.filter(x=>x!=="pub"):expected).join(" ")) return;
  return {name,max,constants,source:t.slice(0,end).join(" ")};
}

export function indexBrand(identity:string) {
  return "{ "+field+": "+JSON.stringify(identity.replaceAll("::","/"))+" }";
}

export function indexModule(index:IndexType,identity:string,aliases:Map<string,string>,
                            associated:ReadonlyMap<string,IndexConstant>=new Map()) {
  const {name,max,constants}=index;
  const impls=[...associated.values()].map(({source,literal})=>{
    if (literal!==undefined && Number(literal.replaceAll("_",""))>Number(max.replaceAll("_","")))
      throw new SyntaxError("索引常數超出上限 "+identity);
    return "impl "+name+" { "+source+" }";
  });
  const source=[index.source,...impls,...[...aliases].map(([id,key])=>
    `pub const ${id}: ${name} = ${name}::${key};`)].join("\n");
  function render(local:string) {
    const ty=local==="Self" ? local : name;
    const imports=local==="Self" ? "assert, u16, u32, usize" : "u32, u16, usize, assert";
    const lines=['import { '+imports+' } from "@rc2ts/compat";',""];
    if (local==="Self") lines.push(`export { Self as ${name} };`,`type Self = u32 & ${indexBrand(identity)};`);
    else lines.push(`export type ${name} = u32 & ${indexBrand(identity)};`,`type Self = ${name};`);
    for (const [id,value] of constants) lines.push(`export const ${id}: ${ty} = ${value} as ${ty};`);
    // The namespace object is not populated until initialization ends.
    // Calls from MAX and ZERO must target hoisted local functions.
    // Normalize unsigned results inside from_u32. Initializers then see
    // a number even if other keys use a different range of u32 values.
    lines.push("",`${local==="Self" ? "" : "export "}namespace ${local} {
    export const MAX_AS_U32: u32 = ${max};
    export const MAX: Self = from_u32(${max});
    export const ZERO: Self = from_u32(0);

    export const from_usize = (value: usize): Self => {
        assert(value <= (${max} as usize));
        return ${local}.from_u32_unchecked(value as u32);
    }
    export function from_u32(value: u32): Self {
        assert(value <= ${max});
        return from_u32_unchecked(value) >>> 0 as Self;
    }
    export const from_u16 = (value: u16): Self => {
        value = u16(value) as u32;
        assert(value <= ${max});
        return ${local}.from_u32_unchecked(value);
    }
    export function from_u32_unchecked(value: u32): Self {
        const ${field} = u32(value);
        return ${field} as Self;
    }
    export const index = (self: Self): usize => {
        return as_usize(self);
    }
    export const as_u32 = (self: Self): u32 => {
        const ${field} = self;
        return ${field};
    }
    export const as_usize = (self: Self): usize => {
        return as_u32(self) as usize;
    }
}`);
    for (const [id,{expr}] of associated) {
      lines.push("",(local==="Self" ? "" : "export ")+"namespace "+local+" {",
        `    export const ${id}: ${ty} = ${local}.${expr};`,"}");
    }
    for (const [id,key] of aliases) lines.push(`export const ${id}: ${ty} = ${local}.${key};`);
    return lines.join("\n")+"\n";
  }
  const a=render(name), b=render("Self");
  const ts=similarity(source,a)>=similarity(source,b) ? a : b;
  checkSimilarity(identity,source,ts);
  return {source,ts};
}

// An ordered type is usable for typed vectors and ranges. A private type
// must never become a cross-module index export. Verify the conversion,
// ordering, and step operations of the actual expansion before using them.
export function orderableIndex(name:string,expansion:{origin:string;tokens:string[]},privateItem=true){
  const schema=indexType(name,expansion,privateItem);
  if(!schema)return;
  const all=" "+expansion.tokens.join(" ")+" ";
  const has=(source:string)=>all.includes(" "+rustTokens(source).join(" ")+" ");
  if(!has(`impl rustc_index::Idx for ${name}{
    #[inline] fn new(value:usize)->Self{Self::from_usize(value)}
    #[inline] fn index(self)->usize{self.as_usize()}
  }`)||!has(`impl ::std::cmp::Ord for ${name}{
    #[inline] fn cmp(&self,other:&Self)->std::cmp::Ordering{self.as_u32().cmp(&other.as_u32())}
  }`)||!has(`impl ::std::cmp::PartialOrd for ${name}{
    #[inline] fn partial_cmp(&self,other:&Self)->Option<std::cmp::Ordering>{Some(self.cmp(other))}
  }`)||!has(`impl ::std::cmp::PartialEq for ${name}{
    fn eq(&self,other:&Self)->bool{self.as_u32().eq(&other.as_u32())}
  }`)||!has(`impl ::std::iter::Step for ${name}{
    #[inline] fn steps_between(start:&Self,end:&Self)->(usize,Option<usize>){
      <usize as ::std::iter::Step>::steps_between(&Self::index(*start),&Self::index(*end),)
    }
    #[inline] fn forward_checked(start:Self,u:usize)->Option<Self>{Self::index(start).checked_add(u).map(Self::from_usize)}
    #[inline] fn backward_checked(start:Self,u:usize)->Option<Self>{Self::index(start).checked_sub(u).map(Self::from_usize)}
  `))return;
  const restricted=has(`struct ${name} {
    #[cfg(not(all()))] ${field}:u32,
    #[cfg(all())] ${field}:pattern_type!(u32 is 0..=${schema.max}),
  }`);
  return {name,max:schema.max,restricted};
}
