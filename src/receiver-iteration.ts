import type {Calls} from "./receiver-calls";
import {fresh} from "./receiver-indexed";
import {id} from "./receiver-inputs";
import {bind,equal,subst} from "./receiver-types";
import {shape} from "./record-repetitions";
import type {Row} from "./item-syntax";

// A borrowed boxed slice and a distinct sibling field provide the same
// &mut item type. Validate both places before exposing the mutable element.
export function chainLoop(c:Calls,row:Row){
  const f=shape(row,"for @name in @owner.@array.iter_mut().chain(@iter::once(&mut @owner.@one))");
  if(!f)return;
  const owner=c.locals.get(f.owner),b=owner?.type.binding;
  const input=b&&c.graph.inputs.shapes.get(id(b)),array=input?.fields.get(f.array),one=input?.fields.get(f.one);
  const scope=c.graph.ctx.scope;
  if(owner?.type.borrow!=="mut"||!input?.fieldsOnly||!array?.boxedSlice||!one||one.boxedSlice||
    !equal(array.type,one.type)||f.iter!=="iter"||c.locals.has(f.iter)||c.functions.has(f.iter)||
    c.state?.constants.has(f.iter)||!scope.prelude("Iterator"))
    throw SyntaxError("unverified chained iteration");
  const name=fresh(c,f.name),t=subst(one.type,bind(input.params,owner.type.args));
  c.graph.caller.compat.add("iter");
  return {name,type:{...t,borrow:"mut" as const},source:"iter.chain("+owner.text+"."+f.array+", iter.once("+owner.text+"."+f.one+"))"};
}
