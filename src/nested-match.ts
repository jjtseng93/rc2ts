// Runtime predicates for Rust tuple patterns. Test a discriminant before
// inspecting its fields. A non-selected alternative may have no payload.

type Tagged={readonly tag:string;readonly data?:unknown};

export function matches(value:Tagged,tag:string,slot:number,first:number,second:number){
  if(value.tag!==tag)return false;
  if(!("data" in value))throw TypeError("missing variant payload");
  const values=value.data;
  if(!Array.isArray(values)||slot<0||slot>=values.length)throw TypeError("missing tuple field");
  const selected:unknown=values[slot];
  if(!selected||typeof selected!=="object"||!("tag" in selected))throw TypeError("expected enum payload");
  const kind=selected.tag;
  if(typeof kind!=="number")throw TypeError("expected numeric discriminant");
  return kind===first||kind===second;
}
