// Text-only symbol tests can share a synchronous default session. Only
// project the record constructor and the predicate functions actually used.
import {ident,literal} from "./byte-scans";
import {binding} from "./flow-bindings";
import {metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {stringArg} from "./option-helpers";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {members} from "./receiver-types";
import {requireShape,shape,type Capture} from "./record-repetitions";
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

function constructor(ctx:RecordIndex,b:RecordBinding,fn:string,debug:boolean,compat:string){
  const {owner,name}=b,{items,uses,implementations}=owner.source(),d=items.get(name);
  const u=uses.find(r=>shape(r,"use rustc_span::{Symbol,sym};"));
  need(u&&d&&d.vis==="pub"&&owner.primitive("str")&&["Some","None","Option","cfg"].every(x=>owner.prelude(x))&&
    !owner.macro(["cfg"]),"symbol constructor");
  const sym=owner.find(["Symbol"]);
  need(sym?.symbolType&&ctx.scope.find(["Symbol"])?.owner===sym.owner,"interned symbol identity");
  signature(sym.owner,"pub fn intern(str:&str)->Self{with_session_globals(|session_globals|session_globals.symbol_interner.intern_str(str))}");
  const traits=new Set<string>();
  for(const attr of d.attrs){
    need(attr[0]==="derive"&&attr[1]==="("&&groupEnd(attr,1)===attr.length,"symbol record derive");
    for(const row of parts(attr.slice(2,-1))){
      const id=row[0];
      need(row.length===1&&!traits.has(id),"symbol record trait");
      traits.add(id);
      if(["Copy","Clone","Debug","Eq","Hash","PartialEq","Ord","PartialOrd"].includes(id)&&owner.prelude(id))continue;
      const derive=binding(owner,id,"macro").owner;
      need(derive.id==="rustc_macros"&&["StableHash","Encodable","Decodable"].includes(id),"unresolved derive");
      signature(derive,id==="StableHash"?"decl_derive!([StableHash,attributes(stable_hash)]=>stable_hash::stable_hash_derive)":
        "decl_derive!(["+id+"]=>serialize::"+id.toLowerCase()+"_derive)");
    }
  }
  need(traits.has("PartialEq")&&traits.has("Debug"),"structural equality");
  const a:Capture={name,fn};
  requireShape(d.row.slice(d.start),"struct @name {pub @tool:Option<Symbol>,pub @field:Symbol,}",a);
  const methods=implementations.filter(m=>!m.attrs.length&&shape(m.row.slice(0,3),"impl @name {",{name}))
    .flatMap(m=>[...members(m.row,2)]).filter(d=>!d.attrs.length&&d.vis==="pub"&&d.row[d.start+1]===fn)
    .map(d=>d.row.slice(d.start));
  need(methods.length===1,"associated string constructor");
  const row=methods[0].slice(),strings:Row=[];
  for(let i=0;i<row.length;i++){
    const value=stringToken(row[i]);
    if(value!==undefined){strings.push(value);row[i]="text";}
  }
  need(strings.length===2&&!/[{}]/.test(strings[0]),"simple panic and delimiter");
  requireShape(row,`fn @fn(@input:&str)->@name{
    if @input.is_empty(){
      if cfg!(debug_assertions){rustc_span::bug!(text)}
      else {return @name{@tool:None,@field:sym::@empty};}
    }
    if let Some((@left,@right))=@input.split_once(text){
      @name{@tool:Some(Symbol::intern(@left)),@field:Symbol::intern(@right)}
    }else{@name{@tool:None,@field:Symbol::intern(@input)}}
  }`,a);
  distinct(["Symbol","sym","str","Some","None","record","Option","debug_assertions","rustc_span",name,a.input,a.left,a.right]);
  distinct([a.tool,a.field]);
  const empty=owner.find(["sym",a.empty])?.symbolValue,bug=owner.find(["rustc_span","bug"]);
  need(empty!==undefined&&bug?.kind==="macro"&&bug.owner.id==="rustc_span::macros","failure path");
  signature(bug.owner,"$crate::macros::bug_impl(None,std::format_args!($($arg)+),Location::caller())");
  const alias=ctx.relative(owner,"str").split("/").at(-1)!;
  const ts='import { Symbol, sym, str, Option, Some, None, debug_assertions, rustc_span, record } from "./'+alias+'";\n'+substitute(`
export type @name = { @tool: Option<Symbol>, @field: Symbol }
export const @name = {
    @fn(@input: str): @name {
        if (str(@input).is_empty()) {
            if (debug_assertions) {
                rustc_span.bug(MESSAGE);
            } else {
                return record({ @tool: None, @field: sym.@empty });
            }
        }
        let [@left, @right] = str(@input).split_once(SEPARATOR);
        if (@right != null) {
            return record({ @tool: Some(Symbol.intern(@left)), @field: Symbol.intern(@right) });
        } else {
            return record({ @tool: None, @field: Symbol.intern(@input) });
        }
    }
};
`,a).replace(/MESSAGE|SEPARATOR/g,id=>JSON.stringify(strings[id==="MESSAGE"?0:1]));
  checkSimilarity(owner.id+"::"+name+"::"+fn,[...u,...d.row,"impl",name,"{","pub",...methods[0],"}"].join(" "),ts);
  const imports=[
    'import { bug } from '+JSON.stringify(compat)+';',
    'export { Symbol, str, Option, Some, None, record } from '+JSON.stringify(compat)+';',
    'export const rustc_span = { bug };',
    'export const debug_assertions = '+debug+';',
    'export const sym = { '+typeName(a.empty)+': '+JSON.stringify(empty)+' };',""
  ].join("\n");
  return {ts,imports,tool:a.tool,field:a.field};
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
  let method="",dep:ReturnType<typeof constructor>|undefined,hasAssert=false;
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
        dep=constructor(ctx,b,fn,!!resolver.cfg?.has("debug_assertions"),compat);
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
