// A local matcher may delegate to an earlier lookup from the same Rust
// include! scope. Its function-local tables remain lazy nested switches.
import {implementationItems} from "./associated-impl-syntax";
import {matchArms} from "./fragment";
import {functionHeader,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd,rustTokens} from "./rust";
import {stringProvider} from "./string-match";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";
import type {ResolveUse} from "./use";

function name(id:string){
  need(id!=="str"&&id!=="Error","conflicting lookup identifier");
  return typeName(id);
}
function literal(token:string){
  const text=stringToken(token);
  need(text!==undefined,"expected literal string");
  return JSON.stringify(text);
}
function unwrap(r:Row){
  if(r[0]!=="{")return r;
  need(groupEnd(r,0)===r.length,"unexpected tokens after branch");
  return r.slice(1,-1);
}
function failure(r:Row,locals:Map<string,string>){
  const c=new MethodSyntax(unwrap(r));
  c.need("unimplemented","!");
  const [fmt,...args]=parts(c.group("("),true);
  c.done();
  need(fmt?.length===1,"expected panic format string");
  const s=stringToken(fmt[0]);
  need(s!==undefined,"missing panic format");
  let pos=0,next=0;
  const text:Row=[];
  for(const m of s.matchAll(/\{([^{}]*)\}/gu)){
    const part=s.slice(pos,m.index);
    need(!/[{}]/.test(part),"unsupported formatting");
    const arg=m[1]?[m[1]]:args[next++],v=arg?.length===1&&locals.get(arg[0]);
    need(v,"unknown failure argument");
    if(part)text.push(JSON.stringify(part));
    text.push(v);pos=m.index+m[0].length;
  }
  need(next===args.length&&!/[{}]/.test(s.slice(pos)),"bad argument count");
  if(pos<s.length)text.push(JSON.stringify(s.slice(pos)));
  return 'throw Error("not implemented: "'+text.map(x=>" + "+x).join("")+");";
}
function lookup(r:Row,locals:Map<string,string>,offset:number,notes:(end:number)=>Row){
  need(r[0]==="match"&&locals.has(r[1])&&r[2]==="{"&&groupEnd(r,2)===r.length,"expected literal lookup");
  let index=offset+3,fallback=false;
  const cases:Row=[],seen=new Set<string>();
  for(const {pattern,value,tokens} of matchArms(r.slice(3,-1))){
    need(!fallback,"unreachable lookup arm");
    cases.push(...notes(index+1));
    if(pattern.length===1&&pattern[0]==="_"){
      cases.push("default: "+failure(value,locals));fallback=true;
    }else{
      need(pattern.length%2===1,"invalid string pattern");
      const labels:Row=[];
      for(let i=0;i<pattern.length;i+=2){
        const key=literal(pattern[i]);
        need((!i||pattern[i-1]==="|")&&!seen.has(key),"duplicate or guarded pattern");
        seen.add(key);labels.push("case "+key+":");
      }
      const body=unwrap(value);
      need(body.length===1,"expected literal match arm");
      cases.push(labels.join(" ")+" return "+literal(body[0])+";");
    }
    index+=tokens.length;
  }
  need(fallback,"missing table fallback");
  return "switch ("+locals.get(r[1])+") {\n"+indent(cases.join("\n"))+"\n}";
}
function localTable(r:Row,outer:Map<string,string>,offset:number,notes:(end:number)=>Row){
  const body=unwrap(r),fn=functionHeader(body,0);
  need(r[0]==="{"&&fn&&!fn.generics.length&&!fn.predicates.length&&shape(fn.result,"&'static str")&&body[fn.body]==="{","expected nested string function");
  const id=name(fn.name),end=groupEnd(body,fn.body);
  need(!outer.has(id)&&body[end]===id&&body[end+1]==="("&&groupEnd(body,end+1)===body.length,"expected nested call");
  const locals=new Map<string,string>();
  for(const p of fn.params){
    const v=shape(p,"@id:&str");
    need(v&&!locals.has(v.id),"unsupported nested argument");
    locals.set(v.id,name(v.id));
  }
  const args=parts(body.slice(end+2,-1),true).map(arg=>{
    const v=arg.length===1&&outer.get(arg[0]);
    need(v,"unknown lookup argument");
    return v;
  });
  need(args.length===locals.size,"arity mismatch");
  const code=lookup(body.slice(fn.body+1,end-1),locals,offset+fn.body+2,notes);
  return "function "+id+"("+[...locals.values()].map(x=>x+": str").join(", ")+'): str<"static"> {\n'+indent(code)+"\n}\nreturn "+id+"("+args.join(", ")+");";
}
function missing(r:Row,locals:Map<string,string>,result:string,enumName:string,variants:Map<string,boolean>){
  need(r[0]==="match"&&r[1]===result&&r[2]==="{"&&groupEnd(r,2)===r.length,"expected error match");
  const left=new Map(variants),arms:Row=[];
  let unreachable=false;
  for(const {pattern,value} of matchArms(r.slice(3,-1))){
    const member=pattern[2];
    need(pattern[0]===enumName&&pattern[1]==="::"&&left.has(member),"unknown result arm");
    if(left.get(member)){
      need(shape(pattern.slice(3),"(_)")&&shape(unwrap(value),"unreachable!()"),"expected unreachable success");
      unreachable=true;
    }else{
      need(pattern.length===3,"unexpected result data");
      arms.push("case "+enumName+"."+name(member)+": "+failure(value,locals));
    }
    left.delete(member);
  }
  need(!left.size&&unreachable,"incomplete result match");
  arms.push('default: throw Error("internal error: entered unreachable code");');
  return "switch ("+result+") {\n"+indent(arms.join("\n"))+"\n}";
}

