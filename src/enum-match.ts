// Only the second member of each pair belongs to the destination enum.
export type Outputs<T> = T extends readonly [number,infer V,...infer R] ? V | Outputs<R> : never;
export function lookup<const T extends readonly (number|string|null)[]>(key:number,entries:T):Outputs<T> {
  for (let i=0;i<entries.length;i+=2) if (entries[i]===key) return entries[i+1] as Outputs<T>;
  throw new Error("unsupported token "+key);
}

// The pair itself is the pattern. Do not fold it to an ordinal arithmetic
// key, which could alias another arm on an invalid input.
type Pair=readonly [number,number];
type PairOutputs<T> = T extends readonly [Pair,infer V,...infer R] ? V | PairOutputs<R> : never;
export function match2<const T extends readonly (Pair|number|string|null)[]>(key:Pair,entries:T):PairOutputs<T> {
  for(let i=0;i<entries.length;i+=2){
    const p=entries[i];
    if(typeof p==="object"&&p!==null&&p[0]===key[0]&&p[1]===key[1])return entries[i+1] as PairOutputs<T>;
  }
  throw new Error("unmatched pair of enum discriminants");
}

// The compiler only selects this form for total, side-effect-free
// constructors. An unmatched panic arm remains lazy.
export function matchEnum<T extends number|{tag:number}>(value:{tag:number},arms:[number,NoInfer<T>][],panic?:string):T {
  for(const [key,result] of arms)if(value.tag===key)return result;
  throw new Error(panic??"unmatched variant");
}
