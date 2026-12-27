// Borrowed text tests may call a private family of scalar predicates and
// component transforms. Publish only checked functions, in declaration
// order. Keep char iteration on Unicode scalars throughout map and fold.
import {readFileSync} from "node:fs";
import {ident,literal} from "./byte-scans";
import {outside,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {method} from "./receiver-types";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";

const reserved=new Set(["char","str","String","bool","mapped"]);
function requireCase(value:unknown):asserts value{
  if(!value)throw SyntaxError("unverified character operation");
}
function names(ids:Row){
  for(const id of ids)requireCase(typeName(id)===id&&!reserved.has(id));
  requireCase(new Set(ids).size===ids.length);
}
const first=(s:string)=>"str("+s+").chars().next()";

type Fn={row:Row;param:string;type:string;result:string;body:Row;docs:Row};
type Predicate=(name:string,input?:string)=>string;
function predicateBody(fn:Fn,call:Predicate,scope:RecordScope){
  const {body:b,param:x}=fn;
  if(fn.type==="char"){
    const compare=shape(b,"!@x.@a().eq(@x.@b())",{x});
    const changed=shape(b,"!@x.@a().eq([@x])",{x});
    const convert=(op:string)=>{
      requireCase(["to_titlecase","to_lowercase","to_uppercase"].includes(op));
      return "char("+x+")."+op+"()";
    };
    if(compare)return "return "+convert(compare.a)+" !== "+convert(compare.b)+";";
    if(changed)return "return "+convert(changed.a)+" !== "+x+";";
    throw SyntaxError("unsupported scalar comparison");
  }
  const c=new MethodSyntax(b);
  if(c.accept("let",x,"=",x,".","trim_matches","(")){
    const trim=literal(c.take());
    c.need(")",";","let","Some","(");
    const ch=ident(c);
    names([x,ch]);
    c.need(")","=",x,".","chars","(",")",".","next","(",")","else","{","return","true",";","}",";");
    const tail=shape(c.rest(),"!(@test(@ch)||@other(@x))",{x,ch});
    requireCase(tail);
    names([x,ch,tail.test,tail.other]);
    return [
      x+" = str("+x+").trim_matches("+trim+");",
      "const "+ch+" = "+first(x)+";",
      "if ("+ch+" === null) return true;",
      "return !("+call(tail.test)+"("+ch+") || "+call(tail.other,"&str")+"("+x+"));",
    ].join("\n");
  }
  c.need("let","mut");
  const last=ident(c);
  c.need("=");
  const init=literal(c.take());
  c.need(";",x,".","chars","(",")",".","any","(","|");
  const snd=ident(c);
  c.need("|","{","let");
  const fst=ident(c);
  c.need("=","std","::","mem","::","replace","(","&","mut",last,",",snd,")",";","match","(",fst,",",snd,")");
  const replace=scope.find(["std","mem","replace"]);
  requireCase(replace?.kind==="fn"&&/^(std|core)::mem::replace$/.test(replace.external??""));
  names([x,last,fst,snd]);
  const arms=parts(c.group("{")),lines=["const "+fst+" = "+last+";",last+" = "+snd+";"];
  c.need("}",")");c.done();
  for(const [i,arm] of arms.entries()){
    if(i===arms.length-1){
      const def=shape(arm,"_=>@snd.@check()&&@test(@snd)",{snd});
      requireCase(def&&["is_uppercase","is_lowercase","is_titlecase"].includes(def.check));
      names([x,last,fst,snd,def.test]);
      lines.push("if (char("+snd+")."+def.check+"() && "+call(def.test)+"("+snd+")) return true;");
    }else{
      const a=new MethodSyntax(arm),pattern=parts(a.group("("));
      requireCase(pattern.length===2);
      const conditions:Row=[];
      for(const [index,p] of pattern.entries()){
        requireCase(p.length===1);
        if(p[0]!=="_")conditions.push((index? snd:fst)+" === "+literal(p[0]));
      }
      if(a.accept("if")){
        const check=ident(a);names([x,last,fst,snd,check]);
        a.need("(");
        const arg=ident(a);requireCase(arg===fst||arg===snd);
        a.need(")");
        conditions.push(call(check)+"("+arg+")");
      }
      a.need("=>","return","true");a.done();
      requireCase(conditions.length);
      lines.push("if ("+conditions.join(" && ")+") return true;");
    }
  }
  requireCase(arms.length);
  return "let "+last+" = "+init+";\nfor (const "+snd+" of "+x+") {\n"+indent(lines.join("\n"))+"\n}\nreturn false;";
}

// Translate the mutable state inside a component map. Only boolean flags
// can be assigned and only case-mapped scalars can extend the text buffer.
function componentCode(c:MethodSyntax,component:string){
  c.need("let","mut");
  const out=ident(c);
  c.need("=","String","::","new","(",")",";");
  const flags=new Set<string>(),lines=['let '+out+' = "";'];
  while(c.accept("let","mut")){
    const id=ident(c);
    c.need("=");
    const init=c.take();
    requireCase(!flags.has(id)&&(init==="true"||init==="false"));
    flags.add(id);
    c.need(";");
    lines.push("let "+id+" = "+init+";");
  }
  c.need("for");
  const ch=ident(c);
  c.need("in",component,".","chars","(",")");
  names([component,out,ch,...flags]);
  function expr(row:Row):string{
    for(const op of ["||","&&"]){
      const at=outside(row,op);
      if(at<row.length)return expr(row.slice(0,at))+" "+op+" "+expr(row.slice(at+1));
    }
    if(row[0]==="("&&groupEnd(row,0)===row.length)return "("+expr(row.slice(1,-1))+")";
    if(row.length===1&&(flags.has(row[0])||["true","false"].includes(row[0])))return row[0];
    if(row.length===2&&row[0]==="!"&&flags.has(row[1]))return "!"+row[1];
    if(row.length===3&&row[0]===ch&&row[1]==="==")return ch+" === "+literal(row[2]);
    const check=(input:Row)=>{
      const v=shape(input,"@ch.@method()",{ch});
      requireCase(v&&["is_uppercase","is_lowercase","is_titlecase"].includes(v.method));
      return "char("+ch+")."+v.method+"()";
    };
    // Both operands of | are pure, total predicates with no side effects.
    const i=outside(row,"|");
    return i===row.length?check(row):check(row.slice(0,i))+" || "+check(row.slice(i+1));
  }
  function statements(row:Row):string{
    const result:Row=[];
    for(let i=0;i<row.length;){
      if(row[i]==="if"){
        const open=outside(row,"{",i),end=groupEnd(row,open);
        let code="if ("+expr(row.slice(i+1,open))+") {\n"+indent(statements(row.slice(open+1,end-1)))+"\n}";
        i=end;
        if(row[i]==="else"){
          requireCase(row[i+1]==="{");
          const end=groupEnd(row,i+1);
          code+=" else {\n"+indent(statements(row.slice(i+2,end-1)))+"\n}";
          i=end;
        }
        result.push(code);
      }else{
        const end=outside(row,";",i);
        requireCase(end<row.length);
        if(flags.has(row[i])&&row[i+1]==="=")result.push(row[i]+" = "+expr(row.slice(i+2,end))+";");
        else{
          const op=shape(row.slice(i,end),"@out.extend(@ch.@method())",{out,ch});
          requireCase(op&&["to_titlecase","to_lowercase","to_uppercase"].includes(op.method));
          result.push(out+" += char("+ch+")."+op.method+"();");
        }
        i=end+1;
      }
    }
    return result.join("\n");
  }
  lines.push("for (const "+ch+" of "+component+") {",indent(statements(c.group("{"))),"}");
  // String::pop removes one scalar even when the last scalar is an
  // astral character or line terminator. The popped value is discarded.
  if(c.accept("if")){
    const condition=ident(c);requireCase(flags.has(condition));
    c.need("{",out,".","pop","(",")",";",out,".","push","(");
    const tail=literal(c.take());
    c.need(")",";","}");
    lines.push("if ("+condition+") {", "    "+out+" = "+out+".replace(/.$/su, '') + "+tail+";", "}");
  }
  c.need(out);c.done();
  return [...lines,"return "+out+";"].join("\n");
}

function transform(fn:Fn,call:Predicate){
  const c=new MethodSyntax(fn.body),arg=fn.param;
  c.need(arg,".","trim_matches","(");
  const trim=literal(c.take());
  c.need(")",".","split","(");
  const split=literal(c.take());
  c.need(")",".","filter","(","|");
  const part=ident(c);
  c.need("|","!",part,".","is_empty","(",")",")",".","map","(","|");
  const component=ident(c);
  c.need("|");
  const body=componentCode(new MethodSyntax(c.group("{")),component);
  c.need(")",".","fold","(","(","String","::","new","(",")",",","None",")",",","|","(");
  const acc=ident(c);c.need(",");
  const prev=ident(c);
  c.need(")",":","(","String",",","Option","<","String",">",")",",");
  const next=ident(c);
  c.need("|","{","let");
  const join=ident(c);
  c.need("=","if","let","Some","(",prev,")","=",prev);
  const fold=shape(c.group("{"),`let @l=@prev.chars().last().unwrap();let @f=@next.chars().next().unwrap();
    !@a(@l)&&!@b(@f)`,{prev,next});
  requireCase(fold);
  names([acc,prev,next,join,fold.l,fold.f,...new Set([fold.a,fold.b])]);
  c.need("else","{","false","}",";","(",acc,"+","if",join,"{");
  const sep=stringToken(c.take());requireCase(sep!==undefined);
  c.need("}","else","{",'""',"}","+","&",next,",","Some","(",next,")",")","}",")",".","0");
  c.done();
  // Keep the filter inside the map and fold the resulting options with
  // for-of. Native loses the element type across chained array builtins.
  // A null entry is skipped, while even an empty mapped string is Some.
  names([arg,acc,prev,next]);
  return [
    "const mapped = str("+arg+").trim_matches("+trim+")",
    "    .split("+split+")",
    "    .map("+component+" => {",
    "        if (!"+component+".length) return null;",
    indent(indent(body)),
    "    });",
    'let '+acc+' = "", '+prev+': String | null = null;',
    "for (const "+next+" of mapped) {",
    "    if ("+next+" === null) continue;",
    "    let "+join+" = false;",
    "    if ("+prev+" !== null) {",
    "        const "+fold.l+" = str("+prev+").last();",
    "        const "+fold.f+" = str("+next+").first();",
    "        "+join+" = !"+call(fold.a)+"("+fold.l+") && !"+call(fold.b)+"("+fold.f+");",
    "    }",
    "    "+acc+" = "+acc+" + ("+join+" ? "+JSON.stringify(sep)+' : "") + '+next+";",
    "    "+prev+" = "+next+";",
    "}",
    "return "+acc+";",
  ].join("\n");
}

export function caseFunctions(ctx:RecordIndex,owner:RecordScope,wanted:Set<string>){
  requireCase(["char","str","bool"].every(id=>owner.primitive(id))&&
    ["Some","None","Option","String"].every(id=>owner.prelude(id)));
  const definitions=new Map<string,Fn>();
  for(const [name,d] of owner.source().items){
    if(d.row[d.start]!=="fn"||d.attrs.length)continue;
    const fn=method(d);
    if(!fn?.body||fn.receiver||fn.params.length!==1||fn.params[0].mutable||fn.generics.length||fn.predicates.length||fn.result.length!==1)continue;
    const type=fn.params[0].type.join(""),result=fn.result[0],param=fn.params[0].name;
    if((type!=="char"&&type!=="&str")||!(result==="bool"||type==="&str"&&result==="String"))continue;
    definitions.set(name,{row:d.row,type,param,result,body:fn.body,docs:[]});
  }
  const outputs=new Map<string,string>();
  function emit(name:string,input="&str"){
    const fn=definitions.get(name),b=owner.find([name]);
    requireCase(fn&&fn.type===input&&b?.owner===owner&&b.kind==="fn"&&b.name===name);
    if(outputs.has(name))return name;
    names([name,fn.param]);
    outputs.set(name,"");
    const call:Predicate=(id,input="char")=>{
      requireCase(definitions.get(id)?.result==="bool"&&outputs.get(id)!==""&&id!==fn!.param);
      return emit(id,input);
    };
    const body=fn.result==="bool"?predicateBody(fn,call,owner):transform(fn,call);
    const header=(wanted.has(name)?"export ":"")+"function "+name+"("+fn.param+": "+input.replace("&","") +"): "+fn.result;
    outputs.set(name,header+" {\n"+indent(body)+"\n}");
    return name;
  }
  for(const name of wanted)emit(name);
  const source=rustTokens(readFileSync(owner.file,"utf8"),true);
  for(let i=0;i<source.length;i++){
    if(["{","(","["].includes(source[i])){i=groupEnd(source,i)-1;continue;}
    if(source[i]!=="fn"||!outputs.has(source[i+1]))continue;
    const fn=definitions.get(source[i+1])!;
    let start=i;
    while(start>0&&source[start-1].startsWith("//"))start--;
    const end=groupEnd(source,source.indexOf("{",i));
    const row=source.slice(start,end);
    requireCase(row.filter(t=>!t.startsWith("//")).join(" ")===fn.row.join(" "));
    fn.docs.push(...row.filter(t=>t.startsWith("//")));
  }
  const order=[...definitions.keys()].filter(n=>outputs.has(n));
  const ts=['import { scalar as char, bool, str, String } from "@rc2ts/flow";',"",
    ...order.flatMap(name=>[...definitions.get(name)!.docs,outputs.get(name)!,""])].join("\n");
  checkSimilarity(owner.id+" Unicode",order.map(n=>definitions.get(n)!.row.join(" ")).join("\n"),ts);
  return ctx.provide(owner,"case",ts);
}
