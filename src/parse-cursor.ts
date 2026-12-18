import {Token} from "../output/rustc_ast/src/token.partial";
import {TokenCursor,TokenTreeCursor} from "../output/rustc_ast/src/tokenstream.partial";
import {Stack} from "./stream";

// Derived Clone copies each cursor position but shares immutable token streams.
function copyPosition(cursor:TokenTreeCursor) {
  return new TokenTreeCursor(cursor.stream,cursor.next_idx);
}
export function clone(cursor:TokenCursor) {
  const stack=Stack.new<TokenTreeCursor>();
  for(let i=0;i<cursor.stack.len();i++) stack.push(copyPosition(cursor.stack.get(i)));
  return new TokenCursor(copyPosition(cursor.curr),stack);
}

export function looks(...kinds:(number|string)[]) {
  return (t:Token)=>{
    if(kinds[0]==="is_lifetime")return t.is_lifetime();
    if(typeof t.kind==="number")return kinds.includes(t.kind);
    for(const k of kinds)if(typeof k==="string" && t.is_keyword(k))return true;
    return false;
  };
}
