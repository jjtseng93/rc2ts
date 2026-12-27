// Resolve the list form of a pattern-search macro at its definition.
// Its result is existential. Guarded queries stop at the first match
// and never open the payload of an unparsed attribute.
import {type Context,bind} from "./trait-control";
import {type Row} from "./item-syntax";
import {typeName,variants} from "./record-fields";
import {shape} from "./record-repetitions";
import {decl,ty} from "./receiver-types";
import {thinVector} from "./trait-constants";
import type {RecordBinding} from "./record-index";
import {tags} from "./trait-guard";

function need(x:unknown,why:string):asserts x{
  if(!x)throw SyntaxError("attribute search: "+why);
}
function members(b:RecordBinding){
  const {row,start}=decl(b);
  need(b.kind==="enum"&&row[start+2]==="{"&&row.at(-1)==="}",b.name);
  return variants(row.slice(start+3,-1));
}
function same(a:RecordBinding|undefined,b:RecordBinding):a is RecordBinding{
  return !!a&&a.owner===b.owner&&a.name===b.name;
}

export function findAttribute(ctx:Context,row:Row,lines:Row){
  const {v,locals}=ctx,{scope}=v.ctx;
  const input=shape(row,"@out = @mac!(@cx.@field, @key { @items, .. } if @items.iter().any(|(@arg, _)| @arg == &@kind::@unit))");
  need(input&&scope.prelude("Iterator")&&!locals.has(input.kind)&&!locals.has(input.items)&&
    !locals.has(input.arg)&&input.arg!==input.items,"guard");
  const {mac,cx,field,key,items,arg,kind,unit}=input;
  const m=scope.macro([mac]);
  need(m&&m.owner.local&&m.rules.length>=2,"macro");
  for(const r of m.rules.slice(0,-2)){
    need(r.pattern[4]===","&&(r.pattern[5]==="crate"||r.pattern.slice(5,9).join("")==="$id:expr")&&
      r.pattern.slice(5).includes(","),"other macro arms");
  }
  const test=m.rules.at(-2)!,body=m.rules.at(-1)!;
  const pattern="$@list:expr, $@pattern:pat $(if $@guard:expr)?";
  const spec=shape(test.pattern,pattern);
  need(spec&&shape(test.expansion,"{ $crate::@find!($@list, $@pattern $(if $@guard)? => ()).is_some() }",spec)&&
    spec.find===m.name,"existence arm");
  const data=shape(body.pattern,pattern+" => $@result:expr");
  need(data&&shape(body.expansion,`{ '@label: {
    for @item in $@list {
      #[allow(unused_imports)] use $crate::@variants::*;
      let @item: &$crate::@attr = @item;
      match @item {
        $crate::@attr::@parsed($@pattern) $(if $@guard)? => { break '@label Some($@result); }
        $crate::@attr::@other {..} | $crate::@attr::@tuple(..) => {}
        #[deny(unreachable_patterns)] _ => {}
      }
    }
    None
  } }`,data)&&m.owner.prelude("Some")&&m.owner.prelude("None"),"iteration arm");
  const list=ctx.value([cx,".",field]),t=list.type,b=t.args[0]?.binding;
  need(t.name==="[]"&&t.borrow==="shared"&&b&&same(m.owner.find([data.attr]),b),"attribute slice");
  const outer=members(b),parsed=outer.get(data.parsed)?.tuple;
  need(parsed?.length===1&&outer.get(data.other)?.fields&&outer.get(data.tuple)?.tuple,"outer variants");
  const payload=b.owner.find(parsed[0]);
  need(payload&&same(m.owner.find([data.variants]),payload),"parsed enum");
  const kinds=members(payload),member=kinds.get(key)?.fields?.get(items);
  const types=member&&shape(member.type,"@vec<(@repr, @aux)>");
  need(types&&thinVector(payload.owner.find([types.vec])),"pair vector");
  const repr=payload.owner.find([types.repr]),other=payload.owner.find([types.aux]);
  need(repr&&other&&same(scope.find([kind]),repr)&&decl(repr).attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq"))&&
    repr.owner.prelude("PartialEq"),"derived equality");
  const entries=members(repr),variant=entries.get(unit);
  need(variant&&!variant.tuple&&!variant.fields,"unit variant");
  tags(ctx,kind,repr,entries.keys());
  v.used.add(mac);
  const tag=[...kinds.keys()].indexOf(key),excluded=[...kinds.keys()].map((_,i)=>i).filter(i=>i!==tag);
  const labels=(keys:Iterable<string>)=>[...keys].map(k=>JSON.stringify(k)).join(" | ");
  const second='import('+JSON.stringify(v.ctx.typeImport(other.owner,[other.name]))+').'+other.name;
  const simple:string[]=[],payloads:string[]=[];
  for(const [name,entry] of entries)(entry.fields||entry.tuple?payloads:simple).push(name);
  const value=labels(simple)+(payloads.length?" | { readonly tag: "+labels(payloads)+" }":"");
  const vec='import("@rc2ts/collections").ThinVec<['+value+', '+second+']>';
  const target="{ readonly tag: "+tag+"; readonly "+key+": { readonly "+items+": "+vec+" } }";
  const rest=excluded.length?" | { readonly tag: "+excluded.join(" | ")+" }":"";
  const parsedKey=typeName(data.parsed);
  const seen="{ readonly tag: "+JSON.stringify(parsedKey)+"; readonly "+parsedKey+": "+target+rest+" }";
  const skip="{ readonly tag: "+labels([...outer.keys()].filter(n=>n!==parsedKey))+" }";
  v.inputs.union(b,seen+" | "+skip);
  const name=typeName(input.out),item="$"+typeName(data.item),root=item+"."+parsedKey;
  bind(ctx,name,ty("bool"));
  lines.push("let "+name+" = false;","for (const "+item+" of "+list.text+") {",
    "    if ("+item+".tag === "+JSON.stringify(parsedKey)+" && "+JSON.stringify(parsedKey)+" in "+item+" &&",
    "        "+root+".tag === "+tag+" && "+JSON.stringify(key)+" in "+root+" &&",
    "        "+root+"."+key+"."+items+".iter().some((["+typeName(arg)+"]) => "+arg+" === "+kind+"."+unit+")) {",
    "        "+name+" = true;","        break;","    }","}");
}
