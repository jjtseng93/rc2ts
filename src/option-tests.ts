import {ident} from "./byte-scans";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {simpleName,stringArg} from "./option-helpers";
import {optionInputs} from "./option-inputs";
import {optionProgram} from "./option-record";
import {indent} from "./record-code";
import {testProviderTokens} from "./record-index";
import {ensure} from "./sequence-expr";
import {readDirective,type Directives,type ResolveUse} from "./use";

type Binding={kind:string;code:string};
function expected(c:MethodSyntax,type:string){
  if(type==="String")return stringArg(c);
  if(c.accept("None"))return "None";
  c.need("Some","(");
  let code:string;
  if(type==="Option<PathBuf>"){
    c.need("PathBuf","::","from","(");code="PathBuf.from("+stringArg(c)+")";c.need(")");
  }else{
    ensure(type==="Option<String>");
    code=stringArg(c);c.need(".","to_string","(",")");
  }
  c.need(")");return "Some("+code+")";
}

export function optionTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["EarlyDiagCtxt","cancel","UnstableOptions","PathBuf"].every(k=>tokens.includes(k)))return;
  const ctx=resolver.recordIndex(),scope=ctx.scope,d:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="use")i=readDirective(tokens,i,d);
  if(d.uses.length!==4)return;
  ensure(resolver.standardPrelude?.([],["Default","ToString","Some","None","assert_eq","assert","test"],[]));
  const inputs=optionInputs(scope,d.uses,true),fn=[...inputs.values()].find(b=>b.kind==="fn");
  ensure(fn&&fn.owner.local&&fn.owner!==scope);
  const owner=fn.owner,provider=optionProgram(testProviderTokens(owner),owner);
  for(const [id,b] of inputs)if(b!==fn)ensure(sameBinding(owner.find([id]),b));
  const strip=(ts:string)=>ts.split("\n").filter(s=>s.trim()&&!s.trimStart().startsWith("//")).join("\n");
  const loaded=ctx.load(owner);ensure(fn.name===provider.id&&loaded&&strip(loaded)===strip(provider.ts));
  const names=new Set<string>(),functions:Row=[],c=new MethodSyntax(tokens.slice(i));
  while(c.peek()){
    while(c.peek()?.startsWith("//"))functions.push(c.take());
    c.need("#","[","test","]","fn");
    const id=simpleName(ident(c));ensure(!names.has(id)&&id!==fn.name);names.add(id);
    c.need("(",")","{");
    const vars=new Map<string,Binding>(),lines:Row=[];
    const get=(id:string,kind:string)=>{
      const v=vars.get(id);ensure(v?.kind===kind);return v.code;
    };
    while(c.peek()!=="}"){
      if(c.peek().startsWith("//")){lines.push(c.take());continue;}
      if(c.accept("let")){
        if(c.accept("_","=")){
          const target=ident(c),code=get(target,"err");
          c.need(".","map_err","(","|");const arg=simpleName(ident(c));c.need("|",arg,".","cancel","(",")",")",";");
          lines.push("if (!"+code+".ok) "+code+".error.cancel();");vars.set(target,{kind:"consumed",code});continue;
        }
        const key=simpleName(ident(c)),old=vars.get(key),code=old?"$"+old.code:key;
        ensure(!old||old.kind==="record"||old.kind==="consumed");c.need("=");
        let value:string,kind:string;
        if(c.accept("EarlyDiagCtxt","::","new","(")){
          c.need("<","_",">","::","default","(",")",")");
          value="new EarlyDiagCtxt()";kind="dcx";
        }else if(c.accept("&","UnstableOptions")){
          kind="opts";
          if(c.accept("::","default","(",")"))value="new UnstableOptions()";
          else{
            c.need("{","namespaced_crates",":");const flag=c.take();ensure(["true","false"].includes(flag));
            c.need(",","..","Default","::","default","(",")","}");value="new UnstableOptions("+flag+")";
          }
        }else{
          c.need(fn.name,"(","&");const context=get(ident(c),"dcx");
          c.need(",");const options=get(ident(c),"opts");c.need(",");
          const text=stringArg(c);c.need(")");
          value=fn.name+"("+context+", "+options+", "+text+")";
          if(c.accept(".","unwrap","(",")")){value="unwrap("+value+")";kind="record";}
          else kind="result";
        }
        c.need(";");vars.set(key,{code,kind});lines.push("const "+code+" = "+value+";");
      }else if(c.accept("assert","!","(")){
        const key=ident(c),code=get(key,"result");c.need(".","is_err","(",")",")",";");
        lines.push("assert(!"+code+".ok);");vars.set(key,{kind:"err",code});
      }else{
        c.need("assert_eq","!","(");
        const code=get(ident(c),"record");c.need(".");
        const field=provider.fields.get(ident(c));ensure(field);c.need(",");
        lines.push("assert_eq("+code+"."+field.name+", "+expected(c,field.type.join(""))+");");
        c.need(")",";");
      }
    }
    c.need("}");
    ensure([...vars.values()].every(v=>v.kind!=="result"&&v.kind!=="err"));
    functions.push("export function "+id+"() {",indent(lines.join("\n")),"}","");
  }
  ensure(names.size);
  return [
    'import { PathBuf, EarlyDiagCtxt, UnstableOptions, assert, assert_eq, Some, None, unwrap_diag as unwrap } from "@rc2ts/host";',
    "import { "+fn.name+" } from "+JSON.stringify(ctx.relative(owner))+";","",...functions,
    "if (import.meta.main) {",indent([...names].map(id=>id+"();").join("\n")),"}","",
  ].join("\n");
}
