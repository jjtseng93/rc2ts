// Optional methods selected by a unit variant, a second enum's payload
// or both. Keep receiver matches outside the size call so the latter only
// runs on the arms that used it in Rust.
import {functionHeader,parts,type Row} from "./item-syntax";
import {integerText} from "./package-constants";
import type {Catalog} from "./record-catalog";
import {characters} from "./record-catalog-choices";
import type {CatalogProjection} from "./record-catalog-projection";
import {indent,stringToken} from "./record-code";
import type {Delegate} from "./record-delegates";
import {matchRows,shape} from "./record-repetitions";
import {groupEnd} from "./rust";

type Choices=Pick<CatalogProjection,"valueMethods"|"sizeMethods"|"n"|"arches">&{
  info:Pick<CatalogProjection["info"],"convertible">;
  size:Pick<CatalogProjection["size"],"name"|"cases"|"partialEq">;
};

export function optionalMatch(c:Catalog,g:Choices,decl:Delegate,ids:Row,params:Row,body:Row,out:string){
  const {n,info,size}=g,[arch,ty]=ids;
  if(!c.entries.length||!info.convertible||!g.valueMethods||[...size.cases.values()].filter(v=>v.tuple).length!==1||
     size.cases.size!==2||!g.sizeMethods||ids.some(k=>[...c.classes,n.Arch,n.Info,n.Value,size.name,c.bucket,"Some","None","self","size","from","Error","BigInt"].includes(k)))
    throw SyntaxError("unresolved optional case type");
  // Only use the optional projection when both the enum layout and the
  // actual getter prove that -1n is outside its checked u64 payload range.
  const projection=[...g.sizeMethods.members].find(([id,fn])=>{
    const m=shape(fn,`fn @id(self) -> Option<u64> {
      match self {
        Self::@data(@local) => Some(@local),
        Self::@unit => None,
      }
    }`,{id});
    return m&&size.cases.get(m.data)?.tuple&&size.cases.has(m.unit)&&!size.cases.get(m.unit)!.tuple;
  });
  if(!projection)throw SyntaxError("missing optional payload projection");
  const getter=size.name+"."+projection[0];
  function measure(row:Row){
    const m=ty&&shape(row,"@ty.@id()",{ty});
    const method=m&&g.valueMethods?.members.get(m.id);
    if(!m||!method||functionHeader(method,0)?.result.join("")!==size.name)
      throw SyntaxError("unknown size conversion "+row.join(" "));
    return n.Value+"."+m.id+"("+ty+")";
  }
  function constant(row:Row){
    if(row[0]!==size.name||row[1]!=="::")throw SyntaxError("expected size variant");
    const variant=size.cases.get(row[2]),key=size.name+"."+row[2];
    if(variant&&!variant.tuple&&!variant.fields&&row.length===3)return {key,expr:key};
    const value=row.length===6&&row[3]==="("&&row[5]===")"&&integerText(row[4],"u64");
    if(!variant?.tuple||!value)throw SyntaxError("invalid size argument");
    return {key:value,expr:key+"("+value+")"};
  }
  function result(row:Row):string{
    if(row.length===1&&row[0]==="None")return "None";
    if(row[0]!=="Some"||row[1]!=="("||groupEnd(row,1)!==row.length)throw SyntaxError("expected Some");
    const inner=row.slice(2,-1);
    if(decl.kind==="suggest"){
      const m=shape(inner,"Self::@key");
      if(!m||!c.classes.includes(m.key))throw SyntaxError("unknown suggested class");
      return "Some("+c.bucket+".values.get("+m.key+")!)";
    }
    if(inner[0]!=="("||groupEnd(inner,0)!==inner.length-4||inner.slice(-4).join("")!==".into()")
      throw SyntaxError("expected tuple conversion");
    const fields=parts(inner.slice(1,-5),true);
    if(fields.length!==3||fields[1].length!==1)throw SyntaxError("invalid conversion fields");
    const ch=characters(["&","[",...fields[0],"]"]),literal=stringToken(fields[1][0]);
    if(fields[0].length!==1||literal===undefined)throw SyntaxError("invalid conversion literal");
    const value=fields[2][0]===ty?measure(fields[2]):constant(fields[2]).expr;
    return "Some(from(["+ch.slice(1,-1)+", "+JSON.stringify(literal)+", "+value+"]))";
  }
  function equal(row:Row){
    const cond=shape(row,"@arch == @type::@key",{arch,type:n.Arch});
    if(!cond||!g.arches.has(cond.key))throw SyntaxError("invalid architecture condition");
    return arch+" === "+n.Arch+"."+cond.key;
  }
  function nested(row:Row){
    const arms=matchRows(row,6);
    if(!arms?.length)throw SyntaxError("invalid nested size match");
    const call=measure(row.slice(1,6)),seen=new Set<string>();
    const lines=["switch (BigInt("+getter+"("+call+") ?? -1n)) {"];
    for(const [i,{pattern,expr}] of arms.entries()){
      if(i===arms.length-1){
        if(pattern.join("")!=="_")throw SyntaxError("missing default for size");
        lines.push("    default: return "+result(expr)+";");
        continue;
      }
      const at=pattern.indexOf("if");
      const {key}=constant(at<0?pattern:pattern.slice(0,at));
      const identity=key.endsWith("n")&&!key.includes(".")?String(BigInt(key.slice(0,-1).replaceAll("_",""))):key;
      if(seen.has(identity))throw SyntaxError("duplicate size arm");
      seen.add(identity);
      const guard=at<0?"":"if ("+equal(pattern.slice(at+1))+") ";
      if(guard&&i!==arms.length-2)throw SyntaxError("ambiguous size fallthrough");
      lines.push("    case "+(key.includes(".")?"-1n":key)+": "+guard+"return "+result(expr)+";");
    }
    return "{\n"+indent([...lines,"}"].join("\n"))+"\n}";
  }
  const arms=matchRows(body,2),remaining=new Set(c.classes);
  if(body[1]!=="self"||!arms?.length)throw SyntaxError("expected receiver match");
  const lines:Row=[];
  for(const [i,{pattern,expr}] of arms.entries()){
    if(pattern.join("")==="_"){
      if(!remaining.size||i!==arms.length-1)throw SyntaxError("unreachable default");
      lines.push("    default: return "+result(expr)+";");
      remaining.clear();
      continue;
    }
    const at=pattern.indexOf("if"),labels=at<0?pattern:pattern.slice(0,at);
    if(labels.length%4!==3)throw SyntaxError("invalid class alternatives");
    for(let j=0;j<labels.length;j+=4){
      const m=shape(labels.slice(j,j+3),"Self::@key");
      if(!m||j&&labels[j-1]!=="|"||!remaining.delete(m.key))
        throw SyntaxError("unknown or repeated class");
      lines.push("    case "+m.key+":");
    }
    let branch:string;
    if(at>=0){
      if(!size.partialEq||decl.kind!=="suggest"||i!==0||arms.length!==2||arms[1].pattern.join("")!=="_"||pattern[at+6]!=="==")
        throw SyntaxError("unexpected class guard");
      const measureCall=measure(pattern.slice(at+1,at+6));
      const {key}=constant(pattern.slice(at+7));
      if(key.includes("."))throw SyntaxError("expected tuple pattern");
      branch="if (BigInt("+getter+"("+measureCall+") ?? -1n) === "+key+") return "+result(expr)+";";
    }else if(expr[0]==="match")branch=nested(expr);
    else if(expr[0]==="if"){
      const start=expr.indexOf("{"),end=groupEnd(expr,start);
      if(expr[end]!=="else"||expr[end+1]!=="{"||groupEnd(expr,end+1)!==expr.length)
        throw SyntaxError("expected both architecture branches");
      branch="if ("+equal(expr.slice(1,start))+") return "+result(expr.slice(start+1,end-1))+";\n"+
        "return "+result(expr.slice(end+2,-1))+";";
    }else branch="return "+result(expr)+";";
    lines.push(indent(indent(branch)));
  }
  if(remaining.size)throw SyntaxError("incomplete class match");
  if(arms.at(-1)!.pattern.join("")!=="_")lines.push("    default: throw Error(self);");
  const callback="(self, "+params.join(", ")+"): "+out+" => {\n"+
    "    switch (self) {\n"+indent(lines.join("\n"))+"\n    }\n}";
  if(decl.kind==="suggest")return decl.id+": opt("+callback+"),";
  const guarded=body.includes(arch);
  const key=params.length===1?(guarded?"guard":"unary"):(guarded?"branch":"binary");
  return decl.id+": keyed({ "+key+": "+callback+" }),";
}
