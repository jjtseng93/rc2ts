import {ident} from "./byte-scans";
import {environmentValue} from "./environment-value";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {simpleName,stringArg} from "./option-helpers";
import {indent} from "./record-code";
import {ensure} from "./sequence-expr";
import {readDirective,type Directives,type ResolveUse} from "./use";

function argument(c:MethodSyntax,optional:boolean){
  if(!optional)return stringArg(c);
  if(c.accept("None"))return "None";
  c.need("Some","(");const code=stringArg(c);c.need(")");return "Some("+code+")";
}
function owned(c:MethodSyntax,params:Map<string,boolean>){
  const code=params.get(c.peek())===false?c.take():stringArg(c);
  c.need(".","to_string","(",")");return code;
}

export function environmentTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["matches","Ok","assert_eq","vec","Option","use"].every(t=>tokens.includes(t)))return;
  const d:Directives={uses:[],modules:[]};
  if(tokens[0]!=="use")return;
  const start=readDirective(tokens,0,d),u=d.uses[0];
  if(d.uses.length!==1||u.vis||u.glob||u.path.length!==2||u.path[0]!=="super"||u.path[1]!==u.local)return;
  const ctx=resolver.recordIndex(),scope=ctx.scope,b=scope.find([u.local]),id=u.local;
  if(!b||b.kind!=="enum"||!b.owner.local||b.name!==id)return;
  const method=tokens.find((t,i)=>tokens[i-1]==="::"&&tokens[i-2]===id&&tokens[i+1]==="(")??"";
  if(!method||!b.owner.source().implementations.some(v=>v.row.includes(method)&&v.row.includes("option_env")))return;
  ensure(sameBinding(scope.find(u.path),b)&&scope.primitive("str")&&
    resolver.standardPrelude?.([],["test","ToString","Ok","Some","None","matches","assert","vec","Option"],[]));
  const {choice,spec}=environmentValue(ctx,b,method);
  const c=new MethodSyntax(tokens.slice(start)),names=new Set<string>(),output:Row=[];
  while(c.peek()){
    if(c.peek().startsWith("//")){output.push(c.take());continue;}
    c.need("#","[","test","]","fn");const name=simpleName(ident(c));c.need("(",")","{");
    ensure(!names.has(name)&&name!==id);names.add(name);
    const body:Row=[],calls=new Map<string,boolean[]>();
    function invoke(params:Map<string,boolean>){
      c.need(id,"::",method,"(");
      const opt=params.get(c.peek())===true?c.take():argument(c,true);
      c.need(",","Ok","(");
      const value=owned(c,params);c.need(")");c.accept(",");c.need(")");
      return id+"."+method+"("+opt+", Ok("+value+"))";
    }
    while(c.peek()!=="}"){
      if(c.peek().startsWith("//")){body.push(c.take());continue;}
      if(c.accept("let")){
        const label=simpleName(ident(c));ensure(label!==id&&!calls.has(label));
        c.need("=","|");
        const params=new Map<string,boolean>();
        while(!c.accept("|")){
          if(params.size)c.need(",");
          const param=simpleName(ident(c));
          ensure(param!==id&&!params.has(param));c.need(":");
          const optional=c.accept("Option","<");c.need("&","str");if(optional)c.need(">");
          params.set(param,optional);
        }
        c.need("{","matches","!","(");
        const expr=invoke(params);
        c.need(",",id,"::");const tag=ident(c);ensure(choice.units.has(tag));
        c.need(")","}",";");
        const args=[...params].map(([x,opt])=>x+": "+(opt?"Option<str>":"str"));
        body.push("const "+label+" = ("+args.join(", ")+") =>","    Object.is("+expr+", "+id+"."+tag+");");
        calls.set(label,[...params.values()]);
      }else if(c.accept("assert","!","(")){
        const neg=c.accept("!"),fn=ident(c),signature=calls.get(fn);
        ensure(signature);c.need("(");
        const values=signature.map((opt,i)=>{if(i)c.need(",");return argument(c,opt);});
        c.need(")",")",";");
        body.push("assert("+(neg?"!":"")+fn+"("+values.join(", ")+"));");
      }else{
        c.need("std","::","assert_eq","!","(");
        ensure(scope.find(["std","assert_eq"])?.external==="core::macros::assert_eq");
        const actual=invoke(new Map());
        c.need(",",id,"::",choice.payload,"{",choice.field,":","vec","!");
        const values=parts(c.group("[")).map(part=>{
          const item=new MethodSyntax(part),code=owned(item,new Map());item.done();return code;
        });
        c.accept(",");c.need("}");c.accept(",");c.need(")",";");
        body.push("assert(Bun.deepEquals(","    "+actual+",",
          "    "+id+"."+choice.payload+"({ "+choice.field+": ["+values.join(", ")+"] }),","    true,","));");
      }
    }
    c.need("}");
    output.push("export function "+name+"() {",indent(body.join("\n")),"}","");
  }
  ensure(names.size);
  return [
    "import { "+id+" } from "+JSON.stringify(spec)+";",
    'import { str, Option, Some, None, Ok, assert } from "@rc2ts/host";',"",...output,
    "if (import.meta.main) {",indent([...names].map(name=>name+"();").join("\n")),"}","",
  ].join("\n");
}
