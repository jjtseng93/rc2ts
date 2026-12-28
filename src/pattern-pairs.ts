// Mixed unit and tuple enums use a number or a tagged object. A selected
// inner tag is examined only after the outer discriminant matches.
import type {Some} from "./std-checked";
type Tagged={tag:number};
type Value=number|Tagged;
const tag=(v:Value)=>typeof v==="number"?v:v.tag;
export function select(value:Value,yes:number[],a:boolean,no:number[],b:boolean){
  for(const label of yes)if(tag(value)===label)return a;
  for(const label of no)if(tag(value)===label)return b;
  throw TypeError("unknown enum value");
}
export function nestedTag(value:Tagged&{data:unknown},...patterns:(number|[number,number])[]){
  for(const p of patterns){
    if(typeof p==="number"?p===value.tag:value.tag===p[0]&&(value.data as Tagged).tag===p[1])return true;
  }
  return false;
}
type Pattern=number|number[]|null;
function accepts(v:Value,label:Pattern){
  if(Array.isArray(label)){
    for(let i=0;i<label.length;i++)if(tag(v)===label[i])return true;
    return false;
  }
  return tag(v)===label;
}

// The first guarded arm binds both optional values. No user callbacks
// execute before the option discriminants have been checked.
export function pairs<A extends Value,B extends Value,const R,const T extends [Pattern,Pattern,unknown][]>(
  a:A|null,b:B|null,both:[typeof Some,typeof Some,(a:A,b:B)=>boolean,R],...rows:T
):R|T[number][2]|null{
  if(a===null||b===null)return null;
  if(both[2](a,b))return both[3];
  for(const [x,y,r] of rows)if(accepts(a,x)&&accepts(b,y))return r;
  return null;
}

// Convert a numeric discriminant into the named unit value expected by
// readers of data enums. A non-unit variant always requires its payload.
export function units<E extends object,const T extends number[]>(e:E,...payloads:T){
  const names=new Map<number,string>();
  for(const [key,value] of Object.entries(e))
    if(typeof value==="number"&&!payloads.includes(value))names.set(value,key);
  return (n:Exclude<E[keyof E]&number,T[number]>)=>{
    const tag=names.get(n);
    if(tag===undefined)throw TypeError("expected a unit variant");
    return {tag:tag as {[K in keyof E]:E[K] extends T[number]?never:K}[keyof E]};
  };
}
