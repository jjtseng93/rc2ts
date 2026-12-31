// An exported higher-order macro passes Rust literal tokens to another
// macro. The callback must see the original spelling (including zeroes and
// type suffixes) and whether the input to its matcher ends in a comma.
import {attributeComment,metadataAttribute} from "./item-attributes";
import {expandImports,importRules,type Rule} from "./macro-imports";
import {memberName,typeName} from "./record-fields";
import {functionHeader,parameter} from "./item-syntax";
import {groupEnd,identifierToken,rustTokens} from "./rust";

function literal(token:string){
  return /^(?:true|false|(?:0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*)(?:[ui](?:8|16|32|64|128|size))?)$/.test(token) ||
    /^(?:(?:b|c)?"(?:\\[\s\S]|[^"\\])*"|b?'(?:\\(?:u\{[a-fA-F\d_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'|(?:b|c)?r(#{0,255})"[\s\S]*?"\1)$/u.test(token);
}

// A ty fragment captured by the next macro is opaque. Keep the type
// spelling separate from the parameter identifier, with the same tokens.
// For example a lifetime and a borrowed type need a separating space.
function spelling(tokens:string[]){
  const text=tokens.map((t,i)=>i&&identifierToken(tokens[i-1])&&identifierToken(t)?" "+t:t).join("");
  const check=rustTokens(text);
  if(check.length===tokens.length&&check.every((t,i)=>t===tokens[i]))return text;
}

export function callbackMethods(tokens:string[],rule:Rule){
  const {pattern,expansion}=rule;
  if(pattern.length!==9||pattern[4]!==","||pattern[5]!=="$"||!identifierToken(pattern[6])||
     pattern[1]===pattern[6]||pattern[7]!==":"||pattern[8]!=="tt")return;
  if(expansion[4]!=="$"||expansion[5]!==pattern[6]||expansion[6]!==","||
     expansion[7]!=="["||groupEnd(expansion,7)!==expansion.length-2)return;
  const called=expandImports([rule],[pattern[1],",","[","]"]);
  if(!called||called[0]!==pattern[1]||called.slice(1,7).join("")!=="!([],["||
     called.length!==expansion.length-1||called.some((t,i)=>i>=7&&t!==expansion[i+1]))return;
  const list=called.slice(7,-3),rows:string[]=[],methods:{name:string;fields:[string,string][]}[]=[];
  let pos=0;
  const comments=new Map<number,string[]>();
  // The method list starts after the matcher, arrow, outer group, and
  // the tokens in $f!($args, [.
  const start=pattern.length+2+2+8;
  for(const t of tokens){
    if(!t.startsWith("//")){pos++;continue;}
    if(/^\/\/(?:!|\/(?!\/))/.test(t))return;
    const at=Math.max(0,Math.min(pos-start,list.length));
    comments.set(at,[...comments.get(at)??[],t]);
  }
  const notes=(i:number)=>{for(const line of comments.get(i)??[])rows.push("        "+line);};
  for(let i=0;i<list.length;){
    const h=functionHeader(list,i);
    if(!h||list[h.body]!==";"||h.generics.length||h.predicates.length||h.result.length||
       list[i+2]!=="("||groupEnd(list,i+2)!==h.body||list[h.body-2]===",")return;
    const params:[string,string][]=[];
    for(const param of h.params){
      const field=parameter(param);
      if(!field||field.mutable||field.type.includes("$"))return;
      const type=spelling(field.type);
      if(!type)return;
      params.push([field.name,type]);
    }
    while(i<=h.body)notes(i++);
    methods.push({name:h.name,fields:params});
    rows.push("        ["+[JSON.stringify(h.name),...params.map(p=>JSON.stringify(p))].join(", ")+"],");
  }
  notes(list.length);
  const callback="$"+memberName(pattern[1]),args="$"+memberName(pattern[6]);
  return {rows,methods,callback,args};
}

