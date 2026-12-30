// Standard assertion messages are lazy: only the operands run on success.
// A panic expression has Rust's never type, even in an otherwise typed arm.
import {ensure} from "./body-inputs";
import {parseArg,type BodyExpressions} from "./body-expressions";
import {formatMessage} from "./body-write";
import {formatLayout} from "./std-format-str";
import type {StandardBindings} from "./body-standard-bindings";
import {bool,never,primitive,unit,value,type Term,type Value} from "./body-values";
import type {Expr} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {identifierToken} from "./rust";

const failures=new Set(["panic","unreachable","todo","unimplemented"]);
const streams=new Set(["print","println","eprint","eprintln"]);
const assertions=new Set(["assert","debug_assert","assert_eq","assert_ne","debug_assert_eq","debug_assert_ne",
  "assert_matches","debug_assert_matches"]);
function comparable(t:Term){
  if(t.binding||t.parameter||t.container||t.region||t.pointee)return false;
  if(t.def)return t.def.kind==="enum"&&t.def.cases.every(c=>c.form==="unit");
  return primitive(t.name)||t.name==="String";
}
function message(space:StandardBindings,expr:BodyExpressions,rows:Row[]){
  if(!rows.length)return;
  const [head,...rest]=rows;
  const pattern=head.length===1?stringToken(head[0]):undefined;
  ensure(pattern!==undefined,"expected a literal format string");
  const explicit:Value[]=[],locals=new Map(expr.locals),setup:Row=[];
  const named=new Map<string,Value>();
  for(const arg of rest){
    if(arg.length>2&&identifierToken(arg[0])&&arg[1]==="="){
      // Named arguments can have effects. Do not reorder them to match
      // the order of fields in the format string.
      ensure(!named.has(arg[0]),"duplicate named format argument");
      const v=expr.expr(parseArg(arg.slice(2)),setup);
      named.set(arg[0],v);
    }else{
      ensure(!named.size,"positional argument after named argument");
      explicit.push(expr.expr(parseArg(arg),setup));
    }
  }
  ensure(!setup.length,"format argument requires nonlocal setup");
  if(!named.size)return formatMessage(space,pattern,explicit,locals);
  const keys=[...named.keys()],used=formatLayout(pattern).captures.filter(n=>named.has(n));
  ensure(used.length===named.size,"unused named format argument");
  if(used.every((name,i)=>name===keys[i])){
    for(const [name,v] of named)locals.set(name,v);
    return formatMessage(space,pattern,explicit,locals);
  }
  const formal:Row=[],actual:Row=[];
  const bind=(v:Value)=>{
    const name=expr.fresh();
    formal.push(name);
    actual.push(v.ts);
    return {...v,ts:name};
  };
  const params=explicit.map(bind);
  for(const [name,v] of named)locals.set(name,bind(v));
  const call=formatMessage(space,pattern,params,locals);
  return "(("+formal.join(", ")+") => "+call+")("+actual.join(", ")+")";
}
export function standardMacro(space:StandardBindings,expr:BodyExpressions,x:Extract<Expr,{kind:"macro"}>,out:Row){
  const {path,input}=x,key=path.segments.join("::");
  if(!failures.has(key)&&!streams.has(key)&&!assertions.has(key))return;
  const scope=space.ctx.scope;
  ensure(!path.qualifier&&path.args.every(r=>!r.length)&&scope.prelude(key)&&!scope.macro(path.segments),
    "shadowed standard macro "+key);
  const args=parts(input,true);
  if(failures.has(key)){
    let msg=message(space,expr,args);
    if(key==="panic")msg??='"explicit panic"';
    if(key==="todo"){
      const prefix=JSON.stringify("not yet implemented"+(msg?": ":""));
      return value(never,space.helper("panic")+"("+prefix+(msg?" + "+msg:"")+")");
    }
    return value(never,space.helper(key)+"("+(msg??"")+")");
  }
  if(streams.has(key)){
    const msg=message(space,expr,args),line=key.endsWith("ln"),error=key[0]==="e";
    ensure(line||msg!==undefined,"print needs a format string");
    const host=line?"console":key;
    ensure(!space.used.has(host)&&!expr.locals.has(host),"shadowed host output "+host);
    if(line)return value(unit,"console."+(error?"error":"log")+"("+(msg??"")+")");
    return value(unit,space.helper(key)+'("{}", '+msg+')');
  }
  const debug=key.startsWith("debug_"),equal=key.endsWith("_eq"),pair=equal||key.endsWith("_ne");
  ensure(!debug||space.cfg.has("debug_assertions"),"expected debug assertion configuration");
  if(!debug&&key!=="assert_ne"&&args.length===(pair?2:1))return;
  // Retain the word/derived Debug formatter for these specialized calls.
  if(key==="debug_assert"&&args.length>1&&space.wide)return;
  const matches=key.endsWith("_matches");
  ensure(args.length>=(pair||matches?2:1),"missing assertion operand");
  const lhs=args.shift()!;
  const first=matches?expr.expr({...x,path:{segments:["matches"],args:[[]]},input:[...lhs,",",...args.shift()!]},out,bool):
    expr.expr(parseArg(lhs),out,pair?undefined:bool);
  let test=first.ts;
  if(pair){
    const setup:Row=[],other=expr.expr(parseArg(args.shift()!),setup,first.type);
    ensure(!setup.length&&comparable(first.type)&&first.type.borrow===other.type.borrow,"unresolved equality assertion");
    const stored=(v:Value)=>v.type.name==="String"&&v.type.borrow==="mut"?v.ts+".text":v.ts;
    const left=stored(first),right=stored(other);
    if(!args.length&&(!debug||equal&&first.type.name!=="String"&&first.type.name!=="str"&&first.type.name!=="char")&&
       (equal||!["u64","u128","i64","i128"].includes(first.type.name)))
      return value(unit,space.helper(key)+"("+left+", "+right+")");
    test="("+left+" "+(equal?"===":"!==")+" "+right+")";
  }
  const msg=message(space,expr,args);
  if(!msg)return value(unit,space.helper(debug?"debug_assert":"assert")+"("+test+")");
  return value(unit,"("+test+" ? undefined : "+space.helper("panic")+"("+msg+"))");
}
