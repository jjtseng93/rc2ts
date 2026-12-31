// The caller's enum declarations determine the valid variant identifiers
// and payloads. Only a discriminant is tested at runtime, never Rust text.
type Witness={readonly $case?:string};
type Case=Witness&{readonly tag:string};
type Key<T extends Witness>=Exclude<T["$case"],undefined>;
type Arm<T extends Witness,K>=T extends Witness?K extends Key<T>?T:never:never;
type Field<T>=Extract<keyof T,`v${number}`>;
type Index<T>=Field<T> extends infer P?P extends `v${infer N extends number}`?N:never:never;
type Element<T>=T[Field<T>];
type Payload<T>=T extends {readonly _0:infer V extends Case}?V:never;
function has(key:string,tag:string){return key===tag||key.endsWith("::"+tag);}

export function is<T extends Case,K extends Key<T>>(key:K,value:T):value is Arm<T,K>;
export function is<T extends Witness,K extends Key<T>>(key:K,index:Index<Arm<T,K>>,value:T):value is Arm<T,K>;
export function is(key:string,index:Case|number,value?:object){
  if(typeof index!=="number")return has(key,index.tag);
  if(!value)throw new Error("missing value for "+key);
  return Object.hasOwn(value,"v"+index);
}
// A failed nested test leaves the outer variant possible.
export function at<T extends Case,K extends Key<T>>(key:K,inner:Key<Payload<Arm<T,K>>>,value:T):boolean;
export function at(key:string,inner:string,value:Case&{readonly _0?:unknown}){
  if(!has(key,value.tag))return false;
  const x=value._0;
  return typeof x==="object"&&x!==null&&"tag" in x&&typeof x.tag==="string"&&has(inner,x.tag);
}
export function matches<T extends Case>(value:T,...keys:Key<T>[]){
  for(const key of keys)if(has(key,value.tag))return true;
  return false;
}
type First<T>=T extends {readonly _0:infer A}?A:never;
type Second<T>=T extends {readonly _1:infer A}?A:never;
type Fn<T,R>=(a:First<T>,b:Second<T>)=>R;
type Value={readonly tag:string;readonly _0?:unknown;readonly _1?:unknown};
export function ifLet<T extends Case,K extends Key<T>,A,B>(key:K,value:T,yes:Fn<Arm<T,K>,A>,no:()=>B):A|B;
export function ifLet<A,B>(key:string,value:Value,yes:(a:unknown,b:unknown)=>A,no:()=>B){
  return has(key,value.tag)?yes(value._0,value._1):no();
}
export function ifAt<T extends Witness,K extends Key<T>,A extends object>(key:K,index:Index<Arm<T,K>>,value:T,
  yes:(x:Element<Arm<T,K>>)=>A):A|undefined;
export function ifAt<A>(key:string,index:number,input:Record<string,unknown>,result:(x:unknown)=>A){
  if(!Object.hasOwn(input,"v"+index))return;
  // Constructor tables emit a single own field. Preserve concrete types
  // in small sums, and keep the single-field rule for arbitrary arities.
  if(index===0)return result(input.v0);
  if(index===1)return result(input.v1);
  if(index===2)return result(input.v2);
  if(index===3)return result(input.v3);
  if(Object.keys(input).length!==1)throw new Error("ambiguous payload for "+key);
  return result(Object.values(input)[0]);
}

// Some pre-existing providers expose a single tuple payload as value.
type Named<T>=T extends {readonly value:infer A}?A:never;
export function ifValue<T extends Case,K extends Key<T>,A,B>(key:K,value:T,
  yes:(a:Named<Arm<T,K>>)=>A,no:()=>B):A|B;
export function ifValue<A,B>(key:string,value:Case&{readonly value?:unknown},yes:(a:unknown)=>A,no:()=>B){
  return has(key,value.tag)?yes(value.value):no();
}
