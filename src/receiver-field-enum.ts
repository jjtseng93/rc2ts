// A match on a generic enum reached through a field must see the same
// discriminant as a direct match. Carry every variant, even ignored data.
import type {Portion,ReceiverGraph} from "./receiver-contract";
import {indexedVector} from "./collection-types";
import {parametersAt,type Row} from "./item-syntax";
import {variants,memberName} from "./record-fields";
import {variantTypes} from "./variant-map";
import type {RecordBinding} from "./record-index";
import {id,type Operation} from "./receiver-inputs";
import {bind,decl,formals,region,resolve,types} from "./receiver-types";
import {indent} from "./record-code";
import {metadataAttribute} from "./item-attributes";

export function fieldEnum(g:ReceiverGraph,p:Portion,b:RecordBinding,ops:Map<string,Operation>){
  const item=decl(b),{params,end}=formals(b),s=b.owner;
  if(item.vis!=="pub"||item.row[end]!=="{"||item.attrs.some(a=>a[0]!=="derive"&&!metadataAttribute(a)))
    throw SyntaxError("expected a public field enum");
  const choices=variants(item.row.slice(end+1,-1)),scope=bind(params);
  g.roots.set(id(b),b);
  g.fieldTags.set(id(b),choices);
  p.compat.add("Cases");
  function field(row:Row):string{
    const head=row[0],t=parametersAt(row,1);
    if(t.end!==row.length)throw SyntaxError("invalid field type");
    if(t.params.length){
      const binding=s.find([head]);
      const number=/^(?:core|std)::num::(?:nonzero::)?NonZero$/.test(binding?.external??"");
      if(number&&t.params.length===1&&/^(?:u8|u16|u32|u64|usize)$/.test(t.params[0].join(""))||
         binding&&t.params.length===2&&indexedVector(binding)){
        const name=number?"NonZero":"IndexVec";
        p.compat.add(name);
        return name+types(t.params.map(field));
      }
    }
    return g.text(p,resolve(s,row,scope));
  }
  if(s.find([b.name+"Data"]))throw SyntaxError("conflicting field payload name");
  const key=b.name+"Data"+types(params.map(region)),lines=variantTypes(key,"Cases",choices,field);
  const signatures=[...ops.values()];
  const source=[item.row.join(" "),...signatures.map(op=>op.fn.signature)];
  lines.unshift("export enum "+b.name+" { "+[...choices.keys()].map(memberName).join(", ")+" }");
  lines[lines.length-1]="}, typeof "+b.name+"> & {";
  for(const op of signatures)lines.push(indent(g.operation(p,op)));
  lines.push("};");
  p.add(b,source.join("\n"),lines.join("\n"));
}
