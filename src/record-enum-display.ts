// Display may forward to an inherent method which exhaustively maps the
// unit variants to string literals and borrows the final text payload.
import {bind} from "./choice-head";
import {matchArms} from "./fragment";
import {recordDeclarations,type RecordBinding,type RecordScope} from "./record-index";
import {groupEnd,identifierToken,itemEnd} from "./rust";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import {typeName,variants} from "./record-fields";
import {underlying,type Definition} from "./record-schema";
import type {Row} from "./item-syntax";

// Only inspect an actual top-level invocation in the indexed expansion.
// Resolve its rules again in the declaring crate, never in the consumer.
function forwardedImpls(scope:RecordScope,tokens:Row){
  const rows:ReturnType<typeof recordDeclarations>["implementations"]=[];
  for(let i=0;i<tokens.length;){
    const end=itemEnd(tokens,i);
    need(end>i,"bad enum expansion");
    const row=tokens.slice(i,end),at=row.indexOf("!");
    i=end;
    if(at<3||row[0]!=="crate"||!["{","(","["].includes(row[at+1]))continue;
    const raw=row.slice(0,at);
    if(raw.length%2!==1||raw.some((s,i)=>i%2?s!=="::":!identifierToken(s)))continue;
    const path=raw.filter(x=>x!=="::"),m=scope.macro(path);
    if(!m?.owner.local||m.attribute||!m.rules.length)continue;
    const close=groupEnd(row,at+1);
    if(close!==row.length&&row.slice(close).join("")!==";")continue;
    const output=scope.expand(path,row.slice(at+2,close-1));
    if(output)rows.push(...recordDeclarations(output).implementations);
  }
  return rows;
}

// Both the declaration and the method must come from this very expansion.
// A handwritten impl in scope is not part of a generated enum declaration.
export function enumDescription(binding:RecordBinding,payload?:string){
  const {owner,name,expanded}=binding,expansion=owner.expansion?.(name);
  need(expansion&&expanded&&owner.primitive("str"),"unverified generated enum "+name);
  const {items,implementations}=recordDeclarations(expansion),decl=items.get(name);
  need(decl&&decl.row[decl.start]==="enum"&&decl.row[decl.start+2]==="{"&&
    decl.row.slice(decl.start+3,-1).join(" ")===expanded.join(" "),"unverified enum declaration "+name);
  const choices=variants(expanded);
  for(const [key,v] of choices)need(!v.fields&&(key===payload?v.tuple?.length===1:!v.tuple),
    "unsupported enum text variant "+key);
  for(const member of ["Display","Formatter","Result"]){
    const b=owner.find(["std","fmt",member]);
    need(b?.external?.replace(/^std::/,"core::")==="core::fmt::"+member,"unverified formatter "+member);
  }
  const forwards=[...implementations,...forwardedImpls(owner,expansion)].flatMap(({row})=>{
    const op=bind(row,`impl std::fmt::Display for @type {
      fn fmt(&self,@writer:&mut std::fmt::Formatter<'_>)->std::fmt::Result{
        @writer.write_str(self.@method())
      }
    }`,{type:[name]});
    return op?.method??[];
  });
  need(forwards.length===1,"missing or ambiguous Display for "+name);
  const method=typeName(forwards[0]);
  const sources=implementations.flatMap(({row})=>{
    const block=bind(row,"impl @type @@body",{type:[name]});
    if(!block||block.body[0]!=="{")return [];
    const item=recordDeclarations(block.body.slice(1,-1)).items.get(method);
    if(!item)return [];
    const result=payload?"&str":"&'static str";
    const body=bind(item.row,"pub fn @method(&self)->"+result+"{ match self @@cases }",{method:[method]});
    return body?[{source:"impl "+name+" { "+item.row.join(" ")+" }",cases:body.cases}]:[];
  });
  need(sources.length===1,"missing enum text mapping "+name);
  const {source,cases}=sources[0],arms=matchArms(cases.slice(1,-1));
  const members=[...choices.keys()];
  need(arms.length===members.length,"incomplete enum mapping "+name);
  if(payload){
    const last=arms.pop()!,bound=bind(last.pattern,"Self::@key(@value)",{key:[payload]});
    need(members.pop()===payload&&bound&&bind(last.value,"@value.as_ref()",bound),"expected borrowed enum text");
  }
  const labels=arms.map(({pattern,value},i)=>{
    const key=members[i],text=value.length===1?stringToken(value[0]):undefined;
    need(bind(pattern,"Self::@key",{key:[key]})&&text!==undefined,"invalid enum description "+key);
    return {key:typeName(key),text};
  });
  return {labels,method,source};
}

// Emit beside the enum constructors. A Map keeps explicit variant-to-text
// pairs without computing object property names, including empty strings.
export function recordDescription(d:Definition){
  if(!d.expanded||!d.choices)return;
  const last=[...d.choices.values()].at(-1);
  if(!last?.tuple||last.args.length!==1)return;
  const t=underlying(last.args[0]);
  if(t.def||t.name!=="Cow"||t.args[0]?.name!=="str"||t.args[0].def)return;
  const {method,labels,source}=enumDescription(d,last.name);
  const name=d.name+"_"+method,table="$"+d.name;
  need(labels.length&&!d.owner.find(["Map"])&&!d.owner.find([name]),"conflicting enum method "+name);
  const ts=[
    "const "+table+" = new Map([",
    ...labels.map(({key,text})=>"    ["+d.name+"."+key+", "+JSON.stringify(text)+"],"),
    "]);",
    "export const "+name+" = (self: "+d.name+") =>",
    '    typeof self === "number" ? '+table+'.get(self)! : self.v0;',
  ].join("\n");
  d.description={name,method};
  return {ts,source};
}
