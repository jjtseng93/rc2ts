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

type Qualifiers=readonly {kw:string}[];
export function looks(...kinds:(number|string)[]) {
  return predicate(kinds,null);
}
export function looksFn(quals:Qualifiers) {
  return predicate([],quals);
}

// All lookahead predicates used by this path share one native callback target.
function predicate(kinds:(number|string)[],quals:Qualifiers|null) {
  return (t:Token)=>{
    if(quals) {
      if(t.is_keyword("fn"))return true;
      const id=t.non_raw_ident();
      return id!==null && quals.some(q=>q.kw===id.name) && id.is_reserved();
    }
    if(kinds[0]==="is_lifetime")return t.is_lifetime();
    if(typeof t.kind==="number")return kinds.includes(t.kind);
    for(const k of kinds)if(typeof k==="string" && t.is_keyword(k))return true;
    return false;
  };
}
