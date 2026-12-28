// Lower assertion macros on typed parser results. Compare the constructor,
// payload, byte range and remaining text, independent of buffer identity.
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {scalarTypes} from "./scalar-cursor";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";
import {substitute} from "./visitor-walker";

function literal(raw:string){
  need(raw.startsWith('"')&&raw.endsWith('"'),"cooked string");
  return JSON.stringify(decodeRustString(raw.slice(1,-1)));
}
function integer(raw:string,max=Number.MAX_SAFE_INTEGER){
  need(/^(?:0|[1-9][0-9]*)$/.test(raw)&&Number(raw)<=max,"unsigned decimal integer");
  return raw;
}
function textOption(row:Row){
  if(row.length===1&&row[0]==="None")return "None";
  need(row.length===4&&row[0]==="Some"&&row[1]==="("&&row[3]===")","optional string");
  return "Some("+literal(row[2])+")";
}
function range(c:MethodSyntax){
  c.need("(");const start=integer(c.take());c.need(",");const end=integer(c.take());c.need(")");
  return "["+start+", "+end+"]";
}
function calls(c:MethodSyntax,name:string,emit:(a:MethodSyntax)=>string){
  const lines:Row=[];
  while(c.peek()){
    c.need(name,"!");
    const args=new MethodSyntax(c.group("("));
    lines.push("    "+emit(args)+";");args.done();
    c.need(";");
  }
  need(lines.length,"empty assertions");
  return lines;
}

function escapeCalls(c:MethodSyntax,a:Capture){
  return calls(c,"assert_eq",p=>{
    p.need(a.pns,"(");
    const input=literal(p.take());
    p.need(")",",");
    let expected="None";
    if(!p.accept("None")){
      p.need("Some","(","(",a.alias,"::",a.Escape,"(");
      const pos=range(p);
      p.need(")",",");
      const suffix=literal(p.take());
      p.need(")",")");
      expected="Some(pair("+a.alias+"."+a.Escape+"("+pos+"), "+suffix+"))";
    }
    return "assert_eq.sub("+a.pns+"(str("+input+")), "+expected+")";
  });
}

function constructorCalls(c:MethodSyntax,a:Capture){
  const b={...a};
  c.need("macro_rules","!");
  b.compare=typeName(c.take());
  requireShape(c.group("{"),`($@input:expr,$@kind:ident($@arg:expr,$@pos:expr))=>{
    assert_eq!(@pns(concat!($@input,"!")),Some((@alias::$@kind($@arg,$@pos),"!")))
  };`,b);
  distinct([b.input,b.kind,b.arg,b.pos]);
  const helper=substitute(`    function @compare(@input: string, @kind: @alias) {
        assert_eq.sub(@pns(str(@input + "!")), Some(pair(@kind, "!")));
    }`,b);
  return [helper,"",...calls(c,b.compare,p=>{
    const input=literal(p.take());p.need(",");
    const variant=p.take();
    need(variant===b.Ordinal||variant===b.Name,"constructor case");
    p.need("(");
    const value=variant===b.Ordinal?integer(p.take(),255):"str("+literal(p.take())+")";
    p.need(",");
    const pos=range(p);
    p.need(")");
    return b.compare+"("+input+", "+b.alias+"."+variant+"("+value+", "+pos+"))";
  })];
}

function iteration(c:MethodSyntax,a:Capture){
  const b={...a};
  c.need("use","super","::",a.iter,";","let");
  b.text=typeName(c.take());c.need("=");
  const s=literal(c.take());c.need(";","let");
  b.subs=typeName(c.take());
  c.need(":","Vec","<","_",">","=",a.iter,"(",b.text,",");
  const start=integer(c.take());
  c.need(")",".","map","(","|");
  b.elem=typeName(c.take());
  c.need("|",b.elem,".",a.translate,"(",")",".","ok","(",")",")",".","collect","(",")",";");
  c.need("assert_eq","!","(",b.subs,".","iter","(",")",".","map","(","Option","::","as_deref",")",
    ".","collect","::","<","Vec","<","_",">",">","(",")",",","vec","!");
  const expected=parts(c.group("[")).map(textOption);
  c.need(")",";");c.done();
  distinct([b.text,b.subs,b.elem,"ok","str","collect","assert_eq"]);
  return [
    "    let "+b.text+" = "+s+";",
    substitute(`    let @subs = collect(@iter(str(@text), ${start}), @elem => ok(@elem.@translate()));`,b),
    "    assert_eq.str("+b.subs+", ["+expected.join(", ")+"]);"
  ];
}

function setup(row:Row,a:Capture){
  requireShape(row,`macro_rules! @assert {
    ($@left:expr,$@right:expr)=>{
      assert_eq!(@pns($@left).and_then(|(@item,_)|@item.@translate().ok()),$@right.map(<String as From<&str>>::from))
    };
  }`,a);
  distinct([a.left,a.right,"value","ok","str","assert_eq"]);
  return substitute(`function @assert(@left: string, @right: Option<string>) {
    let value = @pns(str(@left));
    assert_eq.str(value ? ok(value.sub.@translate()) : None, @right);
}`,a);
}

