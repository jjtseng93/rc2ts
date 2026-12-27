// A fieldless ordered enum paired with a record containing its ordinal and a
// statement offset. Keep its discriminant order and its real builder method.
import {binding} from "./flow-bindings";
import {item} from "./fragment";
import type {RecordIndex} from "./record-index";
import {shape,requireShape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {substitute} from "./visitor-walker";

export function indexedEffect(ctx:RecordIndex,tag:string,key:string){
  const owner=binding(ctx.scope,tag,"enum").owner;
  const {tokens,items}=owner.source();
  const def=item(tokens,"enum",tag),impl=item(tokens,"impl",tag),record=item(tokens,"struct",key);
  const n=shape(def.tokens,"enum @tag { @early, @primary, }");
  if(!n||owner!==binding(ctx.scope,key,"struct").owner||
      !items.get(tag)?.attrs.some(a=>a[0]==="derive"&&a.includes("Ord"))||
      !items.get(key)?.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq")))
    throw SyntaxError("expected ordered enum and comparable key");
  requireShape(record.tokens,"pub struct @key { @offset:usize, @field:@tag, }",n);
  requireShape(impl.tokens,`impl @tag {
    const fn @build(self,@offset:usize)->@key { @key { @field:self,@offset } }
  }`,n);
  const ts=substitute(`export enum @tag { @early, @primary }

export function @build(self: @tag, @offset: number): @key {
    return { @field: self, @offset };
}

export interface @key {
    @offset: number,
    @field: @tag,
}
`,n);
  const source=[...def.tokens,...impl.tokens,...record.tokens].join(" ");
  const report=checkSimilarity(owner.id+"::"+tag,source,ts);
  return {n,report,spec:ctx.provide(owner,tag,ts)};
}
