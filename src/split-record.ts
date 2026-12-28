// Rust let bindings can shadow earlier inputs. A captured None arm must
// see the previous binding, not a new JS const in the temporal dead zone.
import {readFileSync} from "node:fs";
import {ident,literal} from "./byte-scans";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {metadata,shape} from "./record-repetitions";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {readDirective,type Directives,type ResolveUse} from "./use";

export type SplitLocals=Map<string,{id:string;optional:boolean}>;
export type SplitPair={code:string;optional:boolean[]};
type Fields=Map<string,boolean>;
const reserved=new Set(["Some","None","Option","str","assert","match","quoted","console","Bun"]);
function check(x:unknown):asserts x{
  if(!x)throw SyntaxError("unverified borrowed string split");
}
function name(id:string){
  check(typeName(id)===id&&!reserved.has(id));
  return id;
}
function get(vars:SplitLocals,id:string){
  const x=vars.get(id);check(x);return x;
}
function variable(vars:SplitLocals,id:string,optional:boolean){
  const old=vars.get(id),next=old?"$"+old.id:name(id);
  vars.set(id,{id:next,optional});
  return next;
}

function result(tokens:Row,vars:SplitLocals):SplitPair{
  if(tokens[0]==="match")return splitBranch(tokens,vars);
  const c=new MethodSyntax(tokens),values=parts(c.group("("));
  c.done();check(values.length===2);
  const optional:boolean[]=[];
  const output=values.map(item=>{
    if(item.length===1&&item[0]==="None"){optional.push(true);return "None";}
    const some=shape(item,"Some(@value)");
    check(some||item.length===1);
    const x=get(vars,some?some.value:item[0]);
    check(!some||!x.optional);
    optional.push(!!some||x.optional);
    return some?"Some("+x.id+")":x.id;
  });
  return {code:"["+output.join(", ")+"]",optional};
}

export function splitBranch(row:Row,vars:SplitLocals,render?:typeof result):SplitPair{
  const c=new MethodSyntax(row);
  c.need("match");
  const x=get(vars,ident(c));
  let source=x.id;
  if(!x.optional){
    c.need(".","split_once","(");
    const separator=literal(c.take());c.need(")");
    source="str.split_once("+x.id+", "+separator+")";
  }
  const tags=new Set<string>(),lines:Row=[];
  const choices=new Map<string,string>();
  let optional:boolean[]|undefined;
  for(const arm of parts(c.group("{"),true)){
    const a=new MethodSyntax(arm),tag=a.take(),locals=new Map(vars);
    check(!tags.has(tag));tags.add(tag);
    let args="()",bind="";
    if(tag==="Some"){
      a.need("(");
      const bindings=x.optional?[ident(a)]:parts(a.group("(")).map(p=>{check(p.length===1);return p[0];});
      a.need(")");
      check(bindings.length===(x.optional?1:2)&&new Set(bindings).size===bindings.length);
      for(const id of bindings)locals.set(name(id),{id,optional:false});
      bind=x.optional?bindings[0]:"["+bindings.join(", ")+"]";
      args=x.optional?bindings[0]:"(["+bindings.join(", ")+"])";
    }else check(tag==="None");
    a.need("=>");
    const value=(render??result)(a.rest(),locals);
    if(optional)check(value.optional.every((v,i)=>v===optional![i]));
    optional=value.optional;
    if(render){
      const code=value.code.startsWith("{")?value.code:"return "+value.code+" as const;";
      choices.set(tag,bind?"{\n"+indent("const "+bind+" = $pair;\n"+code)+"\n}":code);
    }else lines.push(tag+": "+args+" => "+value.code+",");
  }
  c.done();check(optional&&tags.size===2);
  // Keep a guarded, owned match local to the caller. The two arm closures
  // would otherwise share an indirect dispatch site across multiple calls.
  if(render){
    lines.push("const $pair = "+source+";","if ($pair === None) "+choices.get("None"),choices.get("Some")!);
    return {code:"(() => {\n"+indent(lines.join("\n"))+"\n})()",optional};
  }
  return {code:"match("+source+", {\n"+indent(lines.join("\n"))+"\n})",optional};
}

