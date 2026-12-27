import {ident} from "./byte-scans";
import {byteWrapper,type API} from "./byte-wrapper";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {testProviderTokens,type RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {readDirective,type Directives,type ResolveUse} from "./use";
import {readFileSync} from "node:fs";

function check(x:unknown):asserts x{
  if(!x)throw SyntaxError("unsupported or unverified byte wrapper test");
}

// Validate the complete loaded provider against this test configuration.
// In particular a cfg(test) replacement of a private method must not
// accidentally exercise the non-test body instead.
function provider(ctx:RecordIndex,tokens:Row,cRuntime:string){
  for(let i=0;i<tokens.length;i++){
    if(tokens[i+1]!=="::"&&tokens[i-1]!==":")continue;
    const id=tokens[i],b=ctx.scope.find([id]);
    if(b?.kind!=="struct"||!b.owner.local)continue;
    check(b.owner!==ctx.scope&&ctx.scope.find(["super",id])?.owner===b.owner&&b.name===id);
    const api=byteWrapper(testProviderTokens(b.owner),b.owner,cRuntime);
    const ts=ctx.load(b.owner);
    check(api.type===id&&ts&&ts.split("\n").filter(l=>!l.trimStart().startsWith("//")).join("\n")===api.ts);
    checkSimilarity(b.owner.id,readFileSync(b.owner.file,"utf8"),ts);
    return {...api,module:ctx.relative(b.owner)};
  }
  throw SyntaxError("missing byte wrapper test provider");
}

type Value={code:string;kind:string};
const reserved=["ffi","str","assert","assert_eq","should_panic"];

function statements(row:Row,api:API,helpers:Set<string>){
  const c=new MethodSyntax(row),locals=new Map<string,string>();
  function expr(expected?:string):Value{
    if(c.accept("!")){
      const v=expr();check(v.kind==="bool");return {kind:"bool",code:"!"+v.code};
    }
    const name=c.take(),literal=stringToken(name);
    if(literal!==undefined)return {kind:"str",code:"new str("+JSON.stringify(literal)+")"};
    if(name.startsWith('c"')){
      const s=stringToken(name.slice(1));check(s!==undefined&&!s.includes("\0"));
      return {kind:"cstr",code:"ffi.literal("+JSON.stringify(s)+")"};
    }
    if(/^\d+$/.test(name)&&Number.isSafeInteger(Number(name)))return {kind:"usize",code:String(Number(name))};
    if(name===api.type){
      c.need("::");
      const method=c.take();
      check(api.methods.get(method)==="new");
      c.need("(");const arg=expr();c.need(")");
      check(arg.kind==="str");
      return {kind:"wrapper",code:api.type+"."+method+"("+arg.code+")"};
    }
    if(name==="ffi"){
      c.need("::","CString","::","new","(");
      const arg=expr();check(arg.kind==="String");
      c.need(")",".","unwrap","(",")");
      return {kind:"owned",code:"ffi.CString.new("+arg.code+").unwrap()"};
    }
    const kind=locals.get(name);check(kind);
    if(!c.accept("."))return {kind,code:name};
    const method=c.take();c.need("(",")");
    const code=name+"."+method+"()";
    if(kind==="wrapper"){
      const result=api.methods.get(method);
      check(result&&["usize","bool","cstr"].includes(result));
      return {kind:result,code};
    }
    if(kind==="owned"&&method==="as_c_str")return {kind:"cstr",code};
    if(kind==="cstr"&&method==="into"&&expected==="wrapper"&&api.methods.has("from"))
      return {kind:"wrapper",code:api.type+".from("+name+")"};
    if(kind==="str"&&method==="to_string")return {kind:"String",code};
    if(kind==="str"&&method==="len"){
      if(!c.accept("+"))return {kind:"usize",code};
      const n=c.take();check(/^\d+$/.test(n)&&Number(n)<=0xffffffff);
      return {kind:"usize",code:code+" + "+Number(n)};
    }
    throw SyntaxError("unsupported byte expression");
  }
  const lines:Row=[];
  while(c.peek()){
    if(c.peek()==="let"||c.peek()==="const"){
      const constant=c.take()==="const",name=c.accept("_")?"_":ident(c);
      check(!locals.has(name)&&!reserved.includes(name)&&name!==api.type);
      let expected="";
      if(constant){c.need(":","&","str");expected="str";}
      else if(c.accept(":")){c.need(api.type);expected="wrapper";}
      c.need("=");
      const v=expr(expected);check(!expected||expected===v.kind);
      c.need(";");
      if(name!=="_")locals.set(name,v.kind);
      const ty=constant?": str":expected?": "+api.type:"";
      lines.push((name==="_"?"":"const "+name+ty+" = ")+v.code+";");
      continue;
    }
    const macro=c.take();check(macro==="assert"||macro==="assert_eq");
    c.need("!","(");
    const a=expr();
    if(macro==="assert"){
      check(a.kind==="bool");helpers.add("assert");
      lines.push("assert("+a.code+");");
    }else{
      c.need(",");
      const b=expr();
      check(a.kind===b.kind&&["usize","bool","cstr"].includes(a.kind));
      if(a.kind==="cstr"){
        helpers.add("assert");
        lines.push("assert("+a.code+".equals("+b.code+"));");
      }else{
        helpers.add("assert_eq");
        lines.push("assert_eq("+a.code+", "+b.code+");");
      }
    }
    c.need(")",";");
  }
  check(lines.length);
  return lines.join("\n");
}

export function byteWrapperTests(tokens:Row,resolver:ResolveUse,compat:string){
  const {cRuntimePath,recordIndex}=resolver;
  if(!cRuntimePath||!recordIndex||!tokens.includes("CString")||!tokens.includes("as_c_str"))return;
  const directives:Directives={uses:[],modules:[]};
  const row=tokens.filter(t=>!t.startsWith("//")),comments=tokens.filter(t=>t.startsWith("//"));
  if(row[0]!=="use")return;
  const i=readDirective(row,0,directives),u=directives.uses[0];
  if(directives.uses.length!==1||u.vis||!u.glob||u.path.join("")!=="super")return;
  const ctx=recordIndex(),scope=ctx.scope;
  check(scope.find(["ffi","CString"])?.external==="alloc::ffi::c_str::CString"&&scope.primitive("str")&&
    resolver.standardPrelude?.([],["assert","assert_eq","test","ToString","Into"],[u]));
  const api=provider(ctx,row,cRuntimePath),helpers=new Set<string>(),names=new Set<string>();
  const c=new MethodSyntax(row.slice(i)),tests:Row=[];
  let panic=false;
  while(c.peek()){
    c.need("#","[","test","]");
    const should=c.accept("#","[","should_panic","]");
    c.need("fn");
    const name=ident(c);
    check(!names.has(name)&&!reserved.includes(name)&&name!==api.type);
    names.add(name);c.need("(",")");
    const body=statements(c.group("{"),api,helpers);
    if(should)panic=true;
    tests.push("export function "+name+"() {\n"+indent(should?"should_panic(() => {\n"+indent(body)+"\n});":body)+"\n}");
  }
  check(names.size);
  const imports=['import { '+api.type+' } from '+JSON.stringify(api.module)+';',
    'import { ffi, Str as str'+(panic?", should_panic":"")+' } from '+JSON.stringify(cRuntimePath)+';'];
  if(helpers.size)imports.push("import { "+[...helpers].join(", ")+" } from "+JSON.stringify(compat)+";");
  return [...comments,...imports,"",tests.join("\n\n"),"","if (import.meta.main) {",
    indent([...names].map(n=>n+"();").join("\n")),"}",""].join("\n");
}
