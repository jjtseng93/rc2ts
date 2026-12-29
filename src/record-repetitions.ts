// Recover a repeated enum's shape from the selected rule, not its spelling.
// Keep the capture names live until we have checked its concrete expansion.
import {metadataAttribute} from "./item-attributes";
import {functionHeader,parts,type Row} from "./item-syntax";
import type {Rule} from "./macro-imports";
import {memberName,typeName} from "./record-fields";
import {attributes,recordDeclarations,type Declaration,type RecordScope} from "./record-index";
import {groupEnd,identifierToken,itemEnd,rustTokens} from "./rust";

export type Macro=NonNullable<ReturnType<RecordScope["macro"]>>;
export type Invocation={name:string;input:Row;macro:Macro};
export type Capture=Record<string,string>;

// @n binds an identifier, $@n binds the name after a literal '$'. A second
// occurrence must denote the same token, including across nested repetitions.
const cache=new Map<string,Row>();
export function shape(tokens:Row,pattern:string,names:Capture=Object.create(null)){
  let form=cache.get(pattern);
  if(!form)cache.set(pattern,form=rustTokens(pattern));
  let i=0;
  for(let j=0;j<form.length;j++,i++){
    const value=tokens[i];
    if(form[j]==="@"&&form[j+1]==="@"){if(value!=="@")return;j++;continue;}
    if(form[j]!=="@"){
      if(value!==form[j])return;
      continue;
    }
    const key=form[++j];
    if(!identifierToken(value)||value==="_"||!identifierToken(key)||
       Object.hasOwn(names,key)&&names[key]!==value)return;
    names[key]=value;
  }
  if(i===tokens.length)return names;
}

export function requireShape(tokens:Row,pattern:string,names:Capture){
  if(!shape(tokens,pattern,names))
    throw SyntaxError("unsupported repetition in "+tokens.slice(0,9).join(" "));
}

export function metadata(attrs:Row[]){
  return attrs.every(a=>metadataAttribute(a)||
    a[0]==="derive"&&a[1]==="("&&groupEnd(a,1)===a.length&&
    parts(a.slice(2,-1)).every(p=>/^(?:(?:rustc_macros::)?(?:Encodable|Decodable|StableHash)|Copy|Clone|Debug|Eq|Hash|PartialEq|Ord|PartialOrd)$/.test(p.join(""))));
}

// Each method must be a public, inherent, non-generic function. Reassemble
// the item boundaries to catch shadowing and unsupported impl members.
export function methodRows(body:Row,checkName=typeName){
  const members=new Map<string,Row>();
  for(let i=0;i<body.length;){
    const {attrs,end}=attributes(body,i);
    if(!metadata(attrs)||body[end]!=="pub")throw SyntaxError("unsupported enum method visibility or attribute");
    const header=functionHeader(body,end+1);
    if(!header||header.generics.length||header.predicates.length||body[header.body]!=="{"||members.has(header.name))
      throw SyntaxError("unsupported or duplicate enum method "+body[end+2]);
    const next=groupEnd(body,header.body);
    members.set(checkName(header.name),body.slice(end+1,next));
    i=next;
  }
  return members;
}

export function enumRule(rule:Rule,names:Capture){
  const t=rule.expansion,{attrs,end}=attributes(t);
  if(!metadata(attrs)||t[end+4]!=="{")throw SyntaxError("invalid repeated enum attributes or body");
  const k=groupEnd(t,end+4);
  requireShape(t.slice(end,k),"pub enum $@type { $( $@value, )* }",names);
  requireShape(t.slice(k,k+4),"impl $@type {",names);
  const stop=groupEnd(t,k+3);
  const methods=methodRows(t.slice(k+4,stop-1));
  const tail=t.slice(stop);
  if(tail.length&&itemEnd(tail,0)!==tail.length)throw SyntaxError("unexpected items after repeated enum");
  return {methods,tail};
}

