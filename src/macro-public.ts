// A public tt transcriber receives one parsed nonempty token span. Keep it
// intact: splitting Rust punctuation or lifetimes here would lose jointness.
import {implementationItems} from "./associated-impl-syntax";
import {groupEnd,identifierToken,rustTokens} from "./rust";
import {typeName} from "./record-fields";
import {quoted} from "./macro-transcribers";
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";

export function publicMacro(source:string,offsets:number[],row:Row,at:number){
  const t=row,key=typeName(t[2]),remarks:string[]=[];
  ensure(t[0]==="pub"&&t[1]==="macro","expected public macro");
  const quote=quoted(source,remarks);
  const literal=(start:number,end:number)=>quote(offsets[at+start-1]+t[start-1].length,offsets[at+end]);
  let i=3,empty:string|undefined;
  const arms=t[i]==="{";
  if(arms){
    i++;
    ensure(t[i]==="("&&t[i+1]===")"&&t[i+2]==="=>"&&t[i+3]==="(","expected empty macro arm");
    const close=groupEnd(t,i+3);
    ensure(t[close]===","&&!t.slice(i+4,close-1).includes("$"),"invalid empty transcriber");
    empty=literal(i+4,close-1);
    i=close+1;
  }
  ensure(t[i]==="(","expected public macro matcher");
  const after=groupEnd(t,i);
  i++;
  let expr:string|undefined;
  if(t[i]==="$"&&identifierToken(t[i+1])){
    ensure(!arms&&t[i+2]===":"&&t[i+3]==="expr"&&t[i+4]===",","expected expression capture");
    expr=typeName(t[i+1]);
    i+=5;
  }
  ensure(i+9===after&&identifierToken(t[i+3]),"missing token capture");
  const arg=typeName(t[i+3]);
  ensure(t.slice(i,i+3).join("")==="$($"&&t.slice(i+4,after).join("")===":tt)+)"&&
    arg!=="crate"&&expr!==arg&&expr!=="crate","expected tt repetition");
  if(arms)ensure(t[after]==="=>","expected final macro arm");
  const open=after+Number(arms);
  ensure(t[open]===(arms?"(":"{"),"invalid public macro delimiter");
  const stop=groupEnd(t,open);
  ensure(arms?t[stop]===","&&t[stop+1]==="}"&&stop+2===t.length:stop===t.length,"trailing macro arm");

  const params:Row=[],used=new Set<string>();
  let from=open+1,body="";
  for(let j=from;j<stop-1;j++){
    if(t[j]!=="$")continue;
    body+=literal(from,j);
    let name=t[++j];
    if(name==="("){
      ensure(t[j+1]==="$"&&t[j+2]===arg&&t[j+3]===")"&&t[j+4]==="+","non-identity tt repetition");
      name=arg;
      j+=4;
    }else if(name!=="crate"){
      ensure(expr===name&&t[j-2]==="("&&t[j+1]===")","unverified expression interpolation");
    }
    used.add(name);
    body+="${$"+name+"}";
    from=j+1;
  }
  body+=literal(from,stop-1);
  ensure(used.has(arg)&&(!expr||used.has(expr)),"unused macro argument");
  if(used.has("crate"))params.push("$crate: string");
  if(expr)params.push("$"+expr+": string");
  params.push("$"+arg+(arms?"?":"")+": string");
  const code=["export function "+key+"("+params.join(", ")+") {"];
  if(empty!==undefined)code.push("    if (!$"+arg+") return `"+empty+"`;");
  code.push("    return `"+body+"`;","}");
  return {key,code:[...remarks,...code].join("\n")};
}

export function macroNotes(read:(end:number)=>Row){
  return (end:number)=>read(end).map(t=>t.replace(/[\r\u2028\u2029]/g,"$&//"));
}
export function publicMacros(source:string,tokens:Row){
  const active=tokens.filter(t=>!t.startsWith("//"));
  if(active[0]!=="pub"||active[1]!=="macro"||!active.includes("tt"))return;
  const group=implementationItems(tokens,["macro"],false);
  if(!group||group.groups.length||!group.items.length)return;
  const offsets:number[]=[],raw=rustTokens(source,false,offsets),notes=macroNotes(group.notes);
  ensure(raw.length===active.length&&raw.every((x,i)=>x===active[i]),"unverified macro configuration");
  const lines:Row=[],seen=new Set<string>();
  for(const {d,at} of group.items){
    const {key,code}=publicMacro(source,offsets,d.row,at);
    ensure(!seen.has(key),"duplicate macro "+key);
    seen.add(key);
    lines.push(...notes(at+1),code,"");
    group.notes(at+d.row.length);
  }
  lines.push(...notes(Infinity));
  return lines.join("\n").trimEnd()+"\n";
}
