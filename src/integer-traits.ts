// A trait with one by-value operation can share a method body across all
// the integer widths in a macro invocation. Validate each *expanded* impl
// before emitting the curried selector and the exact list of target types.
import {integer} from "./host-word-expr";
import type {Row} from "./item-syntax";
import {expandImports,importRules,type Rule} from "./macro-imports";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {hostCfg,itemEnd} from "./rust";
import type {RecordScope} from "./record-index";
import type {ResolveUse} from "./use";

const methods=new Map([["+","wrapping_add"],["-","wrapping_sub"],["*","wrapping_mul"]]);
function check(x:unknown):asserts x{
  if(!x)throw SyntaxError("unverified primitive trait implementation");
}

function operation(rules:Rule[],types:Row,trait:string,method:string){
  const expanded=expandImports(rules,types);
  check(expanded&&types.length);
  let at=0,body="",operator="";
  for(const type of types){
    const end=itemEnd(expanded,at),row=expanded.slice(at,end);
    at=end;
    const c=new MethodSyntax(row);
    c.need("impl",trait,"for",type,"{");
    c.accept("#","[","inline","]");
    c.need("fn",method,"(","self",",");
    const right=typeName(c.take());
    check(!["self","ts","Self"].includes(right));
    c.need(":","Self",")","->","Self","{","if","cfg","!","(","debug_assertions",")","{","self");
    const op=c.take(),wrapping=methods.get(op);check(wrapping);
    c.need(right,"}","else","{","self",".",wrapping,"(",right,")","}","}","}");
    c.done();
    const arg=shape(rules[0].pattern,"$($@ty:ty)*");check(arg);
    const ty=typeName(arg.ty);
    check(!["self","ts","Self",right].includes(ty));
    const next=[
      "("+ty+": Ty): "+trait+" => ({",
      "    "+method+"(self: Self, "+right+": Self): Self {",
      "        if (ts.debug_assertions) {",
      "            return ts.check("+ty+", self "+op+" "+right+");",
      "        } else {",
      "            return ts."+wrapping+"("+ty+", self, "+right+");",
      "        }",
      "    }",
      "});",
    ].join("\n");
    check(!body||body===next);body=next;operator=op;
  }
  check(at===expanded.length);
  return {body,operator};
}

export function integerTraits(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("macro_rules")||!tokens.includes("trait")||!tokens.includes("debug_assertions"))return;
  return integerProgram(tokens,resolver.recordIndex().scope,resolver.cfg??hostCfg())?.ts;
}

export function integerProgram(tokens:Row,scope:RecordScope,flags:ReadonlySet<string>){
  const row=tokens.filter(t=>!t.startsWith("//"));
  if(row[0]!=="pub"||row[1]!=="trait")return;
  check(scope.prelude("cfg")&&!scope.macro(["cfg"])&&flags.has("target_pointer_width=64"));
  const notes=new Map<number,Row>();
  let n=0;
  for(const t of tokens){
    if(t.startsWith("//")){
      const list=notes.get(n)??[];list.push(t);notes.set(n,list);
    }else n++;
  }
  const out=['import { Self, Ops, Ty } from "@rc2ts/host";',""],calls:Row=[];
  const used=new Set(["Ops","Self","Ty","ts","cfg"]);
  const c=new MethodSyntax(row);
  const traits=new Map<string,{operator:string;types:Row;method:string}>();
  const definitions=new Map<string,{rules:Rule[];trait:string;method:string;slot:number}>();
  function name(){
    const key=typeName(c.take());
    check(!used.has(key)&&!integer.test(key));
    used.add(key);return key;
  }
  function comments(target:Row){
    const i=row.length-c.rest().length;
    target.push(...notes.get(i)??[]);notes.delete(i);
  }
  while(c.peek()==="pub"){
    comments(out);c.need("pub","trait");
    const trait=name();c.need("{");
    const doc:Row=[];comments(doc);
    c.need("fn");const method=typeName(c.take());
    check(method!=="__proto__");
    c.need("(","self",",");const other=typeName(c.take());check(other!=="self");
    c.need(":","Self",")","->","Self",";","}");
    out.push("export interface "+trait+" {",...doc.map(t=>"    "+t),
      "    "+method+"(self: Self, "+other+": Self): Self;","}","");
    comments(out);c.need("macro_rules","!");
    const macro=name(),rules=importRules(c.group("{"),true);
    check(rules.length===1&&shape(rules[0].pattern,"$($@ty:ty)*"));
    definitions.set(macro,{rules,trait,method,slot:out.length});
    out.push("","");
  }
  while(c.peek()){
    comments(calls);
    const macro=c.take(),def=definitions.get(macro);
    check(def);definitions.delete(macro);
    c.need("!");const types=c.group("{");
    check(types.every(t=>integer.test(t)&&scope.primitive(t))&&new Set(types).size===types.length);
    const {body,operator}=operation(def.rules,types,def.trait,def.method);
    traits.set(def.trait,{operator,types,method:def.method});
    out[def.slot]="const "+macro+" = (ts: Ops) => "+body;
    calls.push("export const "+def.trait+" = "+macro+"(Ops("+JSON.stringify(types.join(" "))+", "+Number(flags.has("debug_assertions"))+"));");
  }
  comments(calls);check(!definitions.size&&!notes.size&&calls.length);
  return {ts:[...out,...calls,""].join("\n"),traits};
}
