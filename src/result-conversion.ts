// Project the one constructed variant from the declaration in its own
// module. The other alternatives remain unconstructible imported values.
import type {Entry} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl} from "./receiver-types";
import {typeName,variants,type Variant} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

export function outerConversion(ctx:RecordIndex,wrap:Entry,repack:Entry,values:Map<string,Variant>,inner:string,
  result:string,seen:Set<string>,imports:Row,notes:(at:number)=>Row){
  const a=shape(wrap.d.row,`impl From<@input> for ${inner} {
    fn from(@arg:@input)->${inner}{${inner}::@error(@arg)}
  }`);
  need(a&&seen.has(a.input)&&typeName(a.arg)===a.arg&&a.arg!==inner&&values.size===2&&
    shape(values.get(a.error)?.tuple?.[0]??[],a.input),"inner error conversion");
  const b=shape(repack.d.row,`impl<'@l> From<${inner}> for @outer<'@l>{
    fn from(@arg:${inner})->@outer<'@l>{
      match @arg{
        ${inner}::${a.error}(@v)=>@outer::@ctor(${inner}::${a.error}(@v)),
        ${inner}::@unit=>@outer::@ctor(${inner}::@unit),
      }
    }
  }`);
  need(b&&seen.has(b.outer)&&values.has(b.unit)&&!values.get(b.unit)?.fields&&!values.get(b.unit)?.tuple&&
    typeName(b.arg)===b.arg&&![inner,b.outer].includes(b.arg),"exhaustive rewrapping");
  const {scope}=ctx,outer=scope.find([b.outer]),alias=scope.find([result]),local=scope.find([inner]);
  need(local?.owner===scope&&local.kind==="enum"&&outer?.kind==="enum"&&outer.owner===scope.parent?.()&&
    alias?.kind==="type"&&alias.owner===outer.owner&&sameBinding(outer.owner.find([inner]),local)&&
    seen.has(result)&&outer.owner.prelude("Option")&&outer.owner.prelude("Result"),"outer result types");
  const {row:r,start}=decl(outer),pos=r.indexOf("{"),d=decl(alias);
  need(shape(r.slice(start,pos),"enum "+b.outer+"<'@l>")&&
    shape(d.row.slice(d.start),"type "+result+"<'@l,@t> = Result<Option<@t>,"+b.outer+"<'@l>>;"),"optional result alias");
  const all=variants(r.slice(pos+1,-1)),v=all.get(b.ctor);
  need(v?.tuple?.length===1&&shape(v.tuple[0],inner),"payload in the outer enum");
  const tag=[...all.keys()].indexOf(b.ctor),other=Array.from(all.keys(),(_,i)=>i).filter(i=>i!==tag);
  const source=ctx.relative(scope),id=b.outer;
  const spec=ctx.provide(outer.owner,id+".payload",[
    'import type { '+inner+' } from "'+source+'";',
    'import { Variant, Result, Option } from "@rc2ts/compat";',
    'declare const opaque: unique symbol;',
    'export const '+id+' = { '+b.ctor+'(nested: '+inner+') { return { tag: '+tag+', nested } as const; } } as const;',
    'export type '+id+' = Variant<typeof '+id+'> | { readonly tag: '+other.join("|")+'; readonly [opaque]: never };',
    'export type '+result+'<T> = Result<Option<T>, '+id+'>;',""
  ].join("\n"));
  imports.push('import { '+id+', '+result+' } from "'+spec+'";');
  const unit=inner+"."+b.unit,ctor=id+"."+b.ctor;
  return [...notes(wrap.at+wrap.d.row.length),"export class From"+a.input+"For"+inner+" {",
    "    static from("+a.arg+": "+a.input+"): "+inner+" {",
    "        return "+inner+"."+a.error+"("+a.arg+");","    }","}","",
    ...notes(repack.at+repack.d.row.length),"export class From"+inner+"For"+id+" {",
    "    static from("+b.arg+": "+inner+"): "+id+" {",
    "        return "+b.arg+".tag === "+unit+".tag","            ? "+ctor+"("+unit+")",
    "            : "+ctor+"("+inner+"."+a.error+"("+b.arg+".cause));","    }","}",""];
}
