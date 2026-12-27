import {ident} from "./byte-scans";
import {sameBinding} from "./input-shapes";
import {internProjection} from "./intern-projection";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {bind,ensure,local,requireType,value,variable,type Locals,type Value} from "./sequence-expr";
import {textSession} from "./text-session";
import {decodeRustBytes} from "./unescape";
import {readDirective,type Directives,type ResolveUse} from "./use";

const reserved=new Set(["Interner","Symbol","Ident","ByteSymbol","kw","assert_eq","Buffer"]);
const labels=new Set(["Symbol","ByteSymbol"]);
const expression=(v:Value)=>labels.has(v.kind)?v.code+".as_u32()":v.code;

export function internTests(tokens:Row,resolver:ResolveUse,compat:string){
  if(!resolver.recordIndex||!tokens.includes("prefill")||!tokens.includes("intern_str")||!tokens.includes("assert_eq"))return;
  const ctx=resolver.recordIndex(),{scope}=ctx;
  const directives:Directives={uses:[],modules:[]};
  if(tokens[0]!=="use")return;
  const pos=readDirective(tokens,0,directives),u=directives.uses[0];
  if(directives.uses.length!==1||u.vis||!u.glob||u.path.join("")!=="super")return;
  const root=scope.find(["Interner"]);ensure(root);const owner=root.owner;
  ensure(owner&&owner.local&&owner!==scope&&resolver.standardPrelude?.([],["test","assert_eq"],[u]));
  const c=new MethodSyntax(tokens.slice(pos));
  c.need("use","crate","::");const session=variable(ident(c));c.need(";");
  const call=scope.find(["crate",session]);ensure(call&&!reserved.has(session)&&sameBinding(scope.find([session]),call));
  const keywords=new Set<string>(),tests:Row=[],names=new Set<string>(),used=new Set<string>();
  let sessionUsed=false;
  function read(row:Row,vars:Locals,scoped:boolean):Value{
    const p=new MethodSyntax(row),id=p.take(),text=stringToken(id);
    if(text!==undefined){p.done();return value("str",JSON.stringify(text));}
    if(id.startsWith('b"')&&id.endsWith('"')){
      p.done();const bytes=decodeRustBytes(id.slice(2,-1));
      return value("bytes","Buffer.from("+JSON.stringify(bytes)+(/[\u0080-\u00ff]/.test(bytes)?', "latin1"':"")+")");
    }
    if(/^\d+$/.test(id)&&Number(id)<=0xffffffff){p.done();return value("u32",String(Number(id)));}
    if(id==="&"){
      const strings=parts(p.group("["),true).map(t=>{const s=stringToken(t[0]);ensure(t.length===1&&s!==undefined);return JSON.stringify(s);});
      p.done();return value("strings","["+strings.join(", ")+"]");
    }
    const call=(base:string,method:string,result:string,...kinds:string[])=>{
      const args=parts(p.group("("),true);
      ensure(args.length===kinds.length);
      return value(result,base+"."+method+"("+args.map((a,i)=>requireType(read(a,vars,scoped),kinds[i])).join(", ")+")");
    };
    let v:Value;
    if(p.accept("::")){
      const member=p.take();
      ensure(reserved.has(id));used.add(id);
      if(id==="kw"){
        const symbol=owner.find([id,member]);ensure(symbol&&sameBinding(scope.find([id,member]),symbol));
        keywords.add(member);v=value("Symbol",id+"."+member);
      }else{
        const b=scope.find([id]);
        ensure(b?.owner===owner&&b.kind==="struct"&&b.name===id&&sameBinding(scope.find(["super",id]),b));
        if(id==="Interner"&&member==="prefill")v=call(id,member,id,"strings","strings");
        else if(labels.has(id)&&member==="new")v=call(id,member,id,"u32");
        else if(labels.has(id)&&member==="intern"&&scoped)v=call(id,member,id,id==="Symbol"?"str":"bytes");
        else if(id==="Ident"&&member==="from_str"&&scoped)v=call(id,member,id,"str");
        else throw SyntaxError("unsupported interner constructor");
      }
    }else v=local(vars,id);
    while(p.accept(".")){
      const member=p.take();
      if(v.kind==="Interner"){
        if(member==="intern_str")v=call(v.code,member,"Symbol","str");
        else if(member==="intern_byte_str")v=call(v.code,member,"ByteSymbol","bytes");
        else if(member==="get_str")v=call(v.code,member,"str","Symbol");
        else if(member==="get_byte_str")v=call(v.code,member,"bytes","ByteSymbol");
        else throw SyntaxError("unsupported interner operation");
      }else if(labels.has(v.kind)&&member==="as_u32")v=call(v.code,member,"u32");
      else if(v.kind==="Ident"&&member==="name")v=value("Symbol",v.code+".name");
      else if(scoped&&v.kind==="Ident"&&member==="without_first_quote")v=call(v.code,member,"Ident");
      else if(scoped&&(v.kind==="Symbol"||v.kind==="Ident")&&member==="as_str")v=call(v.code,member,"str");
      else throw SyntaxError("unsupported symbol operation");
    }
    p.done();return v;
  }
  function statements(row:Row,vars:Locals,scoped=false):string{
    const c=new MethodSyntax(row),out:Row=[];
    while(c.peek()){
      if(c.peek().startsWith("//")){out.push(c.take());continue;}
      if(c.accept(session,"(","||")){
        ensure(!scoped);sessionUsed=true;
        const inner=statements(c.group("{"),new Map(vars),true);
        c.need(")",";");
        out.push(session+"(() => {\n"+indent(inner)+"\n});");
      }else if(c.accept("let")){
        const id=variable(ident(c));ensure(!reserved.has(id)&&id!==session);
        c.need("=");
        const rhs:Row=[];while(!c.accept(";"))rhs.push(c.take());
        const v=read(rhs,vars,scoped);bind(vars,id,v.kind);
        out.push("const "+id+" = "+v.code+";");
      }else{
        c.need("assert_eq","!");
        const args=parts(c.group("("),true);c.need(";");ensure(args.length===2);
        const [left,right]=args.map(a=>read(a,vars,scoped));
        ensure(left.kind===right.kind&&(labels.has(left.kind)||["u32","str"].includes(left.kind)));
        out.push("assert_eq("+expression(left)+", "+expression(right)+");");
      }
    }
    return out.join("\n");
  }
  while(c.peek()){
    if(c.peek().startsWith("//")){tests.push(c.take());continue;}
    c.need("#","[","test","]","fn");
    const id=variable(ident(c));ensure(!reserved.has(id)&&id!==session&&!names.has(id));
    c.need("(",")");names.add(id);
    tests.push("export function "+id+"() {\n"+indent(statements(c.group("{"),new Map()))+"\n}");
  }
  ensure(sessionUsed);
  const spec=internProjection(ctx,owner,compat,!!resolver.cfg?.has("debug_assertions"),keywords);
  const globals=textSession(ctx,session,compat,["crate",session],false,{from:spec,owner});
  return [
    "import { "+[...used].join(", ")+" } from "+JSON.stringify(spec)+";",
    "import { "+session+" } from "+JSON.stringify(globals)+";",
    'import { assert_eq } from '+JSON.stringify(compat)+";","",
    tests.join("\n\n"),"","if (import.meta.main) {",indent([...names].map(n=>n+"();").join("\n")),"}","",
  ].join("\n");
}
