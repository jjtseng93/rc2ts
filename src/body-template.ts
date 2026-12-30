// Resolve implicit captures against the Rust scope at compile time. A
// primitive local can be read in place while keeping all explicit
// expression evaluations in their original order, once per occurrence.
import {utf8Error} from "./body-utf8";
import {cowTarget} from "./body-cow";
import {ensure} from "./body-inputs";
import {integer,type Value} from "./body-values";

export function interpolate(fields:string[],values:string[]){
  const literal=(s:string)=>JSON.stringify(s).slice(1,-1).replaceAll("`","\\`").replaceAll("${","\\${");
  let code="`"+literal(fields[0]);
  for(let i=0;i<values.length;i++)code+="${"+values[i]+"}"+literal(fields[i+1]);
  return code+"`";
}

export function displayTemplate(pattern:string,values:Value[],locals:ReadonlyMap<string,Value>){
  let next=0;
  const args=[JSON.stringify(pattern)];
  for(const m of pattern.matchAll(/\{\{|\}\}|\{([\p{ID_Start}_][\p{ID_Continue}]*|)\}|[{}]/gu)){
    const token=m[0],name=m[1];
    if(token==="{{"||token==="}}")continue;
    const v=token==="{}"?values[next++]:name&&locals.get(name);
    ensure(v&&(token==="{}"||!v.mutable||next===values.length),"missing or mutable format argument "+token);
    const t=v.type;
    if(cowTarget(t)?.name==="str"){
      args.push(v.ts+".as_ref()");
      continue;
    }
    if(utf8Error(t)||!t.def&&!t.binding&&!t.parameter&&(t.name==="std.io.Error"||t.name==="std.env.VarError")){
      args.push(v.ts+".to_string()");
      continue;
    }
    ensure(!t.binding&&!t.def&&!t.parameter&&(integer(t.name)||["char","bool","str","String","std.path.Display","std.borrow.CowStr"].includes(t.name)),
      "unresolved Display for "+t.name);
    args.push(t.name==="String"&&t.borrow==="mut"?v.ts+".text":v.ts);
  }
  ensure(next===values.length,"unused format argument");
  return "("+args.join(", ")+")";
}
