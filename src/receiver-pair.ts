import type {Calls} from "./receiver-calls";
import type {Row} from "./item-syntax";
import {fresh} from "./receiver-indexed";
import {groupEnd,identifierToken} from "./rust";
import {ty,type Type} from "./receiver-types";

// An Option filter inspects a borrowed value only on Some. Leave the
// tuple intact until the predicate succeeds and then bind the chosen slot.
export function filteredPair(c:Calls,row:Row,arms:{pattern:Row;expr:Row}[],expected:Type){
  if(arms.length!==2||arms[1].pattern.join("")!=="None")return;
  const p=arms[0].pattern,i=row.lastIndexOf("filter");
  if(i<2||row[i-1]!=="."||p[0]!=="Some"||p[2]!=="(")return;
  const name=p[5];
  if(p.join("")!=="Some((_,"+name+"))"||!identifierToken(name)||name==="_"||
    row.slice(i+1,i+5).join("")!=="(|_|"||groupEnd(row,i+1)!==row.length||
    !c.graph.ctx.scope.prelude("Some")||!c.graph.ctx.scope.prelude("None"))
    throw SyntaxError("expected a filtered optional pair");
  fresh(c,name);
  const input=c.expr(row.slice(0,i-1)),t=input.type,pair=t.args[0];
  if(t.name!=="Option"||t.binding||t.borrow||pair?.name!=="(,)"||pair.args.length!==2)
    throw SyntaxError("expected a pair result");
  const test=c.expr(row.slice(i+5,-1),ty("bool"));
  c.match(test.type,ty("bool"));
  c.locals.set(name,{type:pair.args[1],text:name});
  const some=c.expr(arms[0].expr,expected);
  c.locals.delete(name);
  const none=c.expr(arms[1].expr,expected);
  c.match(some.type,expected);
  c.match(none.type,expected);

  const temp=c.plan.fn.body!.includes("p")||c.locals.has("p")||c.functions.has("p")||c.graph.ctx.scope.find(["p"])?"$p":"p";
  return ["let "+temp+" = "+input.text+";","if ("+temp+" && "+(test.text.includes(" || ")?"("+test.text+")":test.text)+") {",
    "    let { second: "+name+" } = "+temp+";","    return "+some.text+";","}","return "+none.text+";"];
}

export function rangeAny(c:Calls,row:Row){
  if(row[0]!=="("||row[1]!=="0"||row[2]!=="..")return;
  const i=groupEnd(row,0);
  if(row.slice(i,i+4).join("")!==".any(|"||row[i+5]!=="|"||groupEnd(row,i+2)!==row.length)return;
  const name=fresh(c,row[i+4]);
  if(!identifierToken(name)||name==="_")throw SyntaxError("expected a range predicate binding");
  const limit=c.expr(row.slice(3,i-1),ty("usize"));
  c.match(limit.type,ty("usize"));
  c.locals.set(name,{text:name,type:ty("usize")});
  const test=c.expr(row.slice(i+6,-1),ty("bool"));
  c.locals.delete(name);
  c.match(test.type,ty("bool"));
  c.graph.caller.compat.add("anyIndex");
  return {type:ty("bool"),text:"anyIndex("+limit.text+", "+name+" => "+test.text+")"};
}
