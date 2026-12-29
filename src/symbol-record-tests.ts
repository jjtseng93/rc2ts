// Text-only symbol tests can share a synchronous default session. Only
// project the record constructor and the predicate functions actually used.
import {ident,literal} from "./byte-scans";
import {binding} from "./flow-bindings";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {symbolConstructor} from "./symbol-constructor";
import {MethodSyntax} from "./method-syntax";
import {stringArg} from "./option-helpers";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {textSession} from "./text-session";
import {need} from "./traversal-model";
import {readDirective,type Directives,type ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

function distinct(ids:Row){
  need(new Set(ids.map(typeName)).size===ids.length,"overlapping symbol test names");
}

// An ASCII separator and a one-byte prefix proven by an ASCII check
// allow JS slices. Both slice endpoints coincide with scalar boundaries.
export function stringPredicate(b:RecordBinding,compat:string){
  const owner=b.owner,items=owner.source().items,d=items.get(b.name),a:Capture={id:b.name};
  need(b.kind==="fn"&&d&&!d.attrs.length&&owner.primitive("str")&&owner.primitive("bool")&&
    ["Some","String"].every(k=>owner.prelude(k)),"string predicate declaration");
  const row=[...d.row],i=row.indexOf("find");
  need(i>=0,"string predicate separator");
  const sep=literal(row[i+2]);
  need([...sep].length===3&&sep.charCodeAt(1)<128,"one-byte separator");
  row[i+2]="separator";
  requireShape(row,`pub fn @id(@value:&str)->bool {
    if let Some(@index)=@value.find(separator){
      let @right=&@value[@index+1..];
      @next(&@value[..@index], @right)
    } else {false}
  }`,a);
  const helper=items.get(a.next);
  need(helper&&!helper.attrs.length&&owner.find([a.next])?.owner===owner,"local character predicate");
  requireShape(helper.row,`fn @next(@before:&str,@after:&str)->bool {
    if @before.len()<1 || @after.is_empty(){return false;}
    let mut @chars=@before.chars();
    let @start=@chars.next().unwrap();
    if !@start.@prefix(){return false;}
    let @rest=&@before[1..];
    if @rest.is_empty()|| !@rest.chars().all(|@c| @c.@all()){return false;}
    let @digits=@after.chars().take_while(|@ch| @ch.@take()).collect::<String>();
    !@digits.is_empty()
  }`,a);
  const predicates=[...new Set([a.prefix,a.all,a.take])];
  need(predicates.every(x=>["is_ascii_alphabetic","is_ascii_digit"].includes(x)),"ASCII predicate");
  const shared=["Chars","bool","str",a.id,a.next,...predicates];
  distinct([...shared,a.value,a.index,a.right]);
  for(const arg of [a.c,a.ch])distinct([...shared,a.before,a.after,a.chars,a.start,a.rest,a.digits,arg]);
  const ts='import { Chars, '+predicates.join(", ")+', bool, str } from '+JSON.stringify(compat)+';\n'+substitute(`
export function @id(@value: str): bool {
    let @index = @value.indexOf(${sep});
    if (@index !== -1) {
        let @right = @value.slice(@index + 1);
        return @next(@value.slice(0, @index), @right);
    } else return false;
}

function @next(@before: str, @after: str): bool {
    if (@before.length < 1 || !@after.length) { return false; }
    let @chars = new Chars(@before);
    let @start = @chars.next()!;
    if (!@prefix(@start)) { return false; }
    let @rest = @before.slice(1);
    if (!@rest.length || !new Chars(@rest).all(@c => @all(@c))) { return false; }
    let @digits = new Chars(@after).take_while(@ch => @take(@ch)).collect();
    return !!@digits.length;
}
`,a);
  checkSimilarity(owner.id+"::"+a.id,[...d.row,...helper.row].join(" "),ts);
  return {ts,key:a.id};
}

export function symbolRecordTests(tokens:Row,resolver:ResolveUse,compat:string){
  if(!resolver.recordIndex||!["Symbol","intern","assert_eq","assert","sym","||"].every(t=>tokens.includes(t)))return;
  const d:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="#"&&tokens[i+1]==="!"&&tokens[i+2]==="["){
    const end=groupEnd(tokens,i+2);
    if(!metadataAttribute(tokens.slice(i+3,end-1),"crate"))return;
    i=end;
  }
  while(tokens[i]==="use")i=readDirective(tokens,i,d);
  if(d.uses.length!==5||d.uses.some(u=>u.vis||u.glob||u.extern||u.local!==u.path.at(-1)))return;
  const ctx=resolver.recordIndex(),{scope}=ctx;
  const ids=d.uses.map(u=>u.local),[record,symbol,session,ns,predicate]=ids;
  if(symbol!=="Symbol"||ns!=="sym"||scope.find([record])?.kind!=="struct"||scope.find([predicate])?.kind!=="fn")return;
  need(resolver.standardPrelude?.([],["Some","None","test","assert","assert_eq"])&&
    d.uses.every(u=>scope.find(u.path)?.owner===scope.find([u.local])?.owner),"verified test imports");
  const b=binding(scope,record,"struct"),p=binding(scope,predicate,"fn");
  const c=new MethodSyntax(tokens.slice(i)),tests:Row=[],names:Row=[],symbols=new Map<string,string>();
  let method="",dep:ReturnType<typeof symbolConstructor>|undefined,hasAssert=false;
  function comments(lines:Row){while(c.peek()?.startsWith("//"))lines.push(c.take());}
  while(c.peek()){
    comments(tests);if(!c.peek())break;
    c.need("#","[","test","]","fn");
    const id=ident(c);names.push(id);
    c.need("(",")","{");
    const code:Row=[];
    comments(code);
    if(c.accept(session)){
      c.need("(","||","{","assert_eq","!","(",record,"::");
      const fn=ident(c);
      if(!dep){
        method=fn;
        dep=symbolConstructor(ctx,b,fn,!!resolver.cfg?.has("debug_assertions"),compat);
      }
      need(fn===method,"inconsistent constructors");
      c.need("(");const input=stringArg(c);c.need(")",",",record,"{",dep.tool,":");
      let value="None";
      if(c.accept("Some")){
        c.need("(",ns,"::");
        const key=ident(c),text=scope.find([ns,key])?.symbolValue;
        need(text!==undefined,"symbol literal");symbols.set(key,text);
        value="Some("+ns+"."+key+")";c.need(")");
      }else c.need("None");
      c.need(",",dep.field,":",symbol,"::","intern","(");
      const name=stringArg(c);c.need(")");c.accept(",");c.need("}");c.accept(",");c.need(")");c.accept(";");
      c.need("}",")");c.accept(";");
      code.push("using $scope = "+session+"();",
        "assert_eq("+record+"."+fn+"("+input+"), { "+dep.tool+": "+value+", "+dep.field+": Symbol.intern("+name+") });");
    }else while(c.peek()!=="}"){
      c.need("assert","!","(");
      const negate=c.accept("!");
      c.need(predicate,"(");const input=stringArg(c);c.need(")",")",";");
      code.push("assert("+(negate?"!":"")+predicate+"("+input+"));");
      comments(code);hasAssert=true;
    }
    c.need("}");
    tests.push("export function "+id+"() {",indent(code.join("\n")),"}","");
  }
  distinct([...ids,...names,"assert_eq","assert","Some","None"]);
  need(hasAssert&&dep&&symbols.size,"missing tested provider");
  const check=stringPredicate(p,compat),sessionSpec=textSession(ctx,session,compat,[session],true);
  ctx.provide(b.owner,"str",dep.imports);
  const constructorSpec=ctx.provide(b.owner,b.name+"."+method,dep.ts),predicateSpec=ctx.provide(p.owner,check.key,check.ts);
  return [
    'import { '+record+' } from '+JSON.stringify(constructorSpec)+';',
    'import { '+session+' } from '+JSON.stringify(sessionSpec)+';',
    'import { Symbol, Some, None, assert } from '+JSON.stringify(compat)+';',
    'import { '+predicate+' } from '+JSON.stringify(predicateSpec)+';',
    'const sym = { '+[...symbols].map(([k,v])=>k+": "+JSON.stringify(v)).join(", ")+' };',"",
    'function assert_eq(a: '+record+', b: '+record+') {',
    '    if (a.'+dep.tool+' !== b.'+dep.tool+' || a.'+dep.field+' !== b.'+dep.field+') throw Error("assertion failed: left == right");',
    '}',"",
    ...tests,"if (import.meta.main) {",indent(names.map(n=>n+"();").join("\n")),"}",""
  ].join("\n");
}
