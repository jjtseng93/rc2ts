import type {Write} from "./collection-dot";

// Use the upstream Debug implementations for every field. For these
// types write!/write_str emit an unpadded representation even when the
// parent formatter received a width. Arguments are in evaluation order.
export function formatDebug(pattern:string,...args:(number|string)[]){
  let pos=0,out="",i=0;
  while(pos<pattern.length){
    const start=pattern.indexOf("{",pos);
    if(start<0)break;
    const end=pattern.indexOf("}",start+1);
    if(end<0)throw Error("invalid field");
    const text=args[i++];
    if(typeof text!=="string")throw Error("missing display text");
    if(pattern.slice(start,end).endsWith("$?")&&typeof args[i++]!=="number")throw Error("missing width");
    out+=pattern.slice(pos,start)+text;
    pos=end+1;
  }
  if(i!==args.length)throw Error("unused format argument");
  return out+pattern.slice(pos);
}

export function writeDebug(out:Write,pattern:string,...args:(number|string)[]){
  return out.write_str(formatDebug(pattern,...args)+"\n");
}
export function debugList(values:readonly number[],prefix:string){
  let text="[";
  for(let i=0;i<values.length;i++)text+=(i?", ":"")+prefix+values[i];
  return text+"]";
}

// A collection of borrowed records owns the order, never the records.
// JS sorting is stable and both keys are exact unsigned indices.
class ReportRows<T>{
  constructor(private rows:T[]){}
  sort_by_key(read:(row:T)=>readonly [number,number]){
    this.rows.sort((a,b)=>{
      const x=read(a),y=read(b);
      return x[0]-y[0]||x[1]-y[1];
    });
  }
  *[Symbol.iterator](){for(const row of this.rows)yield row;}
}
export class ReportSlice<T>{
  constructor(private rows:readonly T[]){}
  iter(){
    const {rows}=this;
    return {collect(){return new ReportRows(rows.slice());}};
  }
}
