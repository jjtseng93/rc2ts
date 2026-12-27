import {ident} from "./byte-scans";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {testProviderTokens} from "./record-index";
import {shape} from "./record-repetitions";
import {candidate,ensure,option,read,requireType,symbols,variable,type Locals} from "./sequence-expr";
import {sequenceProgram} from "./sequence-functions";
import {textSession} from "./text-session";
import {readDirective,type Directives,type ResolveUse} from "./use";

export function sequenceTests(tokens:Row,resolver:ResolveUse,compat:string){
  if(!resolver.recordIndex||!tokens.includes("from_u32")||!tokens.includes("filter_map")||!tokens.includes("assert_eq"))return;
  const directives:Directives={uses:[],modules:[]};
  if(tokens[0]!=="use")return;
  const start=readDirective(tokens,0,directives),u=directives.uses[0];
  if(directives.uses.length!==1||u.vis||!u.glob||u.path.join("")!=="super")return;
  const ctx=resolver.recordIndex(),scope=ctx.scope;
  ensure(resolver.standardPrelude?.([],["Some","None","vec","test","assert_eq","assert_ne","ToString"],[u])&&
    ["usize","u32","char"].every(id=>scope.primitive(id)));
  const target=tokens.find((id,i)=>tokens[i+1]==="("&&tokens[i-1]==="("&&tokens[i-2]==="!"&&scope.find([id])?.kind==="fn");
  ensure(target);
  const owner=scope.find([target])!.owner;
  ensure(owner.local&&owner!==scope);
  const {ts,env}=sequenceProgram(testProviderTokens(owner),owner,!!resolver.cfg?.has("debug_assertions"),compat);
  const strip=(s:string)=>s.split("\n").filter(l=>l.trim()&&!l.trimStart().startsWith("//")).join("\n");
  const loaded=ctx.load(owner);ensure(loaded&&strip(loaded)===strip(ts));
  const used=new Set<string>(),names=new Set<string>(),helpers=new Set<string>();
  env.helpers=helpers;
  let session="",spec="";
  const tests:Row=[];
  function statements(row:Row,vars:Locals,scoped=false):string{
    const lines:Row=[],c=new MethodSyntax(row);
    while(c.peek()){
      if(c.peek().startsWith("//")){lines.push(c.take());continue;}
      if(c.accept("use","crate","::")){
        ensure(!scoped&&!session);
        session=variable(ident(c));spec=textSession(ctx,session,compat);
        c.need(";",session,"(","||");
        const inside=statements(c.group("{"),new Map(vars),true);
        c.need(")");c.accept(";");
        lines.push(session+"(() => {\n"+indent(inside)+"\n});");
      }else if(c.accept("for")){
        const id=variable(ident(c));
        c.need("in","(","0","..","char","::","MAX","as","u32",")",".","filter_map","(","char","::","from_u32",")",".","map","(","|");
        const input=ident(c);c.need("|",input,".","to_string","(",")",")");
        const nested=new Map(vars);
        ensure(!vars.has(id)&&id!==input);nested.set(id,{code:id,kind:"str"});
        const body=statements(c.group("{"),nested,scoped);
        lines.push("for (let "+input+" = 0; "+input+" < 0x10ffff; "+input+"++) {",
          "    if ("+input+" >= 0xd800 && "+input+" <= 0xdfff) continue;",
          "    const "+id+" = String.fromCodePoint("+input+");",indent(body),"}");
      }else if(c.accept("let")){
        const id=variable(ident(c));c.need("=");
        const old=vars.get(id),code=old?"$"+old.code:id;
        if(c.accept("vec","!")){
          ensure(scoped);helpers.add("Symbol");
          const values=parts(c.group("[")).map(r=>{
            ensure(r.length===6&&r.slice(0,4).join("")==="Symbol::intern("&&r[5]===")");
            const text=stringToken(r[4]);ensure(text!==undefined);
            return "Symbol.intern("+JSON.stringify(text)+")";
          });
          lines.push("const "+code+" = ["+values.join(", ")+"];");
          vars.set(id,{code,kind:symbols});
        }else{
          const text=stringToken(c.take());ensure(text!==undefined);
          lines.push("const "+code+" = "+JSON.stringify(text)+";");
          vars.set(id,{code,kind:"str"});
        }
        c.need(";");
      }else{
        const call=c.take();ensure(["assert_eq","assert_ne"].includes(call));helpers.add(call);c.need("!");
        const args=parts(c.group("("),true);c.need(";");
        ensure(args.length===2);
        const id=args[0][0],binding=scope.find([id]),fn=env.functions.get(id);
        ensure(binding&&fn?.public&&binding.owner===owner&&binding.name===id&&sameBinding(scope.find(["super",id]),binding)&&
          !vars.has(id)&&[candidate,option].includes(fn.result));
        used.add(id);
        const replacements=new Map(vars);
        function normalize(r:Row){
          const out:Row=[];
          for(let i=0;i<r.length;){
            if(shape(r.slice(i,i+5),"&@v[..]")&&vars.get(r[i+1])?.kind==="str"){out.push(r[i+1]);i+=5;}
            else if(r[i]==="Symbol"){
              ensure(scoped&&r.slice(i,i+4).join("")==="Symbol::intern("&&r[i+5]===")");
              const text=stringToken(r[i+4]),key="$"+i;ensure(text!==undefined);
              helpers.add("Symbol");out.push(key);
              replacements.set(key,{kind:"Symbol",code:"Symbol.intern("+JSON.stringify(text)+")"});
              i+=6;
            }else out.push(r[i++]);
          }
          return read(env,replacements,out);
        }
        const a=normalize(args[0]),b=normalize(args[1]);
        ensure(b.kind==="None"||b.kind===fn.result);
        lines.push(call+"("+requireType(a,fn.result)+", "+b.code+");");
      }
    }
    return lines.join("\n");
  }
  const c=new MethodSyntax(tokens.slice(start));
  while(c.peek()){
    c.need("#","[","test","]","fn");const id=variable(ident(c));
    ensure(!names.has(id)&&!env.functions.has(id));names.add(id);c.need("(",")");
    tests.push("export function "+id+"() {\n"+indent(statements(c.group("{"),new Map()))+"\n}");
  }
  ensure(used.size&&(!session||!names.has(session)&&!used.has(session)));
  return [
    "import { "+[...used].join(", ")+" } from "+JSON.stringify(ctx.relative(owner))+";",
    ...(session?["import { "+session+" } from "+JSON.stringify(spec)+";"]:[]),
    "import { "+[...helpers].join(", ")+" } from "+JSON.stringify(compat)+";","",
    tests.join("\n\n"),"","if (import.meta.main) {",indent([...names].map(n=>n+"();").join("\n")),"}","",
  ].join("\n");
}
