// Generate the type bridge for Debug over indexed variants. The tuple
// builder comes from the borrowed formatter. The derived enum formatter
// handles only unit cases and named Boolean fields in declaration order.
import {stringToken} from "./record-code";
import type {Variant} from "./record-fields";
import {need} from "./traversal-model";

type Enum={name:string;variants:Map<string,Variant>;derived:boolean};
export type Formats={
  debug:Set<string>;
  record?:Enum;
  index?:{name:string;debug:string};
};
function derived(v:Variant){
  const name=JSON.stringify(v.name),head="        case "+name+": ";
  if(!v.fields)return head+"return f.write_str("+name+");";
  const fields=[...v.fields];
  need(fields.length&&fields.every(([,b])=>b.type.join()==="bool"),"derived bool record");
  const code=fields.map(([key],i)=>JSON.stringify((i?", ":" { ")+key+": ")+" + String(value."+v.name+"."+key+")");
  return head+"return f.write_str("+name+" + "+code.join(" + ")+' + " }");';
}

export function formatApi(stem:string,schema:Formats){
  const {record,index}=schema;
  need(record?.derived&&index,"named and numeric Debug variants");
  const shape=stringToken(index.debug);
  need(shape&&/^[^{}]*\{\}[^{}]*$/.test(shape),"index placeholder");
  const [left,right]=shape.split("{}");
  const names=new Set([...schema.debug,record.name,index.name]);
  return `import type { ${[...names].join(", ")} } from "./${stem}";
import type { ScopedKey, debug_fmt as fmt } from "@rc2ts/collections";
export { type bool, type u32, type u64, type Vec, type Idx, type IndexVec, debug_fmt as fmt } from "@rc2ts/collections";
export type FxIndexMap<K,V> = Map<K,V>;
export type Span = bigint;
export type Option<T> = T | null;
export type Variant<R> = { [K in keyof R]: { tag: K } & (R[K] extends void ? {} : { [P in K]: R[K] }) }[keyof R];
export interface HirId extends ScopedKey, fmt.Debug {}
export interface Formatter extends fmt.Formatter {
    debug_tuple(name: string): { field(n: number): { finish(): fmt.Result } };
}
class Traits {
${[...schema.debug].map(n=>"    declare Debug_for"+n+": (self: "+n+", f: Formatter) => fmt.Result;").join("\n")}
}
export const impl = new Traits();

function derived(f: Formatter, value: ${record.name}): fmt.Result {
    switch (value.tag) {
${[...record.variants.values()].map(derived).join("\n")}
    }
}
export function write(f: Formatter, pattern: string, first?: ${record.name} | ${index.name}, second?: HirId): fmt.Result {
    if (first === undefined) return f.write_str(pattern);
    const start = pattern.indexOf("{");
    if (start > 0) {
        const r = f.write_str(pattern.slice(0, start));
        if (!r.ok) return r;
    }
    const r = typeof first === "number"
        ? f.write_str(${JSON.stringify(left)} + String(first) + ${JSON.stringify(right)})
        : derived(f, first);
    if (!r.ok) return r;
    let i = pattern.indexOf("}", start) + 1;
    if (second !== undefined) {
        const next = pattern.indexOf("{", i);
        if (next > i) {
            const mid = f.write_str(pattern.slice(i, next));
            if (!mid.ok) return mid;
        }
        const last = second.debug(f);
        if (!last.ok) return last;
        i = pattern.indexOf("}", next) + 1;
    }
    return i < pattern.length ? f.write_str(pattern.slice(i)) : r;
}
`;
}
