// A field access can call an external context provider. Evaluate it once,
// keep the arm order, and handle None independently of the numeric tag 0.
import {type Row} from "./item-syntax";
import type {Calls} from "./receiver-calls";
import {id} from "./receiver-inputs";
import {matchRows} from "./record-repetitions";
import {resolveVariant} from "./payload-pattern";
import {diagnostic} from "./payload-predicate";
import {ty} from "./receiver-types";
import {groupEnd} from "./rust";
import {typeName} from "./record-fields";

export function optionValue(c:Calls,row:Row,name:string){
  if(row[0]!=="match")return;
  const open=row.indexOf("{",1);
  if(open<3||groupEnd(row,open)!==row.length)return;
  const arms=matchRows(row,open,true);
  if(!arms?.length||!arms.some(a=>a.pattern[0]==="Some"))return;
  const value=c.expr(row.slice(1,open)),t=value.type,inner=t.args[0],b=inner?.binding;
  const table=b&&c.graph.factories.enums.tables.get(id(b)),scope=c.graph.ctx.scope;
  if(t.name!=="Option"||t.binding||t.borrow||!b||inner.args.length||table?.mode!=="unit"||!c.copy(inner)||
     !scope.prelude("Some")||!scope.prelude("None")||["Some","None"].some(id=>c.locals.has(id)||c.functions.has(id)))
    throw SyntaxError("unverified optional enum scrutinee");
  const temp="$"+name,seen=new Set<string>(),lines:Row=[];
  let none=false,rest=false;
  for(const {pattern,expr} of arms){
    let test:string|undefined,catchAll:string|undefined;
    if(pattern.length===1&&pattern[0]==="None"&&!none){
      test=temp+" === null";none=true;
    }else if(pattern[0]==="Some"&&pattern[1]==="("&&groupEnd(pattern,1)===pattern.length&&!rest){
      const p=pattern.slice(2,-1);
      if(p.length===1&&none&&seen.size<table.cases.size){
        catchAll=typeName(p[0]);rest=true;
        if(c.locals.has(catchAll)||c.functions.has(catchAll)||scope.find([catchAll])||c.state?.constants.has(catchAll))
          throw SyntaxError("ambiguous match binding");
        c.locals.set(catchAll,{text:temp,type:inner});
      }else{
        const v=resolveVariant(c,b,p,0);
        if(!table.cases.has(v.variant)||seen.has(v.variant)||v.end!==p.length)throw SyntaxError("invalid optional enum pattern");
        seen.add(v.variant);test=temp+" === "+v.text;
      }
    }else throw SyntaxError("invalid optional match");
    const rhs=diagnostic(c,expr)??(expr.length===1&&["true","false"].includes(expr[0])?expr[0]:undefined);
    if(!rhs)throw SyntaxError("expected a boolean or diagnostic");
    if(catchAll)c.locals.delete(catchAll);
    lines.push(test?test+" ? "+rhs:rhs);
  }
  if(!none||!rest)throw SyntaxError("non-exhaustive optional match");
  return {init:"const "+temp+" = "+value.text+";",text:lines.join(" :\n    "),type:ty("bool")};
}