export function concreteEnum(scope:RecordScope,call:Invocation,id:string,values:Row){
  if(new Set(values).size!==values.length)throw SyntaxError("duplicate variant in "+id);
  const expanded=scope.expand([call.name],call.input);
  const binding=scope.find([id]);
  if(!expanded||binding?.owner!==scope||binding.kind!=="enum"||binding.name!==id)
    throw SyntaxError("unresolved repeated enum "+id);
  const decl=recordDeclarations(expanded).items.get(id);
  if(!decl||decl.row[decl.start]!=="enum"||decl.vis!=="pub"||!metadata(decl.attrs))
    throw SyntaxError("missing public repeated enum "+id);
  const cases=parts(decl.row.slice(decl.start+3,-1));
  if(binding.expanded?.join(" ")!==decl.row.slice(decl.start+3,-1).join(" ")||
      cases.length!==values.length||cases.some((p,i)=>p.length!==1||p[0]!==values[i]))
    throw SyntaxError("repeated variants differ from input for "+id);
  return decl;
}

// A payload can omit a match arm only when its declaration really has no
// variants. Never infer this property from an absent module or failed lookup.
export function emptyEnum(decl:Declaration){
  const {row,start}=decl;
  return metadata(decl.attrs)&&row[start]==="enum"&&row.slice(start+2).join(" ")==="{ }";
}

// Split a tail match without splitting commas in calls or consuming the
// next pattern after a block arm. Callers validate the patterns themselves.
export function matchRows(body:Row,open:number,emptyBlocks=false){
  if(body[0]!=="match"||body[open]!=="{"||groupEnd(body,open)!==body.length)return;
  const rows:{pattern:Row;expr:Row}[]=[];
  for(let i=open+1;i<body.length-1;){
    const at=i;
    while(i<body.length-1&&body[i]!=="=>"){
      if(body[i]===","||body[i]===";")return;
      i=["(","[","{"].includes(body[i])?groupEnd(body,i):i+1;
    }
    if(at===i)return;
    const pattern=body.slice(at,i);
    if(body[i++]!=="=>")return;
    const start=i;
    let expr:Row;
    if(body[i]==="{"){
      i=groupEnd(body,i);
      expr=body.slice(start+1,i-1);
      if(body[i]===",")i++;
    }else{
      while(i<body.length-1&&body[i]!==","){
        if(body[i]==="=>"||body[i]===";")return;
        i=["(","[","{"].includes(body[i])?groupEnd(body,i):i+1;
      }
      expr=body.slice(start,i);
      if(body[i]===",")i++;
    }
    if(!expr.length&&(!emptyBlocks||body[start]!=="{"))return;
    rows.push({pattern,expr});
  }
  return rows;
}

// Forwarding accepts only unit variants and irrefutable one-field patterns.
export function receiverMatch(body:Row,mode?:"wildcard-field"){
  const rows=body[1]==="self"&&matchRows(body,2);
  if(!rows)return;
  const arms=new Map<string,{local?:string;expr:Row}>();
  for(const {pattern,expr} of rows){
    if(pattern[0]!=="Self"||pattern[1]!=="::"||pattern.length<3)return;
    const key=memberName(pattern[2]);
    if(arms.has(key))return;
    let local:string|undefined;
    if(pattern.length!==3){
      if(pattern.length!==6||pattern[3]!=="("||pattern[5]!==")"||!identifierToken(pattern[4]))return;
      if(pattern[4]==="_"&&mode!=="wildcard-field")return;
      local=pattern[4]==="_"?"_":typeName(pattern[4]);
    }
    arms.set(key,{local,expr});
  }
  return arms;
}

// Keep finite numeric suffixes finite. Template literal types do not turn
// a list of three exact names into a type accepting every number.
export function literalKeys(keys:string[]){
  const all=keys.map(s=>JSON.stringify(s)).join(" | ");
  const m=keys.map(s=>/^([\p{ID_Start}_][\p{ID_Continue}_]*?)(0|[1-9][0-9]*)$/u.exec(s));
  const prefix=m[0]?.[1];
  if(!prefix||m.some(p=>p?.[1]!==prefix||!Number.isSafeInteger(Number(p[2]))||/[0-9]$/.test(prefix)))return all;
  const compact="`"+prefix+"${"+m.map(p=>p![2]).join(" | ")+"}`";
  return compact.length<all.length?compact:all;
}
