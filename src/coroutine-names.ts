import {inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {extension} from "./place-extension";
import {arms} from "./query-patterns";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Read the associated constants referenced by a static name lookup in an
// extension trait. Validate the macro, impl target and both source imports.
export function coroutineNames(ctx:RecordIndex,trait:string,method:string,abi:string){
  const s=ctx.scope;
  const sty=definition(s,trait,"trait","rustc_middle::ty::sty");
  definition(sty,"ty::CoroutineArgs","struct","rustc_type_ir::ty_kind::closure");
  extension(sty,"extension");
  const idx=definition(sty,"VariantIdx","struct","rustc_abi::layout");
  need(s.find(["VariantIdx"])?.owner===idx&&sty.find(["VariantIdx"])?.indexType&&
    sty.find(["Cow"])?.owner.id==="alloc::borrow"&&sty.primitive("str")&&sty.primitive("usize")&&sty.prelude("format"),
    "variant name dependencies");
  signature(sty,"use std::borrow::Cow;");
  const seq=sty.source().tokens.filter(x=>!x.startsWith("//"));
  const start=seq.indexOf(trait)-6,end=itemEnd(seq,seq.indexOf("impl",start));
  const {body}=read(seq.slice(start,end),"#[extension(pub trait "+trait+"<'tcx>)] impl<'tcx> ty::CoroutineArgs<TyCtxt<'tcx>>@@body");
  const defs=Array.from(members(body,0)),all=new Map<string,{kind:string;value:string;row:Row}>();
  for(const d of defs){
    if(d.row[d.start]!=="const")continue;
    const row=d.row.slice(d.start);
    if(!["usize","&"].includes(row[3]))continue;
    const c=read(row,"const @name:"+(row[3]==="usize"?"usize":"&'static str")+"=@@value;");
    const kind=row[3]==="usize"?"usize":"str",value=c.value[0];
    need(kind==="usize"?/^(0|[1-9]\d*)$/.test(value):stringToken(value)!==undefined,"name constant");
    need(!all.has(c.name[0]),"duplicate name constant");
    all.set(typeName(c.name[0]),{kind,value,row});
  }
  const d=defs.find(d=>d.row[d.start]==="fn"&&d.row[d.start+1]===method);
  need(d,"variant name lookup");
  const head=read(d.row,"fn "+method+"(@id:VariantIdx)->Cow<'static,str>{match @id.as_usize()@@body}");
  const id=typeName(head.id[0]);
  const cases=arms(inside(head.body)),used=new Set<string>(),seen=new Set<number>();
  const reference=(k:string,kind:string)=>{
    const field=all.get(k);
    need(field?.kind===kind,"name constant "+k);
    used.add(k);
    return field.value;
  };
  const rules=cases.map(({patterns,body},i)=>{
    need(patterns.length===1,"single variant index");
    if(i===cases.length-1){
      read(patterns[0],"_");
      const a=read(body,"Cow::from(format!(@@fmt,"+id+".as_usize()-Self::@base))");
      const base=Number(reference(a.base[0],"usize")),format=stringToken(a.fmt[0]);
      need(base===seen.size&&Array.from(seen).every(k=>k<base)&&format&&/^[^{}]*\{\}[^{}]*$/.test(format),"consecutive reserved indices");
      return `            default: return Cow.from(format(${JSON.stringify(format)}, VariantIdx.as_usize(${id}) - Self.${a.base[0]}))`;
    }
    const key=read(patterns[0],"Self::@key").key[0],value=read(body,"Cow::from(Self::@value)").value[0];
    const n=Number(reference(key,"usize"));
    need(!seen.has(n),"distinct indices");seen.add(n);
    reference(value,"str");
    return `            case Self.${key}: return Cow.from(Self.${value})`;
  });
  const constants=[...all].filter(([k])=>used.has(k));
  const rs=["use std::borrow::Cow; use rustc_abi::VariantIdx;",...constants.map(([,c])=>c.row.join(" ")),d.row.join(" ")].join("\n");
  const code=`import {Cow, VariantIdx, usize, str, format} from "${ctx.relative(sty,"index")}"
export namespace Self {
${constants.map(([k,c])=>"    export const "+k+": "+c.kind+" = "+(c.kind==="str"?JSON.stringify(stringToken(c.value)):c.value)+";").join("\n")}
    export function ${method}(${id}: VariantIdx): Cow<str> {
        switch (VariantIdx.as_usize(${id})) {
${rules.join("\n")}
        }
    }
}
`;
  checkSimilarity(sty.id+"::"+method,rs,code);
  ctx.provide(sty,"index",`export {Cow, type usize, type str} from "@rc2ts/compat"
export type VariantIdx = import("${abi}").VariantIdx
export const VariantIdx = { as_usize(value: VariantIdx) { return value } }
export function format(pattern: string, value: number) { return pattern.replace("{}", String(value)) }
`);
  return ctx.provide(sty,"names",code);
}
