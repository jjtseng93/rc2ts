// A block macro is in textual scope from its declaration onwards. Expand
// only a single expression rule. The existing pattern and body readers
// still check every expanded operation, branch and return in its caller.
import {BodyReader,type Expr} from "./body-syntax";
import {readPattern,type Pattern} from "./body-pattern";
import type {BodyExpressions} from "./body-expressions";
import {ensure} from "./body-inputs";
import {groupEnd,identifierName,identifierToken} from "./rust-tokens";
import {importRules,matchCaptures,selectImportRule,type Rule} from "./macro-imports";
import type {Row} from "./item-syntax";
import type {Value} from "./body-values";

type Expansion={
  rule:Rule;fragments:Map<string,string>;locals:Map<string,Value>;
  constructors:Set<string>;used:boolean;active?:boolean;
};
const builtins=new Set(["format","matches","assert","assert_eq","assert_ne","panic","unreachable"]);
const keywords=new Set(["true","false","if","else","return","as"]);
function single(row:Row){
  const parts=new BodyReader(row).read(),s=parts[0];
  ensure(parts.length===1&&s.kind==="expr"&&!s.attrs.length&&!s.semi,"expected a single macro expression");
  return s.value;
}
function matcher(pattern:Row){
  const fragments=new Map<string,string>();
  for(let i=0;i<pattern.length;){
    ensure(pattern[i]==="$","expected macro fragment");
    const repeated=pattern[i+1]==="(";
    if(repeated)i+=2;
    const name=pattern[i+1],kind=pattern[i+3];
    ensure(pattern[i]==="$"&&pattern[i+2]===":"&&identifierToken(name)&&name!=="crate"&&
      !fragments.has(name),"invalid local macro capture");
    fragments.set(name,kind);i+=4;
    if(repeated){
      ensure(kind==="tt"&&pattern.slice(i).join(" ")===") *","expected trailing token trees");
      break;
    }
    ensure(["expr","pat","pat_param","ident","literal"].includes(kind),"invalid local macro fragment");
    if(i<pattern.length)ensure([",",";","=>"].includes(pattern[i++]),"unsupported fragment separator");
  }
  return fragments;
}
// A closure written entirely inside the rule introduces its own bindings.
// Never cross a fragment boundary, which would let a call-site expression
// accidentally capture a definition-site argument after token expansion.
function closureScope(row:Row,start:number,expr:BodyExpressions){
  const end=groupEnd(row,start);
  const inside=row.slice(start+1,end-1);
  ensure(!inside.includes("$"),"macro fragment inside a closure");
  const x=single(inside),bindings=new Set<string>(["_"]);
  ensure(x.kind==="closure"&&!x.result,"expected a single closure");
  function bind(p:Pattern){
    if(p.kind==="tuple")return p.items.forEach(bind);
    if(p.kind==="wild")return;
    ensure(p.kind==="binding"&&!p.byRef&&!p.mutable&&!p.sub&&!bindings.has(p.name)&&
      !expr.space.ctx.scope.find([p.name])&&!expr.space.ctx.scope.variant([p.name]),
      "unverified macro closure binding");
    bindings.add(p.name);
  }
  for(const p of x.params)bind(readPattern(p));
  return {end,bindings};
}
function define(rule:Rule,expr:BodyExpressions):Expansion{
  const {pattern,expansion}=rule,fragments=matcher(pattern);
  const locals=new Map<string,Value>(),constructors=new Set<string>(),used=new Set<string>();
  const body:Row=[];
  // Rust captures expr as an AST node. Add explicit grouping before
  // reparsing tokens so e.g. !$test still negates the entire expression.
  let closure:ReturnType<typeof closureScope>|undefined;
  for(let i=0;i<expansion.length;i++){
    const s=expansion[i],next=expansion[i+1];
    if(closure?.end===i)closure=undefined;
    if(s==="("&&next==="|"){
      ensure(!closure,"nested macro closure");
      closure=closureScope(expansion,i,expr);
    }
    if(s==="$"){
      if(next==="("){
        const name=expansion[i+3];
        ensure(expansion[i-1]==="("&&expansion[i-2]==="!"&&builtins.has(expansion[i-3])&&
          expansion[i+2]==="$"&&fragments.get(name)==="tt"&&expansion[i+4]===")"&&
          expansion[i+5]==="*","unsupported local repetition");
        used.add(name);
        body.push(...expansion.slice(i,i+6));i+=5;continue;
      }
      const kind=fragments.get(next);
      ensure(kind&&kind!=="tt","unbound local macro variable");
      used.add(next);
      if(kind==="pat"||kind==="pat_param"){
        const open=expansion.lastIndexOf("(",i);
        ensure(expansion[open-2]==="matches"&&expansion[open-1]==="!"&&expansion[i-1]===","&&
          expansion[i+2]===")","unsupported location for a captured pattern");
      }
      ensure(expansion[i+2]!=="!","captured macro helper");
      if(kind==="expr"&&!(expansion[i-1]==="("&&expansion[i+2]===")"))body.push("(",s,next,")");
      else body.push(s,next);
      i++;continue;
    }
    // A literal field name does not participate in local name resolution.
    // Definition-site variables must still name the same lexical binding
    // at each expansion. Never capture a later shadow of that binding.
    if(identifierToken(s)&&expansion[i-1]!=="."&&!keywords.has(s)&&!closure?.bindings.has(identifierName(s))){
      const name=identifierName(s),scope=expr.space.ctx.scope;
      if(next==="!"&&builtins.has(name)){
        ensure(scope.prelude(name)&&!scope.macro([name]),"shadowed macro helper "+name);
      }else if(["Some","None","Ok","Err"].includes(name)){
        ensure(scope.prelude(name),"unverified macro constructor "+name);
        constructors.add(name);
      }else{
        const v=expr.locals.get(name);
        ensure(v&&next!=="!","unverified macro binding "+name);
        locals.set(name,v);
      }
    }
    ensure(!["#","'","::"].includes(s)&&!s.match(/\{[\p{ID_Start}_]/u),"unsupported local macro hygiene");
    body.push(s);
  }
  ensure(used.size===fragments.size,"unused local macro fragments");
  return {rule:{pattern,expansion:body},fragments,locals,constructors,used:false};
}

export class BlockMacros{
  private readonly visible:Map<string,Expansion>;
  private readonly own=new Map<string,Expansion>();
  constructor(parent?:BlockMacros){this.visible=new Map(parent?.visible);}
  declare(row:Row,expr:BodyExpressions){
    const name=row[2];
    ensure(row[0]==="macro_rules"&&row[1]==="!"&&identifierToken(name)&&name===identifierName(name)&&
      !this.visible.has(name)&&!expr.space.ctx.scope.macro([name])&&!builtins.has(name)&&
      row[3]==="{"&&groupEnd(row,3)===row.length,"invalid block macro "+name);
    const rules=importRules(row.slice(4,-1),true);
    ensure(rules.length===1,"expected a single local expression rule");
    const expansion=define(rules[0],expr);
    this.visible.set(name,expansion);
    this.own.set(name,expansion);
  }
  has(x:Extract<Expr,{kind:"macro"}>){
    return x.path.segments.length===1&&this.visible.has(identifierName(x.path.segments[0]));
  }
  expand(x:Extract<Expr,{kind:"macro"}>,expr:BodyExpressions,emit:(x:Expr)=>Row){
    const {segments,qualifier,args}=x.path;
    if(segments.length!==1)return;
    const m=this.visible.get(identifierName(segments[0]));
    if(!m)return;
    ensure(!qualifier&&args.every(a=>!a.length),"invalid local macro path");
    for(const [key,v] of m.locals)ensure(expr.locals.get(key)===v,"shadowed local macro binding "+key);
    for(const key of m.constructors)ensure(!expr.locals.has(key)&&!expr.items?.functions.has(key)&&
      !expr.items?.constants.has(key),"shadowed local macro constructor "+key);
    const captures=matchCaptures(m.rule.pattern,x.input);
    ensure(captures,"invalid arguments for "+segments[0]);
    for(const [key,kind] of m.fragments){
      if(kind==="tt")continue;
      const source=captures.get(key);
      ensure(Array.isArray(source),"expected a single fragment");
      if(kind==="expr")single(source);
      if(kind==="pat"||kind==="pat_param")readPattern(source);
    }
    const expanded=selectImportRule([m.rule],x.input,"crate");
    ensure(expanded,"invalid local macro expansion");
    const body=single(expanded.tokens);
    ensure(!m.active,"recursive block macro");
    m.active=true;
    try{
      const code=emit(body);
      m.used=true;
      return code;
    }finally{m.active=false;}
  }
  finish(){
    for(const [key,v] of this.own)ensure(v.used,"unconsumed local macro "+key);
  }
}
