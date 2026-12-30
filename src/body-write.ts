import type {StandardBindings} from "./body-standard-bindings";
import {cowTarget} from "./body-cow";
import {ensure} from "./body-inputs";
import {integer,same,term,unit,type Value,type Term} from "./body-values";
import {ownedString} from "./body-construct";
import {formatLayout} from "./std-format-str";

export const formatter=term("std.fmt.Formatter");
export const written=term("Result",unit,term("std.fmt.Error"));

export function destination(v:Value){
  ensure(same(v.type,formatter)&&v.type.borrow==="mut"&&!v.type.pointee,"mutable formatter required");
  return v.ts;
}
export function writer(space:StandardBindings,v:Value){
  if(!ownedString(v.type))return destination(v);
  const storage=v.type.borrow==="mut"?v.ts:v.stringPlace;
  ensure(space.fmtImports.has("Write")&&storage&&v.mutable,"expected fmt::Write on a mutable String");
  return "new "+space.useNative("FormatBuffer")+"("+storage+")";
}
export function supportsFormat(space:StandardBindings,t:Term,debug:boolean){
  if(t.binding||t.parameter||t.container)return false;
  if(t.def){
    if(t.def.kind==="enum"&&t.def.cases.every(c=>c.form==="unit"))return false;
    if(debug&&space.derives.get(t.name)?.has("Debug")&&t.args.some(a=>!a.region))return false;
    return (debug?space.debugging:space.displaying).has(t.name);
  }
  return cowTarget(t)?.name==="str"||integer(t.name)||["str","String","bool"].includes(t.name)||!debug&&["char","std.path.Display","std.borrow.CowStr"].includes(t.name);
}
function writeArgs(space:StandardBindings,pattern:string,explicit:Value[],locals:ReadonlyMap<string,Value>){
  const {slots,specs,captures,positional}=formatLayout(pattern);
  ensure(positional===explicit.length,"format argument count");
  const args=[...explicit];
  for(const capture of captures){
    const v=locals.get(capture);
    ensure(v&&/^[\p{ID_Start}_][\p{ID_Continue}]*$/u.test(capture),"missing capture "+capture);
    args.push(v);
  }
  ensure(new Set(slots).size===args.length,"unused format argument");
  for(const [i,index] of slots.entries()){
    const spec=specs[i],t=args[index].type;
    if(spec===""||spec==="?"){
      ensure(supportsFormat(space,t,spec==="?"),"unsupported format for "+t.name);
    }else{
      ensure(!t.binding&&!t.def&&!t.parameter&&integer(t.name)&&t.name.startsWith("u")&&
        /^(?:0[1-9]\d?[xX]?|[xX])$/.test(spec),"unsupported format specifier "+spec);
    }
  }
  const values=args.map(v=>cowTarget(v.type)?.name==="str"?v.ts+".as_ref()":v.type.name==="String"&&v.type.borrow==="mut"?v.ts+".text":v.ts);
  return {args,values};
}
export function formatMessage(space:StandardBindings,pattern:string,explicit:Value[],locals:ReadonlyMap<string,Value>){
  const {args,values}=writeArgs(space,pattern,explicit,locals);
  if(!args.length)return JSON.stringify(formatLayout(pattern).fields[0]);
  if(!args.some(v=>v.type.def)){
    const {slots,specs,fields}=formatLayout(pattern);
    const sequential=slots.every((n,i)=>i===n&&!specs[i]);
    // A capture-only template reads each scalar once, in format order.
    // Keep repeated slots, positional expressions and custom formatting
    // on the checked runtime path, where evaluation order is explicit.
    if(sequential&&!explicit.length&&values.every(v=>/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(v))){
      const literal=(s:string)=>JSON.stringify(s).slice(1,-1).replaceAll("`","\\`").replaceAll("${","\\${");
      let code="`"+literal(fields[0]);
      for(let i=0;i<values.length;i++)code+="${"+values[i]+"}"+literal(fields[i+1]);
      return code+"`";
    }
    return (sequential?space.helper("format_str"):space.useNative("format_args"))+
      "("+[JSON.stringify(pattern),...values].join(", ")+")";
  }
  ensure(!space.used.has("String"),"shadowed String formatter");
  const target=space.useNative("FormatBuffer"),output=writeCall(space,"$out",pattern,explicit,locals);
  return "(($out) => String($out.complete("+output+")))(new "+target+"())";
}
export function writeCall(space:StandardBindings,out:string,pattern:string,explicit:Value[],locals:ReadonlyMap<string,Value>){
  const {args,values}=writeArgs(space,pattern,explicit,locals);
  const {slots,fields,specs}=formatLayout(pattern);
  const native=()=>space.useNative("write_fmt");
  if(!args.some(v=>v.type.def||v.type.name==="char"))
    return native()+"("+[out,JSON.stringify(pattern),...values].join(", ")+")";
  // Bind expressions once, before any write. Keep user-defined trait
  // calls direct, including two distinct impls in the same format string.
  const names=args.map((_,i)=>"$a"+i),steps:string[]=[];
  for(const [i,index] of slots.entries()){
    if(fields[i])steps.push("$f.write_str("+JSON.stringify(fields[i])+")");
    const arg=names[index],spec=specs[i];
    if(args[index].type.def)steps.push(arg+".fmt($f)");
    else if(args[index].type.name==="char")steps.push("$f.write_char("+arg+")");
    else steps.push(native()+'($f, "{'+(spec?":"+spec:"")+'}", '+arg+')');
  }
  if(fields.at(-1))steps.push("$f.write_str("+JSON.stringify(fields.at(-1))+")");
  const last=steps.pop()!;
  const body=steps.map((s,i)=>(i?"":"let ")+"$r = "+s+"; if (!$r.ok) return $r; ");
  return "(("+["$f",...names].join(", ")+") => { "+body.join("")+"return "+last+"; })("+[out,...values].join(", ")+")";
}
