// Rust tuple records are mutable arrays when their fields are public. Validate
// both the layout declaration and its associated size in the owning module.
import {read,bind} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function fixedWord(ctx:RecordIndex,b:RecordBinding,size:string){
  const {owner,name}=b,{items,implementations}=owner.source();
  const d=items.get(name),impls=implementations.filter(i=>bind(i.row.slice(0,i.row.indexOf("{")),"impl @word",{word:[name]}));
  need(d&&b.kind==="struct"&&impls.length===1&&owner.primitive("u64")&&owner.primitive("usize"),"fixed integer");
  read(d.row,"pub struct @word(pub u64);",{word:[name]});
  const a=impls[0];
  read(a.row,"impl @word{pub const @size:usize=8;}",{word:[name],size:[size]});
  const ts=`export type ${typeName(name)} = [bigint]
export namespace ${name} {
    export const ${typeName(size)} = 8n
}
`;
  checkSimilarity(owner.id+"::"+name,[...d.row,...a.row].join(" "),ts);
  ctx.provide(owner,"fixed",ts);
  return ctx.relative(owner,"fixed");
}

export function requiredWrites(trait:RecordBinding){
  const data=trait.owner.source().items.get(trait.name);
  need(data&&trait.kind==="trait","writer trait");
  const d=read(data.row,"pub trait @name @@body",{name:[trait.name]});
  const rows=d.body.slice(1,-1),methods=new Map<string,string>();
  for(let i=0;i<rows.length;){
    const end=itemEnd(rows,i);need(end>i,"writer method");
    const part=rows.slice(i,end);i=end;
    if(part.at(-1)!==";"||part[0]==="const"&&part.includes("="))continue;
    const p=bind(part,"fn @name(&mut self,@v:@word);")??read(part,"fn @name(&mut self,@s:&[u8]);");
    const m=typeName(p.name[0]),kind=p.word?.[0]??"bytes";
    need(!methods.has(m)&&(kind==="bytes"||trait.owner.primitive(kind)),"unique required writer");
    methods.set(m,kind);
  }
  return methods;
}

export type LebMethod={name:string;kind:string;writer:string};

// Separate callable slots for the two distinct macro bodies. Native can
// then specialize calls to the actual translated codec, including at
// call sites that use both signed and unsigned methods.
export function encoderApi(self:string,local:string,path:string,max:string,leb:LebMethod[],methods:Map<string,string>){
  const fields:Row=[],delegates:Row=[],slots:Row=[],install:Row=[];
  for(const [name,kind] of methods){
    const t=kind==="bytes"?"Bytes":"bigint";
    fields.push("    declare "+name+": (self: "+self+", value: "+t+") => void");
    delegates.push(`    ${name}(this: ${self}, v: ${t}) { Encoder.${name}(this, v) }`);
  }
  for(const {writer,name,kind} of leb){
    const source="leb."+writer;
    slots.push(`    ${writer}: new Slot(${kind.startsWith("u")?source+", null":"null, "+source}),`);
    install.push(`            case "${name}": this.${name} = method; break`);
  }
  return `import { ByteVec, Bytes, usize, type Writer } from "@rc2ts/host"
import type { ${self} } from ${JSON.stringify(local)}
import * as leb from ${JSON.stringify(path)}
export { Word as ty, usize, u128, u64, u32, u16, u8, isize, i128, i64, i32, i16, Bytes, assert_eq as debug_assert_eq } from "@rc2ts/host"

export type Encodable<S,T> = { encode(self: T, e: S): void }
export type ident = ${leb.map(x=>JSON.stringify(x.name)).join(" | ")}
export class Vec<T extends bigint> extends ByteVec {}

class Dictionary {
${fields.join("\n")}
    bind(key: ident, method: (self: ${self}, value: bigint) => void) {
        switch (key) {
${install.join("\n")}
        }
    }
}
export const Encoder = new Dictionary()
export class impl {
${delegates.join("\n")}
}

export class Slot {
    constructor(private u: Writer|null, private i: Writer|null) {}
    invoke(out: Bytes, v: bigint) { return this.u ? this.u(out, v) : this.i!(out, v) }
}
export const leb128 = {
    ${max}: leb.${max},
${slots.join("\n")}
}

type Visit = (buf: Bytes) => bigint
export type FnOnce = Visit | {leb: Visit} | {array: Visit}
export function invoke(visitor: FnOnce, buf: Bytes) {
    const n = typeof visitor === "function" ? visitor(buf) : "leb" in visitor ? visitor.leb(buf) : visitor.array(buf)
    return usize.check(n)
}
`;
}
