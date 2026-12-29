// A FromStr table is reversible only when the parser, display rows and
// ALL_VARIANTS all traverse the same nested captures in the same order.
import {ensure} from "./body-inputs";
import {enumStringRows} from "./enum-string-table";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";

function methods(binding:RecordBinding,n:Capture){
  const {owner,name}=binding;
  const sources:Row[]=[];
  for(const [trait,body] of [
    ["Ord","fn cmp(&self,@rhs:&Self)->Ordering { self.@text().cmp(@rhs.@text()) }"],
    ["PartialOrd","fn partial_cmp(&self,@arg:&Self)->Option<Ordering> { Some(self.cmp(@arg)) }"],
    ["PartialEq","fn eq(&self,@other:&Self)->bool { self.cmp(@other)==Ordering::Equal }"],
  ]){
    const matches=owner.source().implementations.filter(d=>d.row[d.start+1]===trait&&d.row[d.start+3]===name);
    ensure(matches.length===1,"expected comparison trait "+trait);
    requireShape(matches[0].row,"impl "+trait+" for @name {"+body+"}",n);
    sources.push(matches[0].row);
  }
  return sources;
}

export function tableSource(b:RecordBinding){
  const {owner,name}=b,n:Capture={name},order=methods(b,n);
  const table=enumStringRows(b,n.text);
  const {rules,arms,field,row}=table;
  ensure(rules.length===1,"expected a single table rule");
  const [{expansion:t}]=rules;
  n.field=field;
  const end=groupEnd(t,3),afterConst=itemEnd(t,4),stop=itemEnd(t,afterConst);
  const view=[...t.slice(0,stop),"}"],parser=t.slice(end);
  requireShape(view,`impl $@e {
    pub const @all: &[Self] = &[$($@e::$@key $({ @field: $@flag })*,)*];
    pub const fn @text(&self) -> &'static str {
      match self { $($@e::$@key $({ @field: $@flag })* => $@label,)* }
    }
  }`,n);
  requireShape(parser,`impl ::core::str::FromStr for $@e {
    type Err = @error;
    fn from_str(@s: &str) -> Result<$@e,Self::Err> {
      match @s { $($@label => Ok($@e::$@key $({ @field: $@flag })*),)* _ => Err(@error::@unknown), }
    }
  }`,n);
  const err=owner.find([n.error]),use=owner.source().uses;
  const decl=err?.owner.source().items.get(n.error);
  const ordering=use.find(u=>shape(u,"use std::cmp::Ordering;")||shape(u,"use core::cmp::Ordering;"));
  const errors=use.find(u=>shape(u,"use crate::@error;",n));
  ensure(ordering&&errors&&err&&decl&&err.kind==="enum"&&err.name===n.error&&err.owner.local&&
    owner.find(["Ordering"])?.external==="core::cmp::Ordering"&&
    owner.find(["","core","str","FromStr"])?.external==="core::str::traits::FromStr"&&
    ["Ord","PartialOrd","PartialEq","Option","Result","Some","Ok","Err"].every(x=>owner.prelude(x)),
    "unverified ordering, parse trait or error source");
  const unknown=variants(decl.row.slice(decl.start+3,-1)).get(n.unknown);
  ensure(unknown&&!unknown.fields&&!unknown.tuple,"unknown parse error");
  const entries=arms.map(({pattern,expr})=>{
    const args=pattern.length>3?", { "+field+": "+pattern[6]+" }":"";
    return "    ["+JSON.stringify(pattern[2])+args+", "+JSON.stringify(stringToken(expr[0]))+"],";
  });
  const {text,all,s,rhs,arg,other,error}=n;
  for(const word of [name,text,all,s,rhs,arg,other,error])typeName(word);
  const reserved=["str","Result","Ordering","Optional","Some","bool","rows","all","Self","cmp","eq","partial_cmp","Object"];
  ensure(!["name","length","prototype","from_str"].includes(all)&&new Set([...reserved,error,name]).size===reserved.length+2&&![s,rhs,arg,other].some(k=>
    reserved.includes(k)||[error,name,"self","v"].includes(k))&&text!=="constructor","table name collision");
  return {n,err,arms,table,order,entries,extra:t.slice(stop,end-1),
    source:[ordering,errors,view,parser,row,...order].flat().join(" ")};
}

export function parseTable(ctx:RecordIndex,b:RecordBinding){
  const plan=tableSource(b),{owner,name}=b,{n,entries,source}=plan;
  const {text,all,s,rhs,arg,other,error}=n;
  const spec=ctx.typeImport(owner,[error]);
  const ts=`import { Ordering, Result, Some, Optional, bool, str } from "@rc2ts/collections";
import { ${error} } from "${spec}";

type Self = ${name};
export class ${name} {
    constructor(readonly row: typeof rows[number]) {}
    static get ${all}() { return all; }
    ${text}() { return this.row.length === 2 ? this.row[1] : this.row[2]; }
    static from_str(${s}: str): Result<${name}, ${error}> {
        for (const v of all) if (v.${text}() === ${s}) return Result.Ok(v);
        return Result.Err(${error}.${n.unknown});
    }
}

const rows = [
${entries.join("\n")}
] as const;
const all: readonly Self[] = rows.map(r => new ${name}(r));

export function cmp(self: Self, ${rhs}: Self): Ordering {
    return str.cmp(self.${text}(), ${rhs}.${text}());
}

export function partial_cmp(self: Self, ${arg}: Self): Optional<Ordering> {
    return Some(cmp(self, ${arg}));
}

export function eq(self: Self, ${other}: Self): bool {
    return cmp(self, ${other}) === Ordering.Equal;
}
`;
  checkSimilarity(owner.id+"::"+name+".lookup",source,ts);
  return {...plan,spec,ts};
}