export function positionalTests(input:Row,ctx:RecordIndex){
  const {header,imports,items,footer}=sections(input),scope=ctx.scope,parent=scope.parent?.();
  need(parent&&items.length>1,"parser test provider");
  const a:Capture={};
  requireShape(imports,"use super::{@Substitution as @alias,@parse as @pns};",a);
  scalarTypes(scope,[],["Option","Some","None","String","Vec","From","assert_eq","concat","vec"]);
  const parser=scope.find([a.pns]),kind=scope.find([a.alias]);
  need(kind?.name===a.Substitution&&kind.kind==="enum"&&kind.owner.id===parent.id&&
    parser?.name===a.parse&&parser.kind==="fn"&&parser.owner.id===parent.id,"resolved parser and enum");
  const provider=ctx.load(parent);
  const record=parent.source().items.get(a.Substitution);
  need(provider&&provider.includes("export const "+a.Substitution+" = impl.ToString(")&&
    provider.includes("export function "+a.parse+"(")&&record,"missing positional parser");
  requireShape(record.row,`#[derive(Clone,PartialEq,Debug)] pub(crate) enum @Substitution<'@life>{
    @Ordinal(u8,(usize,usize)),@Name(&'@life str,(usize,usize)),@Escape((usize,usize)),
  }`,a);
  const [decl,...cases]=items,macro=setup(decl.body,a);
  const names:Row=[],lines:Row=[];
  for(const test of cases){
    const c=new MethodSyntax(test.body);
    c.need("#","[","test","]","fn");
    const name=typeName(c.take());
    c.need("(",")");
    const body=new MethodSyntax(c.group("{"));
    c.done();
    const key=body.peek();
    let statements:Row;
    if(key==="assert_eq")statements=escapeCalls(body,a);
    else if(key==="macro_rules")statements=constructorCalls(body,a);
    else if(key===a.assert)statements=calls(body,key,p=>{
      const lhs=literal(p.take());p.need(",");
      const remaining=p.rest();
      p.need(...remaining);
      return key+"("+lhs+", "+textOption(remaining)+")";
    });
    else{
      need(key==="use","parser case");
      const path=body.rest().slice(1,4);
      requireShape(path,"super::@iter",a);
      const iter=scope.find(["super",a.iter]);
      need(iter?.kind==="fn"&&iter.owner.id===parent.id&&provider.includes("export function "+a.iter+"("),"iterator source");
      const row=parent.source().items.get(a.iter);
      need(row,"iterator declaration");
      requireShape(row.row,"pub(crate) fn @iter(@src:&str,@origin:usize)->@Substitutions<'_>{@Substitutions{@src,@offset:@origin}}",a);
      statements=iteration(body,a);
    }
    body.done();
    names.push(name);
    lines.push("",...test.docs,...test.comments,"export function "+name+"() {",...statements,"}");
  }
  distinct([...names,a.iter,a.pns,a.alias,a.assert,"Option","Some","None","pair","str","ok","assert_eq","collect"]);
  need(provider.includes("    "+a.translate+"(self): Result<String, Option<String>>"),"missing result method");
  const base=ctx.relative(parent),bridge=ctx.relative(parent,"api");
  ctx.provide(scope,"api",`import { type Option, type Result, None } from "@rc2ts/compat";
import type { ${a.Substitution}, ${a.Substitutions} } from ${JSON.stringify(base)};
import { str as View, pair as p } from ${JSON.stringify(bridge)};
export { type Option };
export function str(s:string){return View.from(s);}
export { Some, None } from "@rc2ts/compat";

export function ok(r: Result<string,Option<string>>):Option<string> {
    return r.ok ? r.value : None;
}
export function collect<T>(iter:${a.Substitutions}, map:(sub:${a.Substitution})=>T) {
    const out:T[]=[];
    for(;;){
        const sub=iter.next();
        if(!sub)return out;
        out.push(map(sub));
    }
}
function value<T>(actual:T, expected:T){
    if(!Bun.deepEquals(actual,expected,true))throw Error("assert_eq! failed");
}
function parsed(actual:Option<p<${a.Substitution},View>>, expected:Option<p<${a.Substitution},View>>) {
    if(!actual || !expected) {
        if(actual!==expected)throw Error("assert_eq! availability");
        return;
    }
    const a=actual.sub.data, b=expected.sub.data;
    if(actual.tail.to_string()!==expected.tail.to_string() || a.kind!==b.kind ||
       a.pos[0]!==b.pos[0] || a.pos[1]!==b.pos[1] ||
       a.kind===0 && (b.kind!==0 || a.ordinal!==b.ordinal) ||
       a.kind===1 && (b.kind!==1 || a.name.to_string()!==b.name.to_string()))throw Error("assert_eq! parsed value");
}
export const assert_eq={sub:parsed,str:value};

export function pair(sub:${a.Substitution},tail:string){return p(sub,str(tail));}
`);
  return [...header,
    substitute(`import { @Substitution as @alias, @parse as @pns, @iter } from ${JSON.stringify(base)};`,a),
    'import { assert_eq, str, pair, Option, Some, None, ok, collect } from '+JSON.stringify(ctx.relative(scope,"api"))+';',
    "",...decl.docs,...decl.comments,macro,...lines,...footer,"","if (import.meta.main) {",...names.map(n=>"    "+n+"()"),"}",""].join("\n");
}
