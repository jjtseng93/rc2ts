import {ident} from "./byte-scans";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {lineExpression,name} from "./line-expr";
import {lineProgram} from "./line-module";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {testProviderTokens} from "./record-index";
import {groupEnd} from "./rust";
import {ensure,requireType,value,type Locals} from "./sequence-expr";
import {textSession} from "./text-session";
import {readDirective,type Directives,type ResolveUse} from "./use";

export function lineTests(tokens:Row,resolver:ResolveUse,compat:string){
  if(!resolver.recordIndex||!["use","as_str","intern","Symbol","assert_eq","||"].every(t=>tokens.includes(t)))return;
  const directives:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="#"&&tokens[i+1]==="!"&&tokens[i+2]==="["){
    const end=groupEnd(tokens,i+2);
    ensure(metadataAttribute(tokens.slice(i+3,end-1),"crate"));i=end;
  }
  while(tokens[i]==="use")i=readDirective(tokens,i,directives);
  const u=directives.uses.find(v=>v.glob),call=directives.uses.find(v=>!v.glob);
  if(directives.uses.length!==2||!u||!call||u.path.join("")!=="super"||u.vis||call.vis)return;
  const ctx=resolver.recordIndex(),scope=ctx.scope,target=tokens.find((t,j)=>tokens[j-1]==="="&&tokens[j+1]==="("&&scope.find([t])?.kind==="fn");
  if(!target)return;
  const owner=scope.find([target])!.owner;
  if(!owner.local||owner===scope||!owner.source().tokens.includes("strip_prefix"))return;
  ensure(resolver.standardPrelude?.([],["test","assert_eq"],[u])&&sameBinding(scope.find([call.local]),scope.find(call.path)!));
  const session=name(call.local),sessionSpec=textSession(ctx,session,compat,call.path,true);
  const {env,ts,specs}=lineProgram(testProviderTokens(owner),ctx,owner,compat);
  const strip=(s:string)=>s.split("\n").filter(l=>l.trim()&&!l.trimStart().startsWith("//")).join("\n");
  const loaded=ctx.load(owner);ensure(loaded&&strip(loaded)===strip(ts));
  const symbol=owner.find(["Symbol"]);
  ensure(symbol&&sameBinding(scope.find(["Symbol"]),symbol));
  const c=new MethodSyntax(tokens.slice(i)),tests:Row=[],names=new Set<string>(),used=new Set<string>(),enums=new Set<string>();
  while(c.peek()){
    c.need("#","[","test","]","fn");
    const id=name(ident(c));ensure(!names.has(id)&&!env.fn.has(id)&&id!==session);names.add(id);
    c.need("(",")","{",session,"(","||","{");
    const lines:Row=[],vars:Locals=new Map();
    while(c.peek()!=="}"){
      if(c.accept("let")){
        const local=name(ident(c));c.need("=");
        const old=vars.get(local),code=old?"$"+old.code:local;
        const text=stringToken(c.peek());
        if(text!==undefined){
          c.take();lines.push("const "+code+" = "+JSON.stringify(text)+";");vars.set(local,value("str",code));
        }else{
          const fn=c.take(),sig=env.fn.get(fn),args=parts(c.group("("),true);
          ensure(sig?.public&&sig.result==="Symbol"&&scope.find([fn])?.owner===owner&&!vars.has(fn));
          used.add(fn);
          for(const arg of args)if(specs.has(arg[0])){
            const b=owner.find([arg[0]]);ensure(b&&sameBinding(scope.find([arg[0]]),b));enums.add(arg[0]);
          }
          const v=lineExpression(env,vars,[fn,"(",...args.flatMap(a=>[...a,","]),")"]);
          lines.push("const "+code+" = "+requireType(v,"Symbol")+";");vars.set(local,value("Symbol",code));
        }
        c.need(";");
      }else{
        c.need("assert_eq","!","(");
        const v=vars.get(c.take());ensure(v?.kind==="Symbol");
        c.need(".","as_str","(",")",",");
        const text=stringToken(c.take());ensure(text!==undefined);c.need(")",";");
        lines.push("assert_eq("+v.code+", "+JSON.stringify(text)+");");
      }
    }
    c.need("}",")");c.accept(";");c.need("}");
    tests.push("export function "+id+"() {\n    using $scope = "+session+"();\n"+indent(lines.join("\n"))+"\n}");
  }
  ensure(used.size&&enums.size);
  return [
    "import { "+session+" } from "+JSON.stringify(sessionSpec)+";",
    "import { "+[...used].join(", ")+" } from "+JSON.stringify(ctx.relative(owner))+";",
    ...[...enums].map(id=>"import { "+id+" } from "+JSON.stringify(specs.get(id))+";"),
    "import { Symbol, assert_eq } from "+JSON.stringify(compat)+";","",
    tests.join("\n\n"),"","if (import.meta.main) {",indent([...names].map(n=>n+"();").join("\n")),"}","",
  ].join("\n");
}
