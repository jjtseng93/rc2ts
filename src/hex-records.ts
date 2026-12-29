// A record wrapping a pair of unsigned words. Keep the inherent receiver
// table and Display separate, and reuse the provider's conversion to u128.
import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import {sameBinding} from "./input-shapes";
import {shape,type Capture} from "./record-repetitions";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

export function hexRecords(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["pad","as_u128","Display","format","u128","struct"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.length!==3)return;
  const [record,methods,display]=plan.items,n:Capture={};
  if(!shape(record.d.row,`#[derive(Copy,Clone,PartialEq,Eq,Debug,Hash)]
    #[derive(@enc,@dec,@stable)] pub struct @name { @field:@ty, }`,n) ||
    !shape(methods.d.row,`impl @name {
      pub fn @create(@field:@ty)->@name{@name{@field}}
      pub fn @value(self)->u128{self.@field.as_u128()}
      pub fn @hex(self)->String{format!("{:032x}",self.@field.as_u128())}
      pub fn @get(self)->@ty{self.@field}
    }`,n)||
    !shape(display.d.row,`impl fmt::Display for @name {
      fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{@f.pad(&self.@hex())}
    }`,n))return;
  const ctx=resolve.recordIndex(),s=ctx.scope;
  const {ty,name,field,create,value,hex,get,f}=n;
  const uses=plan.groups.flat(),path=uses.at(-1);
  const derives=[n.dec,n.enc,n.stable];
  need(uses.length===5&&uses.every(u=>!u.vis&&!u.glob&&u.local===u.path.at(-1))&&
    uses[0].path.join("::")==="std::fmt"&&derives.join()==="Decodable_NoContext,Encodable_NoContext,StableHash"&&
    s.primitive("u128")&&s.prelude("String")&&s.prelude("format"),"hex record imports");
  distinct([name,ty,field,"impl","u128","fmt","format",...derives]);
  need(new Set([create,value,hex,get].map(memberName)).size===4,"duplicate hex method");
  distinct([f,"self",name]);
  const specs=derives.map((id,i)=>{
    const u=uses[i+1],info=resolve.deriveType?.(u);
    need(u.path.join("::")==="rustc_macros::"+id&&info?.name===id&&!info.attribute&&
      resolve.isDerive?.(id,[]),"unresolved derive "+id);
    return info.spec;
  });
  const b=path&&s.find(path.path);
  need(new Set(specs).size===1&&path?.local===ty&&b?.name===ty&&b.kind==="struct"&&
    sameBinding(s.find([ty]),b)&&b.owner.local&&b.owner.id.startsWith(s.id.split("::")[0]+"::"),"word pair binding");
  signature(b.owner,"pub struct "+ty+"(u64,u64);");
  const provider=ctx.load(b.owner);
  signature(b.owner,"pub(crate) fn as_u128(self) -> u128");
  need(provider&&ctx.recordExport?.(b.owner,ty,"export const "+ty+" = impl."+ty+"({")&&
    provider.includes("    as_u128(self): u128 {"),"word pair conversion");
  ctx.link(b.owner);
  const dep=JSON.stringify(ctx.relative(b.owner)),own=ctx.relative(s),imports=derives.join(", ");
  ctx.provide(s,"api",`import type { ${name} } from "${own}";
import { ${ty} } from ${dep};
import type { U128 as u128, enums } from "@rc2ts/host";
export { type U128 as u128, format_unsigned_hex as format } from "@rc2ts/host";
export type { ${imports} } from ${JSON.stringify(specs[0])};
export namespace fmt {
    export type Formatter = enums.fmt.Formatter;
    export type Result = enums.fmt.Result;
}
class Formats {
    declare Display_for_${name}: { fmt(self: ${name}, ${f}: fmt.Formatter): fmt.Result };
}
export namespace impl {
    export type ${name} = {
        ${JSON.stringify(create)}(${field}: ${ty}): Readonly<import("${own}").${name}>;
        ${value}(self: import("${own}").${name}): u128;
        ${hex}(self: import("${own}").${name}): string;
        ${get}(self: import("${own}").${name}): ${ty};
    };
}
class Table {
    readonly fmt = new Formats();
    as_u128(value: ${ty}) { return ${ty}.as_u128(value); }
}
export const impl = new Table();
`);
  const out=[...plan.notes(record.at),
    `import { fmt, format, u128, impl, ${imports} } from "${ctx.relative(s,"api")}"`,
    `import { ${ty} } from ${dep}`,"",
    ...record.d.attrs.map(a=>attributeComment(["#","[",...a,"]"])),
    `export interface ${name} {
    ${field}: ${ty},
}`,"",...plan.notes(methods.at+1),`export const ${name}: impl.${name} = {`];
  const m=methods.d.row;
  for(const [method,code] of [
    [create,`${create}(${field}: ${ty}): ${name} {
    return { ${field} }
},`],
    [value,`${value}(self): u128 {
    return impl.as_u128(self.${field})
},`],
    [hex,`${hex}(self): string {
    return format("{:032x}", ${name}.${value}(self))
},`],
    [get,`${get}(self): ${ty} {
    return self.${field}
},`]
  ])out.push(...plan.notes(methods.at+m.indexOf(method)+1).map(indent),indent(code));
  out.push("}","",...plan.notes(Infinity),`impl.fmt.Display_for_${name} = {
    fmt(self, ${f}: fmt.Formatter): fmt.Result {
        return ${f}.pad(${name}.${hex}(self))
    }
}`);
  return out.join("\n")+"\n";
}
