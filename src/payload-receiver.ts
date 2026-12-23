// Evaluate the scrutinee once. In particular, open ranges may overlap,
// so checking the predicates and their bodies in source order matters.
import {VariantPatterns} from "./payload-pattern";
import {id} from "./receiver-inputs";
import type {Calls} from "./receiver-calls";
import {parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {matchRows} from "./record-repetitions";
import {groupEnd} from "./rust";
import {indent,stringToken} from "./record-code";
import {scalar,type Type} from "./receiver-types";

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
  if(!["unreachable","panic"].includes(name)||bang!=="!"||open!=="(")return;
  if(!c.graph.ctx.scope.prelude(name)||c.locals.has(name)||c.functions.has(name)||groupEnd(row,2)!==row.length)
    throw SyntaxError("invalid panic macro");
  c.graph.caller.compat.add(name);
  const [fmt,...args]=parts(row.slice(3,-1),true);
  if(!fmt)return name==="panic"?'panic("explicit panic")':"unreachable()";
  const raw=fmt.length===1?stringToken(fmt[0]):undefined;
  if(raw===undefined)throw SyntaxError("expected a format string");
  const chunks=raw.split("{}");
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

export function receiverMatch(c:Calls,row:Row,i:number,docs:Map<number,Row>,offset:number){
  let open=i+1;
  while(open<row.length&&row[open]!=="{")
    open=["(","["].includes(row[open])?groupEnd(row,open):open+1;
  if(open>=row.length)throw SyntaxError("expected receiver match body");
  const end=groupEnd(row,open),arms=matchRows(row.slice(i,end),open-i,true);
  if(!arms?.length)throw SyntaxError("empty receiver match");
  const returns=c.plan.result.name!=="()";
  if(returns&&(i!==0||offset!==0||end!==row.length))throw SyntaxError("expected a single returned match");
  const value=c.expr(row.slice(i+1,open)),{name,binding,borrow}=value.type;
  const table=binding&&c.graph.payloads.tables.get(id(binding));
  if(!table&&(binding||borrow||!/^(?:u(?:8|16|32|64|size)|i(?:8|16|32|size))$/.test(name)))
    throw SyntaxError("unsupported match input "+name);
  if(table&&(returns&&arms.at(-1)!.pattern.join("")!=="_"||!value.member&&!c.copy(value.type)))throw SyntaxError("expected a borrowed or copied input variant");
  const key=table?"v":offset?"n":"$value";
  const target=c.plan.fn.body!.includes(key)||c.locals.has(key)?"$value":key;
  // Compare the discriminant on the object being updated. A separate
  // destructured value loses the object refinement in native Bun.
  const writes=table&&arms.some(a=>a.pattern.some((t,i)=>t==="ref"&&a.pattern[i+1]==="mut"));
  const field=binding&&c.graph.payloads.keyed.has(id(binding))?binding.name:"tag";
  const tag=writes?target+"."+field:c.plan.fn.body!.includes("tag")||c.locals.has("tag")?"$tag":"tag";
  const choices=table&&binding?new VariantPatterns(c,binding,table,target,tag):undefined;
  const init=name==="u64"?"BigInt("+value.text+")":value.text;
  const lines=["const "+target+" = "+init+";"];
  if(choices&&!writes)lines.push("const { "+(tag===field?tag:field+": "+tag)+" } = "+target+";");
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
    const choice=remaining?choices?.read(pattern):undefined,local=choice?.local;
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
    }else if(block&&!returns){
      comments(at-1,at);
      const statements=expr.length&&expr.at(-1)!==";"&&expr.at(-1)!=="}"?[...expr,";"]:expr;
      const inner=statements===expr?docs:new Map([...docs].filter(([k])=>k<offset+cursor));
      body=c.block(statements,inner,offset+at);
      if(!body.slice(1,-1).trim())body="{}";
    }else{
      comments(at-Number(block),cursor);
      if(!returns&&expr.length===1&&expr[0]==="return")body="{ return; }";
      else{
        let code=diverging(c,expr);
        if(!code){
          const action=c.expr(expr,c.plan.result);
          c.match(action.type,c.plan.result);
          code=action.text;
        }
        body="{ "+(returns?"return ":"")+code+"; }";
      }
    }
    if(row[cursor]===","){comments(cursor,cursor+1);cursor++;}
    if(local&&!local.mutable){
      c.locals.delete(local.name);
      body="{\n    const "+local.name+" = "+local.from+";"+body.slice(1);
    }
    const predicate=remaining?"if ("+(choice?.test??condition(pattern,name,target))+") ":"";
    lines.push((j?"else ":"")+predicate+body);
  }
  if(remaining&&(!choices||choices.covered.size!==choices.table.size))throw SyntaxError("non-exhaustive receiver match");
  comments(cursor,end+Number(row[end]===";"));
  const whole=i===0&&end===row.length;
  return {text:whole?lines.join("\n"):"{\n"+indent(lines.join("\n"))+"\n}",end:end+Number(row[end]===";")};
}
