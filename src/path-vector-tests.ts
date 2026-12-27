// Resolve the parent with its own cfg and compare all its emitted functions
// before allowing a child glob to use the test-visible bindings.
import {ensure} from "./body-inputs";
import {ident} from "./byte-scans";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {pathInputs,pathName,paths,slice,vec} from "./path-inputs";
import {pathProgram} from "./path-vectors";
import {indent,stringToken} from "./record-code";
import {testProviderTokens} from "./record-index";
import {readDirective,type Directives,type ResolveUse} from "./use";

function string(c:MethodSyntax){
  const text=stringToken(c.take());ensure(text!==undefined,"expected path string");
  return JSON.stringify(text);
}
function list(c:MethodSyntax,kind:string){
  const items=parts(c.group("[")).map(row=>{
    const inner=new MethodSyntax(row);
    let s:string;
    if(kind===paths){
      inner.need("Path","::","new","(");s="Path.new("+string(inner)+")";inner.need(")");
    }else{
      s=string(inner);
      if(kind===slice)inner.need(".","into","(",")");
    }
    inner.done();return s;
  });
  return "["+items.join(", ")+"]";
}
export function pathVectorTests(tokens:Row,r:ResolveUse){
  if(!r.recordIndex||!r.cfg?.has("unix")||!["PathBuf","Path","assert_eq"].every(k=>tokens.includes(k)))return;
  const d:Directives={uses:[],modules:[]};
  if(tokens[0]!=="use")return;
  const start=readDirective(tokens,0,d),u=d.uses[0];
  if(d.uses.length!==1||u.vis||!u.glob||u.path.join("")!=="super")return;
  const ctx=r.recordIndex(),scope=ctx.scope,s=scope.parent?.();
  if(!s?.local||!s.source().tokens.includes("diff_paths"))return;
  ensure(r.standardPrelude?.([],["assert","assert_eq","test","cfg","Into","From"],[u]),"invalid path test prelude");
  const p=pathInputs(testProviderTokens(s),s);
  const strip=(ts:string)=>ts.split("\n").filter(l=>l.trim()&&!l.trimStart().startsWith("//")).join("\n");
  const ts=ctx.load(s),spec=p.helper.scope.id.replaceAll("::","/")+"/@"+p.helper.id;
  ensure(ts&&strip(ts)===strip(pathProgram(p,spec)),"stale path module");
  const local=new Set<string>(),host=new Set(["assert"]),tests=new Map<string,boolean>(),code:Row=[];
  const c=new MethodSyntax(tokens.slice(start));
  const used=(id:string)=>{
    const b=scope.find([id]);
    ensure(b&&b.name===id&&sameBinding(s.find([id]),b),"unverified test input "+id);
    if(b.owner===s)local.add(id);
    else{
      ensure(["Path","PathBuf"].includes(id)&&b.external==="std::path::"+id,"unverified path input "+id);
      host.add(id);
    }
    return id;
  };
  function binding(){
    const id=pathName(ident(c));
    ensure(!p.functions.has(id)&&id!==p.record&&!p.used.has(id),"test binding conflict");
    return id;
  }
  let async=false;
  function statements(values:Map<string,string>):string{
    const out:Row=[];
    c.need("{");
    while(!c.accept("}")){
      if(c.peek()?.startsWith("//")){out.push(c.take());continue;}
      if(c.accept("if")){
        c.need("cfg","!","(","target_os","=");
        const target=stringToken(c.take());ensure(target,"invalid test target");c.need(")");
        const yes=statements(new Map(values));c.need("else");
        const no=statements(new Map(values));
        out.push("if ("+r.cfg!.has("target_os="+target)+") {\n"+indent(yes)+"\n} else {\n"+indent(no)+"\n}");
      }else if(c.accept("let")){
        const id=c.accept("_")?"_":binding();c.need("=");
        ensure(!values.has(id),"duplicate test binding");
        if(c.accept("&","mut")){
          ensure(id!=="_"&&used(ident(c))===p.record,"invalid config");
          c.need("{");
          const fields=new Map(p.fields),lines:Row=[];
          while(!c.accept("}")){
            const k=ident(c),t=fields.get(k);
            ensure(t,"invalid config field");fields.delete(k);c.need(":");
            let value:string;
            if(t===paths){c.need("&");value=list(c,paths);if(value!=="[]")used("Path");}
            else if(t==="bool"){value=c.take();ensure(["true","false"].includes(value),"invalid config bool");}
            else{
              c.need(used("PathBuf"),"::","from","(");value="PathBuf.from("+string(c)+")";c.need(")");
            }
            lines.push(k+": "+value+",");if(c.peek()!=="}")c.need(",");
          }
          ensure(!fields.size,"incomplete path config");
          out.push("let "+id+": "+p.record+" = {\n"+indent(lines.join("\n"))+"\n};");
          values.set(id,p.record);
        }else{
          const fn=used(ident(c)),f=p.functions.get(fn);
          ensure(f,"invalid path test call");c.need("(");
          const args=[...f.args.values()].map((t,i)=>{
            if(i)c.need(",");
            if(t===slice){c.need("&");return list(c,slice);}
            if(t==="Path"){
              c.need(used("Path"),"::","new","(");const code="Path.new("+string(c)+")";c.need(")");return code;
            }
            const key=ident(c);ensure(values.get(key)===t,"unverified path input");return key;
          });
          c.accept(",");c.need(")");
          if(f.async)async=true;
          out.push((id==="_"?"":"let "+id+" = ")+(f.async?"await ":"")+fn+"("+args.join(", ")+");");
          if(id!=="_")values.set(id,f.result);
        }
        c.need(";");
      }else if(c.accept("assert","!","(")){
        const id=ident(c);ensure(values.get(id)===vec,"invalid vector comparison");
        c.need("==");const expected=list(c,"str");c.need(")",";");
        out.push("assert(Bun.deepEquals("+id+", "+expected+", true));");
      }else{
        c.need("assert_eq","!","(");const id=ident(c);ensure(values.get(id)==="OsString","invalid string assertion");
        c.need(",");const text=string(c);c.need(")",";");
        out.push("assert("+id+" === "+text+");");
      }
    }
    return out.join("\n");
  }
  while(c.peek()){
    if(c.peek().startsWith("//")){code.push(c.take());continue;}
    c.need("#","[","test","]","fn");const id=binding();ensure(!tests.has(id),"duplicate test name");
    c.need("(",")");async=false;
    const body=statements(new Map());tests.set(id,async);
    code.push("export "+(async?"async ":"")+"function "+id+"() {",indent(body),"}","");
  }
  ensure(tests.size&&local.size,"missing path tests");
  return ["import { "+[...local].join(", ")+" } from "+JSON.stringify(ctx.relative(s))+";",
    'import { '+[...host].join(", ")+' } from "@rc2ts/host";',"",...code,"if (import.meta.main) {",
    ...[...tests].map(([id,a])=>"    "+(a?"await ":"")+id+"();"),"}",""].join("\n");
}
