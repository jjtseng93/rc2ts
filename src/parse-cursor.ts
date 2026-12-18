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

export function looks(...kinds:number[]|["is_lifetime"]) {
  return (t:Token)=>kinds[0]==="is_lifetime" ? t.is_lifetime() :
    typeof t.kind==="number" && (kinds as number[]).includes(t.kind);
}
