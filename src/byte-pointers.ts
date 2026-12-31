// Translate public unsafe byte APIs from their scoped syntax. The loop and
// all stores stay in the translated body, even in a no_builtins library.
import {bodyDeclarations,type FnItem} from "./body-declarations";
import type {Expr,Statement} from "./body-syntax";
import {ensure} from "./body-inputs";
import {ident} from "./body-values";
import {groupEnd,identifierToken} from "./rust";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {metadataAttribute} from "./item-attributes";

type Kind="u8"|"usize"|"Pmut<u8>"|"bool";
type Binding={kind:Kind;mutable:boolean;base?:string};
type Place={ts:string;kind:Kind;base?:string;writable?:boolean};
const ptr="Pmut<u8>";
function shape(r:Row):Kind{
  switch(r.join(" ")){
    case "* mut u8":return ptr;
    case "usize":return "usize";
    case "u8":return "u8";
    default:throw SyntaxError("unsupported pointer operand");
  }
}
function binding(name:string){
  ensure(identifierToken(name)&&ident(name)===name&&!["_","Pmut","u8","usize"].includes(name),
    "unsupported byte binding "+name);
  return name;
}
function value(x:Expr,scope:Map<string,Binding>,want?:Kind):Place{
  if(x.kind==="group")return value(x.inner,scope,want);
  if(x.kind==="path"){
    const {segments,args,qualifier}=x.path;
    const name=segments[0],v=scope.get(name);
    ensure(!qualifier&&!args.some(a=>a.length)&&segments.length===1&&v,"unknown pointer binding "+name);
    return {ts:name,kind:v.kind,writable:v.mutable,base:v.base};
  }
  if(x.kind==="literal"){
    const m=/^(0|[1-9][0-9]*)(u8|usize)?$/.exec(x.token),n=Number(m?.[1]);
    const kind=m?.[2]??want;
    ensure(m&&Number.isSafeInteger(n)&&(kind==="usize"||kind==="u8"&&n<=255),"invalid byte literal");
    return {ts:String(n),kind};
  }
  if(x.kind==="call"&&x.callee.kind==="field"){
    const {key,types,base}=x.callee;
    ensure(key==="add"&&!types.length&&x.args.length===1,"unsupported pointer operation "+key);
    const a=value(base,scope),b=value(x.args[0],scope,"usize");
    ensure(a.kind===ptr&&b.kind==="usize","bad pointer offset");
    return {ts:a.ts+".add("+b.ts+")",kind:ptr,base:a.base};
  }
  if(x.kind==="unary"&&x.op==="*"){
    const a=value(x.value,scope);
    ensure(a.kind===ptr,"invalid byte dereference");
    return {ts:a.ts+".v",kind:"u8",writable:x.value.kind==="path"};
  }
  if(x.kind==="binary"&&x.op==="<"){
    const a=value(x.lhs,scope),b=value(x.rhs,scope);
    ensure(a.kind===ptr&&b.kind===ptr&&a.base===b.base,"comparison across byte allocations");
    // Distinct allocations do not have comparable offsets. Every
    // assignment to a pointer below verifies the same provenance too.
    return {ts:a.ts+".i < "+b.ts+".i",kind:"bool"};
  }
  throw SyntaxError("unsupported byte expression "+x.kind);
}
function block(body:Statement[],scope:Map<string,Binding>):string{
  const out:Row=[];
  for(const s of body){
    ensure(!s.attrs.length,"attributed byte statement");
    if(s.kind==="let"){
      const mutable=s.pattern[0]==="mut",name=binding(s.pattern[+mutable]);
      ensure(s.value&&!s.otherwise&&s.pattern.length===1+Number(mutable)&&!scope.has(name),"invalid pointer local");
      const kind=s.annotation?shape(s.annotation):undefined;
      const v=value(s.value,scope,kind);
      ensure(!kind||kind===v.kind,"wrong pointer annotation");
      scope.set(name,{kind:v.kind,mutable,base:v.base});
      out.push("let "+name+" = "+v.ts+";");
      continue;
    }
    ensure(s.kind==="expr","nested pointer item");
    const x=s.value;
    if(x.kind==="loop"&&x.op==="while"&&x.input&&!x.pattern&&!x.label){
      const cond=value(x.input,scope);
      ensure(cond.kind==="bool"&&x.body.kind==="block"&&!x.body.label&&!x.body.modifier,"unsupported pointer loop");
      out.push("while ("+cond.ts+") "+block(x.body.statements,new Map(scope)));
    }else if(x.kind==="binary"&&x.op==="="){
      const a=value(x.lhs,scope),b=value(x.rhs,scope,a.kind);
      ensure(a.writable&&a.kind===b.kind&&a.base===b.base,"invalid raw assignment");
      out.push(a.ts+" = "+b.ts+";");
    }else throw SyntaxError("unsupported pointer statement");
  }
  return "{\n"+indent(out.join("\n"))+"\n}";
}
function render(f:FnItem,types:Set<string>){
  ensure(f.vis==="pub"&&f.modifiers.join()==="unsafe"&&!f.variadic&&!f.receiver&&
    !f.predicates.length&&!f.params.length&&!f.result&&f.body,"unsupported raw signature");
  let abi=false;
  for(const attr of f.attrs){
    if(["no_mangle","unsafe(no_mangle)"].includes(attr.join(""))){
      ensure(!abi,"repeated unmangled attribute");abi=true;
    }else ensure(metadataAttribute(attr),"unsupported pointer attribute");
  }
  const scope=new Map<string,Binding>();
  const args=f.args.map(a=>{
    const p=a.pattern;
    ensure(!a.attrs.length&&p.kind==="binding"&&!p.byRef&&!p.pinned&&!p.sub&&!scope.has(p.name),"invalid pointer argument");
    const key=binding(p.name),kind=shape(a.type.row);
    if(kind===ptr){types.add("Pmut");types.add("u8");}
    else types.add(kind);
    scope.set(key,{kind,mutable:p.mutable,base:kind===ptr?key:undefined});
    return key+": "+kind;
  });
  return "export function "+binding(f.name)+"("+args.join(", ")+") "+block(f.body,scope);
}
export function bytePointers(tokens:Row){
  let i=0;
  const attrs=new Set<string>(),notes:Row=[];
  while(i<tokens.length){
    if(tokens[i].startsWith("//")){notes.push(tokens[i++]);continue;}
    if(tokens[i]!=="#"||tokens[i+1]!=="!"||tokens[i+2]!=="[")break;
    const end=groupEnd(tokens,i+2),a=tokens.slice(i+3,end-1).join("");
    if(!["no_std","no_builtins",'crate_type="lib"'].includes(a)||attrs.has(a))return;
    attrs.add(a);i=end;
  }
  if(!attrs.has('crate_type="lib"'))return;
  const seen=new Set<string>(),types=new Set<string>();
  const code=bodyDeclarations(tokens.slice(i)).map(f=>{
    ensure(f.kind==="fn"&&!seen.has(f.name),"unexpected byte library item");
    seen.add(f.name);
    return [...f.notes,render(f,types)].join("\n");
  });
  ensure(types.has("Pmut"),"expected a mutable byte argument");
  const header='import { '+[...types].join(", ")+' } from "@ptr";';
  return [header,"",...notes,...code,""].join("\n").replace(/[\r\u2028\u2029]/g,"$&//");
}
