import {filteredPair} from "./receiver-pair";
// Evaluate the scrutinee once. In particular, open ranges may overlap,
// so checking the predicates and their bodies in source order matters.
import {diagnostic} from "./payload-predicate";
import {resolveVariant,VariantPatterns} from "./payload-pattern";
import {id} from "./receiver-inputs";
import {payloadCases} from "./payload-inputs";
import type {Calls} from "./receiver-calls";
import {parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {matchRows} from "./record-repetitions";
import {groupEnd,identifierToken} from "./rust";
import {typeName} from "./record-fields";
import {indent,stringToken} from "./record-code";
import {scalar,ty,type Type} from "./receiver-types";

function exact(literal:string){
  const token=literal.replaceAll("_","").replace(/n$/,"");
  return token.startsWith("-")?-BigInt(token.slice(1)):BigInt(token);
}

function condition(pattern:Row,name:string,subject:string){
  let i=0;
  const arms:Row=[];
  const number=()=>{
    const negative=pattern[i]==="-";
    if(negative)i++;
    const token=pattern[i++],value=token&&typedIntegerText(token,name,negative);
    if(!value)throw SyntaxError("invalid "+name+" pattern literal");
    return value;
  };
  for(;;){
    const lo=pattern[i]===".."?undefined:number();
    if(pattern[i]===".."){
      i++;
      const closed=pattern[i]==="=";
      if(closed)i++;
      const hi=i===pattern.length||pattern[i]==="|"?undefined:number();
      if(!hi&&(closed||!lo))throw SyntaxError("missing integer range bound");
      if(lo&&hi&&exact(hi)<exact(lo)+(closed?0n:1n))throw SyntaxError("empty integer range");
      const bounds:Row=[];
      if(lo)bounds.push(subject+" >= "+lo);
      if(hi)bounds.push(subject+(closed?" <= ":" < ")+hi);
      arms.push(bounds.join(" && "));
    }else arms.push(subject+" === "+lo);
    if(i===pattern.length)break;
    if(pattern[i++]!=="|")throw SyntaxError("unsupported range alternative");
  }
  return arms.join(" || ");
}

export function diverging(c:Calls,row:Row){
  const [name,bang,open]=row;
  if(bang!=="!"||open!=="(")return;
  if(!["unreachable","panic"].includes(name))return diagnostic(c,row);
  if(!c.graph.ctx.scope.prelude(name)||c.locals.has(name)||c.functions.has(name)||groupEnd(row,2)!==row.length)
    throw SyntaxError("invalid panic macro");
  c.graph.caller.compat.add(name);
  const [fmt,...args]=parts(row.slice(3,-1),true);
  if(!fmt)return name==="panic"?'panic("explicit panic")':"unreachable()";
  const raw=fmt.length===1?stringToken(fmt[0]):undefined;
  if(raw===undefined)throw SyntaxError("expected a format string");
  const format=args.length?raw:raw.replace(/\{([_\p{ID_Start}][_\p{ID_Continue}]*)\}/gu,(_,key:string)=>{
    if(!c.locals.has(key))throw SyntaxError("unknown format capture "+key);
    args.push([key]);
    return "{}";
  });
  const chunks=format.split("{}");
  if(chunks.length!==args.length+1||chunks.some(s=>/[{}]/.test(s)))throw SyntaxError("unsupported format expression");
  let message=JSON.stringify(chunks[0]);
  for(const [i,arg] of args.entries()){
    const v=c.expr(arg);
    if(v.type.binding||!scalar(v.type.name))throw SyntaxError("expected scalar format argument");
    message+=" + ("+v.text+")";
    if(chunks[i+1])message+=" + "+JSON.stringify(chunks[i+1]);
  }
  return name+"("+message+")";
}

// A simple scalar binding may be tested more than once without
// duplicating side effects. Only the selected arm is evaluated at runtime.
export function matchValue(c:Calls,row:Row,expected?:Type){
  const local=c.locals.get(row[1]);
  if(!local||local.type.binding||local.type.borrow||!scalar(local.type.name)||row[2]!=="{"||
     groupEnd(row,2)!==row.length)throw SyntaxError("expected a local scalar match input");
  const arms=matchRows(row,2,true);
  if(!arms?.length||arms.at(-1)!.pattern.join("")!=="_")throw SyntaxError("expected final default arm");
  let type=expected,text="";
  for(const [i,{pattern,expr}] of arms.entries()){
    if(i!==arms.length-1)text+=condition(pattern,local.type.name,local.text)+" ? ";
    const panic=diverging(c,expr);
    if(panic)text+=panic;
    else{
      const value=c.expr(expr,type);
      type??=value.type;
      c.match(value.type,type);
      text+=value.text;
    }
    if(i!==arms.length-1)text+=" :\n    ";
  }
  if(!type||type.borrow||!c.copy(type))throw SyntaxError("expected copied branch result");
  return {type,text};
}

export function receiverMatch(c:Calls,row:Row,i:number,docs:Map<number,Row>,offset:number,tail:boolean,result:Type=c.plan.result,depth=0){
  let open=i+1;
  while(open<row.length&&row[open]!=="{")
    open=["(","["].includes(row[open])?groupEnd(row,open):open+1;
  if(open>=row.length)throw SyntaxError("expected receiver match body");
  const end=groupEnd(row,open),arms=matchRows(row.slice(i,end),open-i,true);
  if(!arms?.length)throw SyntaxError("empty receiver match");
  const returns=tail&&end===row.length;
  if(returns){
    const pair=filteredPair(c,row.slice(i+1,open),arms,result);
    if(pair){
      const notes:Row=[];
      for(let j=i;j<end;j++)notes.push(...docs.get(j+offset)??[]);
      return {returns,text:[...notes,...pair].join("\n"),end};
    }
  }
  const value=c.expr(row.slice(i+1,open)),{name,binding,borrow}=value.type;
  const positional=!!binding&&c.graph.factories.enums.tables.get(id(binding))?.mode==="tuple";
  const unit=binding&&c.graph.factories.enums.tables.get(id(binding));
  const fieldCases=unit?.mode==="unit"?unit.cases:binding&&c.graph.fieldTags.get(id(binding));
  const table=binding&&(positional?payloadCases(binding):fieldCases?
    new Map([...fieldCases].map(([k,v],tag)=>[k,{...v,tag}])):c.graph.payloads.tables.get(id(binding)));
  if(!table&&(binding||borrow||!/^(?:u(?:8|16|32|64|size)|i(?:8|16|32|size))$/.test(name)))
    throw SyntaxError("unsupported match input "+name);
  if(table&&!value.member&&!c.copy(value.type))throw SyntaxError("expected a borrowed or copied input variant");
  const key=table?"v":offset?"n":"$value";
  const target=depth?key+"$"+depth:c.plan.fn.body!.includes(key)||c.locals.has(key)?"$value":key;
  // Check the original discriminant when binding named fields.
  // Destructuring it separately loses native Bun's object refinement.
  const nested=arms.some(({expr,pattern})=>expr[0]==="match"&&pattern.some((t,k)=>t==="("&&pattern[k+1]===expr[1]));
  const direct=table&&!positional&&(c.loops>0||nested||arms.some(({pattern})=>pattern.some((t,i)=>
    t==="ref"&&pattern[i+1]==="mut"||pattern[i-1]==="{"&&identifierToken(t)&&pattern[i+1]===",")));
  const field=binding&&c.graph.payloads.keyed.has(id(binding))?binding.name:"tag";
  const tag=unit?.mode==="unit"?target:direct?target+"."+field:depth?"tag$"+depth:c.plan.fn.body!.includes("tag")||c.locals.has("tag")?"$tag":"tag";
  // For positional subpatterns, read the tag and first slot together.
  // The tag guard precedes every comparison of the selected payload.
  const first=positional&&arms.some(({pattern})=>pattern.some((t,i)=>t==="("&&pattern[i+2]==="::"))?
    tag+"$field":undefined;
  const choices=table&&binding?new VariantPatterns(c,binding,table,target,tag,positional,first):undefined;
  const init=name==="u64"?"BigInt("+value.text+")":value.text;
  const dispatch=returns&&fieldCases&&unit?.mode!=="unit"&&arms.every(({pattern})=>!pattern.includes("|")&&pattern[0]!=="_");
  const lines=["const "+target+" = "+init+";"];
  if(positional&&binding){
    const type=c.graph.text(c.graph.caller,value.type);
    lines[0]="const "+target+": "+type+" = "+init+";";
    lines.push(first?"const ["+tag+", "+first+"] = "+target+";":"const "+tag+" = "+target+"[0];");
  }else if(choices&&!direct&&unit?.mode!=="unit")lines.push("const { "+(tag===field?tag:field+": "+tag)+" } = "+target+";");
  if(dispatch)lines.length=0;
  let remaining=true,cursor=open+1;
  const comments=(a:number,b:number)=>{
    for(let j=a;j<b;j++)lines.push(...docs.get(j+offset)??[]);
  };
  comments(i,open+1);
  for(const [j,{pattern,expr}] of arms.entries()){
    if(!remaining)throw SyntaxError("pattern following a wildcard");
    const part=cursor;
    cursor+=pattern.length+1;
    comments(part,cursor);
    const block=row[cursor]==="{",at=cursor+Number(block);
    cursor+=expr.length+2*Number(block);
    remaining=pattern.join("")!=="_";
    const choice=remaining?choices?.read(pattern):undefined;
    let local=choice?.local;
    if(!choices&&remaining&&pattern.length===1&&identifierToken(pattern[0])){
      const key=typeName(pattern[0]);
      if(c.locals.has(key)||c.functions.has(key)||c.state?.constants.has(key)||c.graph.ctx.scope.find([key])||
         ["BigInt","self","this","true","false"].includes(key))
        throw SyntaxError("ambiguous match binding "+key);
      local={name:key,type:value.type,from:target};
      remaining=false;
    }
    if(local&&!local.mutable)c.locals.set(local.name,{type:local.type,text:local.name});
    let body:string;
    if(local?.mutable){
      // A single write through ref mut is a write on the matched object.
      // No wrapper or local copy may hide the update from the caller.
      const assignment=expr.at(-1)===";"?expr.slice(0,-1):expr;
      if(!value.member||borrow!=="mut"||returns||assignment.length!==6||assignment[0]!=="*"||
         assignment[1]!==local.name||assignment[2]!=="="||assignment[4]!=="::")
        throw SyntaxError("expected one mutable variant assignment");
      const rhs=c.expr(assignment.slice(3),local.type);
      c.match(rhs.type,local.type);
      comments(at-Number(block),cursor);
      body="{ "+local.from+" = "+rhs.text+"; }";
    }else if(!block&&returns&&expr[0]==="match"){
      const match=receiverMatch(c,expr,0,docs,offset+at,true,result,depth+1);
      if(!match.returns)throw SyntaxError("expected a nested match expression");
      body="{\n"+indent(match.text)+"\n}";
    }else if(block){
      comments(at-1,at);
      const statements=!returns&&expr.length&&expr.at(-1)!==";"&&expr.at(-1)!=="}"?[...expr,";"]:expr;
      const inner=statements===expr?docs:new Map([...docs].filter(([k])=>k<offset+cursor));
      body=c.block(statements,inner,offset+at,returns);
      if(!body.slice(1,-1).trim())body="{}";
    }else{
      comments(at-Number(block),cursor);
      if(!returns&&c.plan.result.name==="()"&&expr.length===1&&expr[0]==="return")body="{ return; }";
      else{
        let code=diverging(c,expr);
        if(!code){
          const expected=returns?result:ty("()"),action=c.expr(expr,expected);
          c.match(action.type,expected);
          code=action.text;
        }
        body="{ "+(returns?"return ":"")+code+"; }";
      }
    }
    if(row[cursor]===","){comments(cursor,cursor+1);cursor++;}
    if(local&&!local.mutable){
      c.locals.delete(local.name);
      const rest=body[1]==="\n"?body.slice(1):"\n    "+body.slice(1,-1).trim()+"\n}";
      // On a loop back edge, keep the tag test on the original object.
      // A destructured field then retains that refinement in Bun AOT.
      const binding=(c.loops||nested)&&direct&&local.from.startsWith(target+".")?
        "{ "+local.from.slice(target.length+1)+": "+local.name+" } = "+target:
        local.name+" = "+local.from;
      body="{\n    const "+binding+";"+rest;
    }
    if(dispatch&&binding){
      const item=resolveVariant(c,binding,pattern,0);
      if(local||choice?.test!==item.text+" === "+tag)throw SyntaxError("expected independent field alternatives");
      lines.push("case "+item.text+": "+(body.startsWith("{ return ")&&!body.includes("\n")?body.slice(2,-2):body));
      continue;
    }
    const last=returns&&choices&&j===arms.length-1&&choices.covered.size===choices.table.size;
    const predicate=remaining&&!last?"if ("+(choice?.test??condition(pattern,name,target))+") ":"";
    lines.push((j?"else ":"")+predicate+body);
  }
  if(remaining&&(!choices||choices.covered.size!==choices.table.size))throw SyntaxError("non-exhaustive receiver match");
  comments(cursor,end+Number(row[end]===";"));
  if(dispatch)return {returns,text:"switch ("+init+"."+field+") {\n"+indent(lines.join("\n"))+"\n}",end};
  const whole=(i===0||returns)&&end===row.length;
  return {returns,text:whole?lines.join("\n"):"{\n"+indent(lines.join("\n"))+"\n}",end:end+Number(row[end]===";")};
}