export function functionComments(scope:RecordScope,fn:Row){
  const all=rustTokens(readFileSync(scope.file,"utf8"),true);
  const notes=new Map<number,Row>(),docs:Row=[];
  let found=false;
  for(let i=0;i<all.length;i++){
    if(["(","{","["].includes(all[i])){i=groupEnd(all,i)-1;continue;}
    if(all[i]!=="fn"||all[i+1]!==fn[1])continue;
    check(!found);found=true;
    let j=i;
    while(j&&all[j-1].startsWith("///"))j--;
    docs.push(...all.slice(j,i));j=i;
    for(let at=0;at<fn.length;at++){
      const lines:Row=[];
      while(all[j]?.startsWith("//"))lines.push(all[j++]);
      if(lines.length)notes.set(at,lines);
      check(all[j++]===fn[at]);
    }
  }
  check(found);
  return {docs,notes};
}

export function splitFunction(scope:RecordScope,fn:Row,record:string,fields:Fields){
  const start=fn.indexOf("{"),h=shape(fn.slice(0,start),"fn @id(@arg:&str)->@record<'_>",{record});
  check(h&&groupEnd(fn,start)===fn.length&&h.id!==h.arg);
  const {docs,notes}=functionComments(scope,fn),lines:Row=[],vars:SplitLocals=new Map();
  const arg=variable(vars,h.arg,false);
  for(let i=start+1;i<fn.length-1;){
    if(notes.has(i)){lines.push(...notes.get(i)!);notes.delete(i);}
    if(fn[i]==="let"){
      const target=fn[i+1],end=fn.indexOf(";",i);
      check(end>i);
      if(target==="("){
        const close=groupEnd(fn,i+1),pair=parts(fn.slice(i+2,close-1));
        check(fn[close]==="="&&pair.length===2&&pair[0][0]!==pair[1][0]&&pair.every(v=>v.length===1));
        const expr=splitBranch(fn.slice(close+1,end),vars);
        const keys=pair.map((p,j)=>variable(vars,p[0],expr.optional[j]));
        lines.push("const ["+keys.join(", ")+"] = "+expr.code+";");
      }else{
        check(end===i+4&&fn[i+2]==="=");
        const value=get(vars,fn[i+3]);
        lines.push("const "+variable(vars,target,value.optional)+" = "+value.id+";");
      }
      i=end+1;
    }else{
      check(fn[i]===record&&fn[i+1]==="{"&&groupEnd(fn,i+1)===fn.length-1);
      const assigned=new Set<string>();
      const bindings=parts(fn.slice(i+2,-2)).map(p=>{
        const [field,colon,id]=p;
        check((p.length===1||p.length===3&&colon===":")&&!assigned.has(field));
        const value=get(vars,id??field);
        check(fields.get(field)===value.optional);
        assigned.add(field);
        return field===value.id?field:field+": "+value.id;
      });
      check(assigned.size===fields.size);
      lines.push("return { "+bindings.join(", ")+" };");
      i=fn.length-1;
    }
  }
  check(!notes.size&&lines.at(-1)?.startsWith("return "));
  return [...docs,"export function "+name(h.id)+"("+arg+": str): "+record+" {",indent(lines.join("\n")),"}"].join("\n");
}

function api(ctx:RecordIndex,d:Directives){
  const uses=d.uses.map(u=>{
    const b=ctx.scope.find([u.local]);
    check(!u.vis&&!u.extern&&!u.glob&&b?.owner.local&&b.owner!==ctx.scope&&b.name===u.local&&sameBinding(ctx.scope.find(u.path),b));
    return b;
  });
  const fn=uses.find(x=>x.kind==="fn"),rec=uses.find(x=>x.kind==="struct");
  check(uses.length===2&&fn&&rec&&fn.owner===rec.owner);
  const scope=fn.owner,{items}=scope.source(),s=items.get(rec.name),func=items.get(fn.name);
  check(s&&func&&ctx.scope.accessible(scope,s.vis)&&ctx.scope.accessible(scope,func.vis)&&!func.start&&!s.vis&&metadata(s.attrs)&&s.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq"))&&
    scope.primitive("str")&&["Option","Some","None","PartialEq"].every(id=>scope.prelude(id))&&
    sameBinding(scope.find([rec.name]),rec)&&sameBinding(scope.find([fn.name]),fn));
  const open=s.row.indexOf("{",s.start),record=name(rec.name);
  const h=shape(s.row.slice(s.start,open),"struct @record<'@region>",{record});
  check(h&&groupEnd(s.row,open)===s.row.length);
  const fields:Fields=new Map(),output:Row=[];
  for(const [key,f] of recordFields(s.row.slice(open+1,-1))){
    const t=f.type.join(""),borrow="&'"+h.region+"str";
    check(ctx.scope.accessible(scope,f.vis)&&!f.vis&&!f.initial&&(t===borrow||t==="Option<"+borrow+">"));
    fields.set(key,t!==borrow);
    output.push(key+": "+(t===borrow?"str":"Option<str>")+",");
  }
  const ts=['import { Option, str, Some, None, match } from "@rc2ts/host";',"",
    "export interface "+record+" {",indent(output.join("\n")),"}","",
    splitFunction(scope,func.row,record,fields),""].join("\n");
  checkSimilarity(scope.id+" split",s.row.join(" ")+"\n"+func.row.join(" "),ts);
  return {record,fields,fn:fn.name,spec:ctx.provide(scope,"split",ts)};
}

