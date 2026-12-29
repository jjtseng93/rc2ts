// Private enum parsers that receive an injected environment result. The
// option_env! arm is fixed at translation time, including an absent key.
import {readFileSync} from "node:fs";
import {literal} from "./byte-scans";
import {functionHeader,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {simpleName,stringArg} from "./option-helpers";
import {indent,stringToken} from "./record-code";
import {variants} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {metadata,shape} from "./record-repetitions";
import {groupEnd,identifierToken,rustTokens,tsName} from "./rust";
import {ensure} from "./sequence-expr";
import {checkSimilarity} from "./similarity";

function annotated(scope:RecordScope,rows:Row[]){
  const tokens=rustTokens(readFileSync(scope.file,"utf8"),true);
  return rows.map(row=>{
    let found:Row|undefined;
    for(let i=0;i<tokens.length;i++){
      if(tokens[i]!==row[0])continue;
      let j=i;
      for(const t of row){
        while(tokens[j]?.startsWith("//"))j++;
        if(tokens[j++]!==t){j=-1;break;}
      }
      if(j<0)continue;
      ensure(!found);
      let start=i;
      while(tokens[start-1]?.startsWith("///"))start--;
      found=tokens.slice(start,j);
    }
    ensure(found);return found;
  });
}
function privateMethod(binding:RecordBinding,method:string){
  let fn:Row|undefined;
  for(const d of binding.owner.source().implementations){
    if(!shape(d.row.slice(d.start,d.start+3),"impl @type{",{type:binding.name}))continue;
    for(let i=d.start+3;i<d.row.length-1;i++){
      if(d.row[i]==="{"){i=groupEnd(d.row,i)-1;continue;}
      if(d.row[i]!=="fn"||d.row[i+1]!==method)continue;
      const h=functionHeader(d.row,i);
      ensure(!fn&&h&&["{","}"].includes(d.row[i-1]));
      fn=d.row.slice(i,groupEnd(d.row,h.body));
    }
  }
  ensure(fn);return fn;
}

export type Choice={id:string;units:Set<string>;payload:string;field:string};
function localName(id:string){
  ensure(identifierToken(id)&&id!=="_"&&!id.startsWith("r#"));
  const mapped=tsName(id);
  return mapped===id?simpleName(id):mapped;
}
function parser(input:Row,choice:Choice,env:ReadonlyMap<string,string>){
  const c=new MethodSyntax(input),names=new Set([choice.id,"option_env","VarError","Vec"]);
  function fresh(){
    const id=c.take();ensure(identifierToken(id)&&!names.has(id));names.add(id);
    return localName(id);
  }
  const lines:Row=[];
  while(c.peek()?.startsWith("//"))lines.push(c.take());
  c.need("fn");
  const fn=fresh();c.need("(");const target=fresh();
  c.need(":","Option","<","&","str",">",",");const source=fresh();
  c.need(":","Result","<","String",",","std","::","env","::","VarError",">",",",")","->","Self","{");
  const body:Row=[],literals=new Set<string>(),conditions=new Set<string>(),predicates=new Set<string>();
  function comments(){while(c.peek()?.startsWith("//"))body.push(c.take());}
  comments();
  while(c.accept("let")){
    const id=fresh();c.need("=");
    if(c.accept("option_env","!","(")){
      const key=stringToken(c.take());ensure(key!==undefined);const configured=env.get(key);
      c.need(")",".","is_some_and","(","|");const binding=c.take(),local=localName(binding);
      c.need("|",binding);const op=c.take();ensure(op==="!="||op==="==");
      const rhs=stringArg(c);c.need(")");
      const args=[key,...(configured===undefined?[]:[configured])].map(x=>JSON.stringify(x));
      body.push("const "+id+" = Option(option_env("+args.join(", ")+")).is_some_and("+local+" => "+local+" "+op+" "+rhs+");");
      conditions.add(id);
    }else if(c.accept("|")){
      const arg=c.take(),param=localName(arg);
      c.need(":","&","str","|",target,".","is_some_and","(","|");const needle=c.take();
      c.need("|",arg,".","split","(");const ch=literal(c.take());
      c.need(")",".","any","(","|");const v=c.take(),item=localName(v);
      c.need("|",v,"==",needle,")",")");
      ensure(new Set([arg,target,v,needle]).size===4);
      body.push("const "+id+" = ("+param+": str) => "+target+" !== None && "+param+".split("+ch+").some("+
        item+" => "+item+" == "+target+");");
      predicates.add(id);
    }else{
      body.push("const "+id+" = "+stringArg(c)+";");literals.add(id);
    }
    c.need(";");comments();
  }
  c.need("if","let","Ok","(");const val=fresh();
  c.need(")","=",source,".","as_deref","(",")","{","match",val,"{");
  const arms=["const "+val+" = "+source+".value;"];
  function unit(){
    c.need(choice.id,"::");const member=c.take();ensure(choice.units.has(member));
    return choice.id+"."+member;
  }
  // Rust match is ordered. Lower only pure guards with an immediate return.
  while(c.peek()!=="_"){
    if(c.peek()?.startsWith("//")){arms.push(c.take());continue;}
    if(c.accept(val,"if")){
      if(c.accept("let","Some","(")){
        const flags=fresh();c.need(")","=",val,".","strip_prefix","(");
        const prefix=c.take();ensure(literals.has(prefix));
        c.need(")","=>","{","return",choice.id,"::",choice.payload,"{",choice.field,":",flags,".","split","(");
        const separator=stringArg(c);
        c.need(")",".","map","(","|");const key=c.take(),item=localName(key);
        c.need("|",key,".","trim","(",")",".","to_string","(",")",")",".","collect","(",")",",","}",";","}");
        arms.push("if ("+val+".startsWith("+prefix+")) {",
          "    const "+flags+" = "+val+".slice("+prefix+".length);",
          "    return "+choice.id+"."+choice.payload+"({",
          "        "+choice.field+": str.split("+flags+", "+separator+").map("+item+" => str.trim("+item+")).collect(),",
          "    });","}");
      }else{
        c.need(val,"==");const filter=stringArg(c);c.need("||");const pred=c.take();ensure(predicates.has(pred));
        c.need("(",val,")","=>","return");
        arms.push("if ("+val+" == "+filter+" || "+pred+"("+val+")) return "+unit()+";");c.need(",");
      }
    }else{
      const test=stringArg(c);c.need("=>","return");
      arms.push("if ("+val+" == "+test+") return "+unit()+";");c.need(",");
    }
  }
  c.need("_","=>","{","}","}","}","if");const test=c.take();ensure(conditions.has(test));
  c.need("{");const yes=unit();c.need("}","else","{");const no=unit();c.need("}","}");c.done();
  body.push("if ("+source+".ok) {",indent(arms.join("\n")),"}",
    "return "+test+" ? "+yes+" : "+no+";");
  lines.push("export function "+fn+"("+target+": Option<str>, "+source+": Result<String, VarError>): "+choice.id+" {",
    indent(body.join("\n")),"}");
  return lines.join("\n");
}

export function environmentValue(ctx:RecordIndex,b:RecordBinding,method:string){
  const id=simpleName(b.name),scope=b.owner,d=scope.source().items.get(id);
  ensure(b.kind==="enum"&&scope.local&&d&&d.vis==="pub"&&d.row[d.start+2]==="{"&&metadata(d.attrs)&&
    d.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq"))&&
    scope.find(["std","env","VarError"])?.external==="std::env::VarError"&&scope.primitive("str")&&
    ["Option","Vec","String","Some","Result","Ok","ToString","option_env"].every(t=>scope.prelude(t)));
  const tags=variants(d.row.slice(d.start+3,-1)),units=new Set<string>(),types:Row=[];
  const fn=privateMethod(b,method),[decl,source]=annotated(scope,[d.row,fn]);
  const values:Row=[],notes:Row=[];
  let payload="",field="",pos=0;
  for(const v of tags.values()){
    const item=simpleName(v.name);ensure(!v.tuple&&item!==method);
    while(pos<decl.length&&decl[pos]!==item){
      if(decl[pos].startsWith("//"))notes.push(decl[pos]);
      pos++;
    }
    ensure(pos<decl.length);values.push(...notes.splice(0));
    if(!v.fields){
      const ordinal=types.length.toString();types.push(ordinal);
      values.push((units.size?"":"export const ")+item+" = "+ordinal+(units.size<tags.size-2?",":";"));units.add(item);
    }else{
      ensure(!payload&&v.fields.size===1&&units.size===tags.size-1);payload=item;
      const f=[...v.fields.values()][0];
      ensure(!f.vis&&!f.initial&&f.type.join("")==="Vec<String>");field=simpleName(f.name);
      const type="{"+field+": Vec<String>}";
      types.push(type);values.push(...decl.slice(pos).filter(t=>t.startsWith("//")),
        "export function "+payload+"(v: "+type+") { return v; }");
    }
  }
  ensure(payload&&units.size);
  const choice={id,field,payload,units};
  const body=parser(source,choice,ctx.env);
  const ts=[
    'import { Option, str, None, VarError, Result, String, option_env, Vec } from "@rc2ts/host";',"",
    "export type "+id+" = "+types.join(" | ")+";",
    "export namespace "+id+" {",indent(values.join("\n")),"",indent(body),"}","",
  ].join("\n");
  checkSimilarity(scope.id+"::"+method,[...d.row,"impl",id,"{",...fn,"}"].join(" "),ts);
  return {choice,fn,declaration:"export type "+id+" = "+types.join(" | ")+";",values:indent(values.join("\n")),body:indent(body),spec:ctx.provide(scope,"values-"+id,ts),ts};
}
