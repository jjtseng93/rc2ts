// Match exported literal arms before expanding their helper calls. In
// particular a later duplicate arm must not instantiate a second factory.
import type {Entry} from "./associated-impl-syntax";
import type {Notes} from "./enum-lookup";
import {parts} from "./fragment";
import {expandImports,importRules} from "./macro-imports";
import {decl} from "./receiver-types";
import {memberName,typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

export function unitTokens(scope:RecordScope,source=["rustc_ast","token"],local="tok"){
  const b=scope.find(["TokenKind"]);
  need(b?.kind==="enum"&&b.name==="TokenKind"&&b.owner.id==="rustc_ast::token","unresolved token enum");
  const d=decl(b);
  const units=new Set(parts(d.row.slice(d.start+3,-1)).map(e=>e.slice(attributes(e).end))
    .filter(e=>e.length===1).map(e=>e[0]));
  return (name:string)=>{
    const path=scope.variant([...source,name]);
    need(units.has(name)&&path?.name===b.name&&path.owner===b.owner&&path.variant===name,"expected unit token");
    return local+"."+memberName(name);
  };
}

export function pairFactories(scope:RecordScope,kind:string,names:Set<string>,notes:Notes,
  token:Entry,keyword:Entry,macro:Entry,symbol:(ns:string,name:string)=>string){
  const a=shape(token.d.row,`#[derive(Clone,Copy,Debug)] pub struct @id {pub tok:TokenKind,pub token_type:${kind},}`);
  const b=shape(keyword.d.row,`#[derive(Clone,Copy)] pub struct @id {pub kw:Symbol,pub token_type:${kind},}`);
  const h=shape(macro.d.row.slice(0,macro.d.start+4),"#[macro_export] macro_rules! @name {");
  need(a&&b&&h,"unverified pair declarations");
  const tok=typeName(a.id),kw=typeName(b.id),name=typeName(h.name),unit=unitTokens(scope);
  const body=macro.d.row.slice(macro.d.start+4,-1),rules=importRules(body,true);
  const path=["crate",...scope.id.split("::").slice(1)].join("::")+"::";
  const helpers=new Set<string>(),used=new Set<string>(),seen=new Set<string>();
  const output=[...notes(keyword.at),
    `export interface ${tok} {
    tok: TokenKind,
    token_type: ${kind},
}`,...notes(macro.at),
    `export interface ${kw} {
    kw: Symbol,
    token_type: ${kind},
}`,...notes(macro.at+macro.d.start+4),
    `function ${name}(rule: "@tok", tok: TokenKind, token_type: ${kind}): ${tok};
function ${name}(rule: "@kw" | "@sym", kw: Symbol, token_type: ${kind}): ${kw};
function ${name}(rule: string, value: TokenKind | Symbol, token_type: ${kind}) {
    return typeof value === "string" ? { kw: value, token_type } : { tok: value, token_type };
}
const pairs = {`];
  let at=macro.at+macro.d.start+4;
  for(const {pattern,expansion} of rules){
    output.push(...notes(at+1));
    at+=pattern.length+expansion.length+6;
    if(pattern[0]==="@"){
      const key=pattern[1];
      need(["tok","kw","sym"].includes(key)&&!helpers.has(key)&&shape(pattern.slice(2),
        key==="tok"?",$@field:ident":",$@field:ident,$@kind:ident"),"unexpected pair helper");
      helpers.add(key);
      continue;
    }
    need(pattern.length===1,"expected a fixed literal arm");
    const id=memberName(pattern[0]);
    if(seen.has(id))continue;
    seen.add(id);
    const call=expandImports(rules,pattern);
    need(call&&call[0]===name&&call[1]==="!"&&call[2]==="("&&call[3]==="@"&&call.at(-1)===")","pair macro call");
    const args=call.slice(3,-1),key=args[1],single=key==="tok",value=args[3],variant=single?value:args[5];
    need(helpers.has(key)&&shape(args.slice(2),single?",@value":",@value,@variant")&&names.has(variant),
      "unresolved pair arguments");
    const record=expandImports(rules,args);
    const fields=single?`tok:rustc_ast::token::${value}`:`kw:rustc_span::symbol::${key}::${value}`;
    need(record&&shape(record,`${path}${single?tok:kw} {
      ${fields},token_type:${path}${kind}::${variant}${single?"":","} }`),"unverified helper expansion");
    used.add(key);
    const resolved=single?unit(value):symbol(key,value);
    output.push(`    ${id}: () => ${name}("@${key}", ${resolved}, T.${variant}),`);
  }
  need(used.size===3,"missing literal arms or helpers");
  return [...output,...notes(macro.at+macro.d.row.length),"};","export { pairs as "+name+" };"].join("\n");
}
