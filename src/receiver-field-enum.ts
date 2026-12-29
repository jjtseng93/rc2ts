// A match on a generic enum reached through a field must see the same
// discriminant as a direct match. Carry every variant, even ignored data.
import type {Portion,ReceiverGraph} from "./receiver-contract";
import {indexedVector} from "./collection-types";
import {parametersAt,type Row} from "./item-syntax";
import {variants,memberName,recordFields} from "./record-fields";
import {variantTypes} from "./variant-map";
import type {RecordBinding} from "./record-index";
import {id,implementations,type Operation} from "./receiver-inputs";
import {bind,decl,formals,region,resolve,types,members,method} from "./receiver-types";
import {indent} from "./record-code";
import {metadataAttribute} from "./item-attributes";

// Generic payloads can carry nested collections indexed by a separate
// field parameter. Project all their variants, including ignored slots.
export function indexedCases(b:RecordBinding){
  const {row}=decl(b),{end}=formals(b);
  if(row[end]!=="{")return false;
  for(const v of variants(row.slice(end+1,-1)).values()){
    if(v.fields)for(const {type} of v.fields.values()){
      const owner=type[1]==="<"&&b.owner.find([type[0]]);
      if(owner&&indexedVector(owner))return true;
    }
  }
  return false;
}

export function fieldEnum(g:ReceiverGraph,p:Portion,b:RecordBinding,ops:Map<string,Operation>){
  const item=decl(b),{params,end}=formals(b),s=b.owner;
  if(item.vis!=="pub"||item.row[end]!=="{"||item.attrs.some(a=>a[0]!=="derive"&&!metadataAttribute(a)))
    throw SyntaxError("expected a public field enum");
  const choices=variants(item.row.slice(end+1,-1)),scope=bind(params);
  g.roots.set(id(b),b);
  g.fieldTags.set(id(b),choices);
  p.compat.add("Cases");
  function field(row:Row):string{
    if(row.length===1&&row[0]==="u128"&&s.primitive("u128")){p.compat.add("u128");return "u128";}
    const head=row[0],t=parametersAt(row,1);
    if(t.end!==row.length)throw SyntaxError("invalid field type");
    if(t.params.length){
      const binding=s.find([head]);
      if(t.params.length===1&&/^(?:std|core)::range::RangeInclusive$/.test(binding?.external??"")){
        p.compat.add("RangeInclusive");
        return "RangeInclusive"+types(t.params.map(field));
      }
      if(binding&&binding.owner===s&&!g.roots.has(id(binding))){
        if(binding.kind==="enum")fieldEnum(g,p,binding,new Map());
        else if(binding.kind==="struct"){
          const entry=decl(binding),gdef=formals(binding);
          if(entry.vis!=="pub"||entry.row[gdef.end]!=="{"||gdef.params.length!==t.params.length)
            throw SyntaxError("invalid indexed element "+head);
          const local=bind(gdef.params);
          const members=recordFields(entry.row.slice(gdef.end+1,-1)),ts:Row=[],rs:Row=[];
          g.roots.set(id(binding),binding);
          for(const [key,m] of members)if(m.vis==="pub"){
            if(m.initial)throw SyntaxError("unexpected field initializer");
            const args=parametersAt(m.type,1),item=s.find([m.type[0]]);
            let text:string;
            if(item&&args.params.length===2&&args.end===m.type.length&&indexedVector(item)){
              p.compat.add("IndexVec");
              text="IndexVec"+types(args.params.map(r=>g.text(p,resolve(s,r,local))));
            }else text=g.text(p,resolve(s,m.type,local));
            ts.push("    "+memberName(key)+": "+text+";");
            rs.push("pub "+key+": "+m.type.join(" ")+",");
          }
          p.add(binding,[entry.row.slice(0,gdef.end+1).join(" "),...rs,"}"].join(" "),
            ["export interface "+head+types(gdef.params.map(region))+" {",...ts,"}"].join("\n"));
        }
      }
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
  const tag=[...choices.values()].some(v=>v.fields?.has("tag"))?"kind":"tag";
  // A named variant payload can share a Rust method's name. Keep both
  // properties usable instead of intersecting a value with a function.
  for(const v of choices.values())if(v.fields)for(const f of v.fields.values())if(ops.has(f.name)){
    const key=f.name+"_";
    if(ops.has(key)||v.fields.has(key))throw SyntaxError("receiver field collision "+key);
    f.name=key;
  }
  const key=b.name+"Data"+types(params.map(region)),lines=variantTypes(key,"Cases",choices,field,undefined,tag);
  const signatures=[...ops.values()];
  const source=[item.row.join(" "),...signatures.map(op=>op.fn.signature)];
  lines.unshift("export enum "+b.name+" { "+[...choices.keys()].map(memberName).join(", ")+" }");
  const iterators:string[]=[];
  if(s.prelude("ExactSizeIterator")&&s.primitive("usize")){
    for(const impl of implementations(b)){
      if(impl.trait.length||impl.params.some((r,i)=>r.join("")!==params[i].join("")))continue;
      for(const d of members(impl.row,impl.open)){
        if(d.vis!=="pub"||!d.row.includes("ExactSizeIterator")||d.attrs.some(a=>!metadataAttribute(a)))continue;
        const fn=method(d);
        if(!fn||fn.receiver!=="shared"||fn.params.length||fn.predicates.length||fn.generics.length||
           fn.result.join("")!=="implExactSizeIterator<Item=usize>")continue;
        source.push(fn.signature);
        p.compat.add("ExactSizeIterator");
        p.compat.add("usize");
        iterators.push(indent(memberName(fn.name)+"(): ExactSizeIterator<usize>;"));
      }
    }
  }
  lines[lines.length-1]="}, typeof "+b.name+(tag==="tag"?"":', "kind"')+">"+(signatures.length||iterators.length?" & {":";");
  for(const op of signatures)lines.push(indent(g.operation(p,op)));
  if(signatures.length||iterators.length)lines.push(...iterators,"};");
  p.add(b,source.join("\n"),lines.join("\n"));
}
