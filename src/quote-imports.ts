// Interpret the small syn::Parse / quote! subset used by declaration macros.
// Unsupported programs fall back to evidence-only discovery. No JS eval, Rust
// execution, or dispatch by crate, filename, macro name or generated type.
import { groupEnd } from "./rust";
import { visibility } from "./use";

const unsupported=Symbol("unsupported syntax");
// Decline an unfamiliar template without swallowing malformed Rust inputs.
export function tryTemplate<T>(run:()=>T):T|undefined {
  try { return run(); }
  catch (e) { if (e!==unsupported) throw e; }
}
const ident=/^(?:r#)?[\p{ID_Start}_][\p{ID_Continue}_]*$/u;
class Cursor {
  pos=0;
  constructor(readonly tokens:string[]){}
  peek(offset=0){ return this.tokens[this.pos+offset]; }
  done(){ return this.pos===this.tokens.length; }
  take(...words:string[]) {
    if (!words.every((w,i)=>this.peek(i)===w)) return false;
    this.pos+=words.length;
    return true;
  }
  expect(...words:string[]) {
    if (!this.take(...words)) throw unsupported;
  }
  word() {
    if (!ident.test(this.peek() ?? "")) throw unsupported;
    return this.tokens[this.pos++];
  }
  group(open:string) {
    if (this.peek()!==open) throw unsupported;
    const start=this.pos;
    this.pos=groupEnd(this.tokens,start);
    return this.tokens.slice(start+1,this.pos-1);
  }
  attrs() {
    const start=this.pos;
    while (this.take("#")) this.group("[");
    return this.tokens.slice(start,this.pos);
  }
}

type Env=Map<string,string[]>;
type Action=(env:Env,attr:string[])=>void;
export function interpolate(template:string[],env:Env) {
  const out:string[]=[];
  for (let i=0;i<template.length;i++) {
    if (template[i]!=="#" || template[i+1]==="[") { out.push(template[i]); continue; }
    const repeat=template[i+1]==="(";
    if (repeat) {
      if (template[i+2]!=="#" || template[i+4]!==")" || template[i+5]!=="*") throw unsupported;
      i+=2;
    }
    const value=env.get(template[++i]);
    if (!value) throw unsupported;
    for (const token of value) out.push(token);
    if (repeat) i+=2;
  }
  return out;
}
function quoted(code:Cursor) {
  code.expect("quote","!");
  return code.group("{");
}

function readAttributeCases(code:Cursor) {
  const actions=new Map<string,Action[]>();
  code.expect(".","retain","(","|");
  const attr=code.word();
  code.expect("|","match",attr,".","path","(",")",".","get_ident","(",")","{","Some","(");
  const key=code.word();
  code.expect(")","=>","match","&","*",key,".","to_string","(",")","{");
  while (code.peek()?.startsWith('"')) {
    const name=JSON.parse(code.tokens[code.pos++]);
    code.expect("=>");
    const arm=new Cursor(code.group("{"));
    const steps:Action[]=[];
    while (!arm.take("false")) {
      if (arm.take("let","Meta","::","NameValue","(","MetaNameValue","{","value",":","Expr","::","Lit","(")) {
        const lit=arm.word();
        arm.expect(")",",","..","}",")","=","&",attr,".","meta","else");
        const fail=arm.group("{");
        arm.expect(";","if","let","Some","(");
        arm.word();
        arm.expect(")","=");
        const target=arm.word();
        arm.expect(".","replace","(",lit,".","lit",".","clone","(",")",")");
        const duplicate=arm.group("{");
        if (![fail,duplicate].every(t=>t[0]==="panic" && t[1]==="!")) throw unsupported;
        steps.push((env,a)=>{
          if (a[1]!=="=" || !a[2]) throw new SyntaxError("屬性需要常值 "+name);
          if (env.get(target)?.length) throw new SyntaxError("重複屬性 "+name);
          if (a.length!==3) throw unsupported;
          const literal=a[2];
          if (!/^(?:0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*|"(?:[^"\\]|\\.)*")$/.test(literal)) throw unsupported;
          env.set(target,[literal]);
        });
      } else {
        const target=arm.word();
        arm.expect("=");
        const value=arm.take("true") ? ["true"] : quoted(arm);
        arm.expect(";");
        steps.push(env=>{ env.set(target,interpolate(value,env)); });
      }
    }
    if (!arm.done()) throw unsupported;
    actions.set(name,steps);
    code.take(",");
  }
  code.expect("_","=>","true",",","}",",","_","=>","true",",","}",")",";");
  return actions;
}

function parseField(code:Cursor,stream:string) {
  code.expect("let");
  code.take("mut");
  const key=code.word();
  if (code.take(":")) {
    const type=code.word();
    code.expect("=",stream,".","parse","(",")","?",";");
    return {key,type};
  }
  code.expect("=",stream,".","call","(","Attribute","::","parse_outer",")","?",";");
  return {key,type:"attrs"};
}
function token(code:Cursor,stream:string) {
  code.expect(stream,".","parse","::","<","Token","!","[");
  const word=code.tokens[code.pos++];
  code.expect("]",">","(",")","?",";");
  return word;
}

function compileParser(code:Cursor,stream:string) {
  const attrs=parseField(code,stream), vis=parseField(code,stream);
  const keyword=token(code,stream);
  const id=parseField(code,stream);
  if (attrs.type!=="attrs" || vis.type!=="Visibility" || id.type!=="Ident") throw unsupported;
  code.expect("let");
  const inner=code.word();
  code.expect(";","braced","!","(",inner,"in",stream,")",";");
  const initial:Env=new Map();
  while (code.take("let","mut")) {
    const key=code.word();
    if (code.take(":")) code.expect("Option","<","Lit",">");
    code.expect("=");
    if (code.take("None") || code.take("Vec","::","new","(",")")) initial.set(key,[]);
    else if (code.take("false")) initial.set(key,["false"]);
    else initial.set(key,interpolate(quoted(code),initial));
    code.expect(";");
  }
  code.expect(attrs.key);
  const actions=readAttributeCases(code);
  code.expect("loop","{","if",inner,".","is_empty","(",")","{","break",";","}");
  const subAttrs=parseField(code,inner);
  const subKeyword=token(code,inner);
  const subName=parseField(code,inner);
  const assign=token(code,inner);
  const subValue=parseField(code,inner);
  const separator=token(code,inner);
  if (subAttrs.type!=="attrs" || subName.type!=="Ident" || subValue.type!=="Expr" || separator!==";") throw unsupported;
  const list=code.word();
  code.expect(".","push","(");
  const item=quoted(code);
  code.expect(")",";","}");
  const lets:((env:Env)=>void)[]=[];
  while (code.take("let")) {
    const key=code.word();
    code.expect("=");
    if (code.take("if")) {
      const flag=code.word();
      code.expect("{");
      const yes=quoted(code);
      code.expect("}","else","{");
      const no=quoted(code);
      code.expect("}");
      lets.push(env=>{
        const test=env.get(flag)?.[0];
        if (test!=="true" && test!=="false") throw unsupported;
        env.set(key,interpolate(test==="true"?yes:no,env));
      });
    } else if (code.peek()==="quote") {
      const q=quoted(code);
      lets.push(env=>{env.set(key,interpolate(q,env));});
    } else {
      const variable=code.word();
      code.expect(".","unwrap_or_else","(","||","Lit","::");
      const type=code.word();
      if (type!=="Str" && type!=="Int") throw unsupported;
      code.expect("(","Lit"+type,"::","new","(");
      const value=code.tokens[code.pos++];
      if (!value.startsWith('"')) throw unsupported;
      code.expect(",","Span","::","call_site","(",")",")",")",")");
      lets.push(env=>{
        const supplied=env.get(variable);
        if (!supplied) throw unsupported;
        env.set(key,supplied.length ? supplied : [type==="Int"?JSON.parse(value):value]);
      });
    }
    code.expect(";");
  }
  code.expect("Ok","(","Self","(");
  const template=quoted(code);
  code.expect(")",")");
  if (!code.done()) throw unsupported;

  return (args:string[])=>{
    const input=new Cursor(args);
    const env=new Map(initial);
    const retained:string[]=[];
    while (input.take("#")) {
      const a=input.group("[");
      const steps=a[1]==="::" ? undefined : actions.get(a[0]);
      if (!steps) retained.push("#","[",...a,"]");
      else for (const run of steps) run(env,a);
    }
    env.set(attrs.key,retained);
    const end=visibility(args,input.pos).end;
    env.set(vis.key,args.slice(input.pos,end));
    input.pos=end;
    input.expect(keyword);
    env.set(id.key,[input.word()]);
    const body=new Cursor(input.group("{"));
    if (!input.done()) throw unsupported;
    const items:string[]=[];
    while (!body.done()) {
      const row=new Map(env);
      row.set(subAttrs.key,body.attrs());
      body.expect(subKeyword);
      row.set(subName.key,[body.word()]);
      body.expect(assign);
      const start=body.pos;
      while (!body.done() && body.peek()!==separator) {
        if (["(","[","{"].includes(body.peek())) body.group(body.peek());
        else body.pos++;
      }
      if (start===body.pos) throw new SyntaxError("缺少常數值");
      row.set(subValue.key,body.tokens.slice(start,body.pos));
      body.expect(separator);
      items.push(...interpolate(item,row));
    }
    env.set(list,items);
    for (const run of lets) run(env);
    return interpolate(template,env);
  };
}

export function quoteExpander(tokens:string[],fn:string) {
  const start=tokens.findIndex((t,i)=>t==="fn" && tokens[i+1]===fn);
  if (start<0) return;
  try {
    const entry=new Cursor(tokens.slice(start+2));
    const arg=entry.group("(")[0];
    entry.expect("->");
    entry.take("proc_macro","::");
    entry.expect("TokenStream");
    const call=new Cursor(entry.group("{"));
    call.expect("let");
    const value=call.word();
    call.expect("=","parse_macro_input","!","(",arg,"as");
    const type=call.word();
    call.expect(")",";",value,".","0",".","into","(",")");
    if (!call.done()) return;
    const parser=tokens.findIndex((t,i)=>t==="impl" && tokens[i+1]==="Parse" && tokens[i+2]==="for" && tokens[i+3]===type);
    if (parser<0) return;
    const impl=new Cursor(tokens.slice(parser+4));
    impl.expect("{","fn","parse","(");
    const stream=impl.word();
    impl.expect(":","ParseStream","<","'","_",">",")","->","Result","<","Self",">");
    const parserBody=impl.group("{");
    const expand=compileParser(new Cursor(parserBody),stream);
    // Candidate discovery only. Verify actual directives after interpolation.
    const imports=parserBody.some((token,i)=>token==="quote" && parserBody[i+1]==="!" &&
      parserBody.slice(i+3,groupEnd(parserBody,i+2)-1).includes("use"));
    return Object.assign((args:string[])=>tryTemplate(()=>expand(args)),{imports});
  } catch (e) { if (e!==unsupported) throw e; }
}
