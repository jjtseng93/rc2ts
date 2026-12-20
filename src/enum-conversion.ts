// Convert a borrowed enum through an exhaustive match. A single
// non-unit catch-all arm can hold the source's opaque payload.
import {functionHeader,parameter} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {matchRows,metadata,methodRows,shape} from "./record-repetitions";
import type {Definition} from "./record-schema";

export function enumConversion(scope:RecordScope,target:string,keys:Set<string>,definitions:Map<string,Definition>){
  const impls=scope.source().implementations.filter(d=>d.row[d.start+1]===target&&d.row[d.start+2]==="{");
  if(impls.length!==1||!metadata(impls[0].attrs))return;
  const decl=impls[0],methods=methodRows(decl.row.slice(decl.start+3,-1));
  if(methods.size!==1)return;
  const [[id,row]]=[...methods],h=functionHeader(row,0)!;
  const arg=h.params.length===1&&parameter(h.params[0]);
  if(!arg||arg.mutable||arg.type[0]!=="&"||arg.type.length!==2||h.result.join("")!=="Option<Self>")return;
  const name=typeName(arg.name),from=typeName(arg.type[1]),source=definitions.get(from);
  const original=scope.find([from]);
  if(!source?.choices||original?.owner!==source.owner||original.name!==from)return;
  if(keys.has(id)||new Set([name,target,from,id,"table","Self","Some","None","Option","Map"]).size!==10)
    throw SyntaxError("shadowed enum conversion binding");
  const body=row.slice(h.body+1,-1),arms=matchRows(body,2);
  if(!arms||body[1]!==name)throw SyntaxError("expected borrowed enum match");
  const remaining=new Map(source.choices),lines:string[]=[];
  for(const {pattern,expr} of arms){
    const labels:string[]=[];
    for(let i=0;i<pattern.length;){
      const key=pattern[i+2],variant=remaining.get(key);
      if(pattern[i]!==from||pattern[i+1]!=="::"||!variant||variant.fields)
        throw SyntaxError("unknown or duplicate case in "+id);
      remaining.delete(key);
      i+=3;
      if(variant.tuple){
        if(labels.length||variant.tuple.length!==1||!shape(pattern.slice(i),"(_)")||remaining.size)
          throw SyntaxError("expected a final ignored payload in "+id);
        i+=3;
      }else labels.push(from+"."+key);
      if(i<pattern.length&&(pattern[i++]!=="|"||i===pattern.length))
        throw SyntaxError("expected pattern alternative in "+id);
    }
    const some=shape(expr,"Some(Self::@value)");
    if(some&&keys.has(some.value)&&labels.length)for(const key of labels)lines.push("["+key+", Some($Self."+some.value+")],");
    else if(expr.length===1&&expr[0]==="None")for(const key of labels)lines.push("["+key+", None],");
    else throw SyntaxError("invalid enum conversion result in "+id);
  }
  if(remaining.size)throw SyntaxError("non-exhaustive enum conversion "+id);
  const tags=[...keys].map((k,i)=>k+": "+i+",");
  const ts="const $Self = {\n"+indent(tags.join("\n"))+"\n} as const;\n"+
    "export type "+target+" = Variant<typeof $Self>;\n"+
    "const table = new Map<"+from+", Option<"+target+">>([\n"+indent(lines.join("\n"))+"\n]);\n"+
    "export const "+target+" = {\n"+indent("...$Self,\n"+id+"("+name+": "+from+"): Option<"+target+"> {\n"+
      "    return table.get("+name+") ?? None;\n}")+"\n} as const;";
  return {source:decl.row.join(" "),ts,from};
}
