// serde_json::Value. Keep integral Number payloads as bigint; serializing
// an integer never passes through an IEEE-754 value.
export type Integer="isize"|"i8"|"i16"|"i32"|"i64"|"usize"|"u8"|"u16"|"u32"|"u64";
export function fromInteger(n:bigint|number,t:Integer){
  if(typeof n==="number"&&!Number.isSafeInteger(n))throw RangeError("imprecise integer");
  const bits=t.endsWith("size")?64:Number(t.slice(1)),v=BigInt(n);
  if((t.startsWith("i")?BigInt.asIntN(bits,v):BigInt.asUintN(bits,v))!==v)throw RangeError(t);
  return v;
}
export class Text {
  constructor(readonly data:string){
    if(!data.isWellFormed())throw TypeError("not a scalar string");
  }
  to_owned(){return this.data}
  to_string(){return this.data}
}
export class Values<T> {
  constructor(readonly data:readonly T[]){}
  iter(){return this}
  map<U>(fn:(v:T)=>U){return new Values(this.data.map(fn))}
  collect(){return this.data.slice()}
}
function compare(a:string,b:string){
  let i=0;
  while(i<a.length&&i<b.length){
    const x=a.codePointAt(i)!,y=b.codePointAt(i)!;
    if(x!==y)return x-y;
    i+=x>0xffff?2:1;
  }
  return a.length-b.length;
}
export class JsonMap {
  readonly data=new Map<string,Json>();
  static new(){return new JsonMap()}
  insert(key:string,value:Json){
    if(!key.isWellFormed())throw TypeError("invalid JSON key");
    this.data.set(key,value);
  }
}
export class Json {
  private constructor(readonly tag:string,private readonly value:string,private readonly children:readonly Json[]=[],private readonly keys:readonly string[]=[]){}
  static get Null(){return new Json("Null","null")}
  static Bool(x:boolean){return new Json("Bool",x?"true":"false")}
  static Number(x:bigint){
    if(typeof x!=="bigint"||x<-(1n<<63n)||x>0xffff_ffff_ffff_ffffn)throw RangeError("JSON integer");
    return new Json("Number",String(x));
  }
  static String(x:string){return new Json("String",JSON.stringify(new Text(x).data))}
  static Array(entries:readonly Json[]){return new Json("Array","",entries.slice())}
  static Object(d:JsonMap){
    const keys=Array.from(d.data.keys()).sort(compare);
    const values:Json[]=[];
    for(const k of keys)values.push(d.data.get(k)!);
    return new Json("Object","",values,keys);
  }
  clone():Json{return new Json(this.tag,this.value,this.children.map(v=>v.clone()),this.keys.slice())}
  get(key:string|number){
    const i=typeof key==="number"?(this.tag==="Array"&&Number.isSafeInteger(key)?key:-1):this.keys.indexOf(key);
    return i>=0?this.children.at(i)??null:null;
  }
  toString():string{
    if(this.tag==="Object")return "{"+this.keys.map((k,i)=>JSON.stringify(k)+":"+this.children.at(i)!.toString()).join(",")+"}";
    if(this.tag==="Array")return "["+this.children.map(v=>v.toString()).join(",")+"]";
    return this.value;
  }
}
type Atom=Json|boolean|string|bigint|null;
function atom(v:Atom){
  return v===null?Json.Null:typeof v==="bigint"?Json.Number(fromInteger(v,"u64")):
    typeof v==="boolean"?Json.Bool(v):typeof v==="string"?Json.String(v):v;
}
export function json(...fields:Atom[]){
  const d=JsonMap.new();
  if(fields.length%2)throw RangeError("missing JSON value");
  for(let i=0;i<fields.length;i+=2){
    const k=fields.at(i);
    if(typeof k!=="string")throw TypeError("expected JSON key");
    d.insert(k,atom(fields[i+1]));
  }
  return Json.Object(d);
}
export class ParseResult<T,E>{
  constructor(private result:Result<T,E>){}
  map_err<F>(f:(e:E)=>F):Result<T,F>{
    const r=this.result;
    return r.ok?r:{ok:false,error:f(r.error)};
  }
}
export type Result<T,E>={ok:true;value:T}|{ok:false;error:E};
export interface FromStr<T,E>{from_str(s:string):ParseResult<T,E>}
export namespace serde{
  export interface Deserializer{
    Error:unknown;
    deserialize_string():Result<string,this["Error"]>;
    custom(message:string):this["Error"];
  }
  export const String={deserialize<D extends Deserializer>(d:D):Result<string,D["Error"]>{return d.deserialize_string()}};
  export namespace de{
    export const Error={custom<D extends Deserializer>(d:D,e:string):D["Error"]{return d.custom(e)}};
  }
}
