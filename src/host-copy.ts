// Projection of derived Copy for records with a one- or two-field tuple
// variant. Preserve the interned values but give the mutable tag its own slot.
type Payload={tag:string;v0:object;v1:object|null};
type Tuple<K extends Payload>=K extends Payload?Pick<K,"tag"|"v0"|"v1">:never;
type RecordValue<K,D,E>={
  value:{kind:K;bounds:D};
  max_universe:number;
  var_kinds:E;
};
export function copy<K extends Payload,D,E>(r:RecordValue<K,D,E>):RecordValue<Tuple<K>,D,E>;
export function copy<D,E>(r:RecordValue<Payload,D,E>):RecordValue<Payload,D,E>{
  const v=r.value,k=v.kind;
  const kind={tag:k.tag,v0:k.v0,v1:k.v1};
  return {value:{kind,bounds:v.bounds},max_universe:r.max_universe,var_kinds:r.var_kinds};
}
export function assert_matches<T extends number>(value:T,choices:readonly T[]){
  if(!choices.includes(value))throw Error("assertion failed: unexpected variant "+value);
}