function methodList(name:string,tokens:string[],rule:Rule){
  const list=callbackMethods(tokens,rule);
  if(!list)return;
  const {callback,args,rows}=list;
  return [
    "export function "+typeName(name)+"<T, R>(",
    "    "+callback+": (args: T, methods: readonly [string, ...[string, string][]][]) => R,",
    "    "+args+": T,",
    ") {",
    "    return "+callback+"("+args+", [",...rows,"    ]);","}",
  ];
}

function forward(name:string,tokens:string[]){
  const body=tokens.filter(t=>!t.startsWith("//"));
  if(body[0]!=="(")return;
  const arrow=groupEnd(body,0);
  if(body[arrow]!=="=>"||!["(","[","{"].includes(body[arrow+1]))return;
  const end=groupEnd(body,arrow+1);
  if(end!==body.length&&!(end+1===body.length&&body[end]===";"))return;
  const arms=importRules(body,true),{pattern,expansion}=arms[0]??{};
  if(arms.length!==1||pattern[0]!=="$"||!identifierToken(pattern[1])||
      pattern[2]!==":"||!["path","ident"].includes(pattern[3]))return;
  if(expansion[0]!=="$"||expansion[1]!==pattern[1]||expansion[2]!=="!"||expansion[3]!=="("||
     groupEnd(expansion,3)!==expansion.length-1||expansion.at(-1)!==";")return;
  if(pattern.length!==4)return methodList(name,tokens,arms[0]);
  const called=expandImports(arms,[pattern[1]]);
  if(!called||called.length!==expansion.length-1||called.some((t,i)=>t!==expansion[i+1]))return;
  const input=called.slice(3,-2);
  if(input.some((token,i)=>i%2?token!==",":!literal(token)))return;
  const callback="$"+memberName(pattern[1]);
  // Keep the notes on individual literals next to the original entries.
  const rows:string[]=[],before:string[]=[],after:string[]=[];
  const start=arrow+6,limit=start+input.length;
  let index=0,inline=false;
  for(const token of tokens){
    if(token.startsWith("//")){
      if(/^\/\/(?:!|\/(?!\/))/.test(token))return;
      if(index<start)before.push(token);
      else if(index>limit)after.push(token);
      else if(inline)rows[rows.length-1]+=" "+token;
      else rows.push("        "+token);
      inline=false;
    }else{
      if(start<=index&&index<limit&&(index-start)%2===0){
        rows.push("        "+JSON.stringify(token)+",");
        inline=true;
      }
      index++;
    }
  }
  return [
    ...before,"export function "+typeName(name)+"<R>("+callback+": (literals: readonly string[], trailing: boolean) => R) {",
    "    return "+callback+"([",...rows,"    ], "+(input.at(-1)===",")+");","}",...after,
  ];
}

export function callbackMacros(tokens:string[]){
  if(!tokens.includes("macro_export")||!tokens.includes("macro_rules"))return;
  const out:string[]=[],seen=new Set<string>();
  let i=0;
  while(i<tokens.length){
    while(tokens[i]?.startsWith("//"))out.push(tokens[i++]);
    if(i===tokens.length)break;
    let enabled=false;
    while(tokens[i]==="#"&&tokens[i+1]==="["){
      const end=groupEnd(tokens,i+1),attr=tokens.slice(i+2,end-1);
      if(attr.length===1&&attr[0]==="macro_export"&&!enabled)enabled=true;
      else if(!metadataAttribute(attr))return;
      out.push(attributeComment(tokens.slice(i,end)));
      i=end;
      while(tokens[i]?.startsWith("//"))out.push(tokens[i++]);
    }
    if(!enabled||tokens[i]!=="macro_rules"||tokens[i+1]!=="!"||!identifierToken(tokens[i+2])||tokens[i+3]!=="{")return;
    const end=groupEnd(tokens,i+3),name=tokens[i+2],body=tokens.slice(i+4,end-1);
    const code=forward(name,body);
    if(!code||seen.has(typeName(name)))return;
    seen.add(typeName(name));
    out.push(...code,"");
    i=end;
  }
  if(seen.size)return out.join("\n").trimEnd()+"\n";
}