function testPair(row:Row,alias:string,fields:Fields){
  const c=new MethodSyntax(row);
  const pair=parts(c.group("("));c.done();
  check(pair.length===2&&pair[0].length===1);
  const input=stringToken(pair[0][0]);check(input!==undefined);
  const v=new MethodSyntax(pair[1]),seen=new Set<string>();
  v.need(alias);
  const props=parts(v.group("{")).map(p=>{
    const [key,colon,...value]=p;
    check(colon===":"&&fields.has(key)&&!seen.has(key));seen.add(key);
    if(fields.get(key)){
      if(value.length===1&&value[0]==="None")return key+": None";
      check(value.length===4&&value[0]==="Some"&&value[1]==="("&&value[3]===")");
      const text=stringToken(value[2]);check(text!==undefined);
      return key+": Some("+JSON.stringify(text)+")";
    }
    const text=stringToken(value[0]);check(value.length===1&&text!==undefined);
    return key+": "+JSON.stringify(text);
  });
  v.done();check(seen.size===fields.size);
  return "["+JSON.stringify(input)+", { "+props.join(", ")+" }],";
}

export function splitRecordTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("ref")||!tokens.includes("as")||!tokens.includes("for"))return;
  const d:Directives={uses:[],modules:[]},row=tokens.filter(t=>!t.startsWith("//"));
  let i=0;
  while(row[i]==="use")i=readDirective(row,i,d);
  if(d.uses.length!==2||!row.slice(i).includes("use"))return;
  check(resolver.standardPrelude?.([],["Some","None","println","assert_eq","test"],[]));
  const {record,fn,fields,spec}=api(resolver.recordIndex(),d);
  const c=new MethodSyntax(row.slice(i));
  c.need("#","[","test","]","fn");const test=name(ident(c));
  c.need("(",")","{","use",record,"as");const alias=name(ident(c));
  c.need(";","let");const cases=name(ident(c));c.need("=","&");
  const values=parts(c.group("[")).map(p=>testPair(p,alias,fields));
  c.need(";","for","&","(");const value=name(ident(c));c.need(",","ref");
  const expected=name(ident(c));c.need(")","in",cases,"{");
  const print=c.accept("println","!","(");
  if(print){
    check(stringToken(c.take())==="{"+value+":?}");
    c.need(")",";");
  }
  c.need("let");
  const actual=name(ident(c));
  c.need("=",fn,"(",value,")",";","assert_eq","!","(","&",actual,",",expected,")",";","}","}");
  c.done();
  const ids=[fn,record,alias,cases,value,expected,actual,test];
  check(new Set(ids).size===ids.length);
  const notes=tokens.filter(t=>t.startsWith("//"));
  return [
    "import { "+record+" as "+alias+", "+fn+" } from "+JSON.stringify(spec)+";",
    'import { str, Some, None, assert'+(print?", quoted":"")+' } from "@rc2ts/host";',"",
    "export function "+test+"() {",...notes.map(t=>"    "+t),
    "    const "+cases+": [str, "+alias+"][] = [",indent(indent(values.join("\n"))),"    ];","",
    "    for (const ["+value+", "+expected+"] of "+cases+") {",
    ...(print?["        console.log(quoted("+value+"));"]:[]),
    "        const "+actual+" = "+fn+"("+value+");",
    "        assert(Bun.deepEquals("+actual+", "+expected+", true));",
    "    }","}","","if (import.meta.main) "+test+"();","",
  ].join("\n");
}