export function includedMatch(source:string,resolve:ResolveUse){
  if(!resolve.includePeer||!resolve.compatPath)return;
  const parsed=implementationItems(rustTokens(source,true),["fn"],false);
  if(!parsed||parsed.items.length!==1||parsed.groups.length)return;
  const {notes}=parsed,{d}=parsed.items[0],fn=method(d);
  if(!fn?.body||fn.params.length!==1||fn.receiver||fn.generics.length||fn.predicates.length||d.attrs.length||
     !shape(fn.params[0].type,"&str")||!shape(fn.result,"&'static str"))return;
  const id=name(fn.name),input=name(fn.params[0].name),c=new MethodSyntax(fn.body);
  c.need("let","Some","(");const rest=name(c.take());
  c.need(")","=",input,".","strip_prefix","(");
  const prefix=literal(c.take());
  c.need(")","else");const prefixError=failure(c.group("{"),new Map([[input,input]]));
  c.need(";","let","Some","(","(");
  const key=name(c.take());c.need(",");const suffix=name(c.take());
  c.need(")",")","=",rest,".","split_once","(");
  const sep=c.take();
  need(sep.startsWith("'")&&sep.endsWith("'"),"expected a char delimiter");
  const delim=decodeRustString(sep.slice(1,-1));
  need([...delim].length===1,"invalid delimiter");
  c.need(")","else");
  const tmp=rest===suffix?"$"+rest:rest;
  const splitError=failure(c.group("{"),new Map([[input,input],[rest,tmp]]));
  const locals=new Map([[input,input],[rest,tmp],[key,key],[suffix,suffix]]);
  c.need(";","let");const result=name(c.take());c.need("=");
  const delegate=name(c.take());
  const args=parts(c.group("("),true).map(p=>{
    const v=p.length===1&&locals.get(p[0]);need(v,"unbound lookup value");return v;
  });
  c.need(";","if","let");const enumName=name(c.take());c.need("::");const hit=name(c.take());
  c.need("(");const payload=name(c.take());
  c.need(")","=",result,"{","return",payload,";","}","match");
  const scrutinee=c.take();
  const declared=[id,input,tmp,key,suffix,result,delegate,enumName];
  need(payload!==result&&tmp!=="$at"&&args.length===2&&new Set(declared).size===declared.length&&locals.has(scrutinee),"shadowed lookup declaration");
  const peer=resolve.includePeer(id,[[delegate,"fn"],[enumName,"enum"]]);
  need(peer&&peer.scope.primitive("str")&&["Some","unimplemented","unreachable"].every(k=>peer.scope.prelude(k)),"unresolved include! bindings");
  const variants=stringProvider(rustTokens(peer.source,"docs"),resolve.compatPath,peer.ts,delegate,enumName,hit);
  const out=[
    "if (!"+input+".startsWith("+prefix+")) "+prefixError,
    "const "+tmp+" = "+input+".slice("+prefix+".length);",
    "const $at = "+tmp+".indexOf("+JSON.stringify(delim)+");",
    "if ($at < 0) "+splitError,
    "const "+key+" = "+tmp+".slice(0, $at), "+suffix+" = "+tmp+".slice($at + "+delim.length+");",
    "const "+result+" = "+delegate+"("+args.join(", ")+");",
    'if (typeof '+result+' !== "number") { const '+payload+" = "+result+".v0; return "+payload+"; }"
  ];
  let index=d.row.length-c.rest().length;
  const lead=notes(index),cases:Row=[],seen=new Set<string>();
  let fallback=false;
  for(const {pattern,value,tokens} of matchArms(c.group("{"))){
    need(!fallback&&pattern.length===1,"unexpected lookup case");
    cases.push(...notes(index+1));
    if(pattern[0]==="_"){
      fallback=true;cases.push("default:\n"+indent(missing(value,locals,result,enumName,variants)));
    }else{
      const label=literal(pattern[0]);
      need(!seen.has(label),"duplicate lookup case");seen.add(label);
      const body=localTable(value,locals,index+2,notes);
      cases.push("case "+label+": {\n"+indent(body)+"\n}");
    }
    index+=tokens.length;
  }
  need(fallback,"missing lookup default");c.done();
  out.push("switch ("+locals.get(scrutinee)+") {\n"+indent(cases.join("\n"))+"\n}");
  return [...lead,'import type { str } from '+JSON.stringify(resolve.compatPath)+';',
    'import { '+delegate+', '+enumName+' } from '+JSON.stringify(peer.spec)+';',
    "export function "+id+"("+input+': str): str<"static"> {',indent(out.join("\n")),"}",...notes(Infinity),""].join("\n");
}
