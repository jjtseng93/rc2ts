import type {fmt} from "./compat";

// Propagate the first writer error, including an error inside either
// recursive argument. The input format has two checked debug captures.
export function write2<T>(f:fmt.Formatter,pattern:string,debug:(value:T,f:fmt.Formatter)=>fmt.Result,a:T,b:T):fmt.Result{
  const parts=pattern.split("{:?}");
  if(parts.length!==3)throw Error("expected two Debug arguments");
  let r:fmt.Result;
  if(parts[0]&&!(r=f.write_str(parts[0])).ok)return r;
  r=debug(a,f);
  if(!r.ok)return r;
  if(parts[1]&&!(r=f.write_str(parts[1])).ok)return r;
  r=debug(b,f);
  if(!r.ok)return r;
  return parts[2]?f.write_str(parts[2]):r;
}

class Values<T>{
  constructor(private next:number,private end:number,private f:(i:number)=>T){}
  append(out:T[]){
    while(this.next<this.end)out.push(this.f(this.next++));
  }
}
class Interval{
  constructor(private start:number,private end:number){
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<0)
      throw RangeError("usize interval");
  }
  map<T>(f:(i:number)=>T){return new Values(this.start,this.end,f);}
}
export function interval(start:number,end:number){return new Interval(start,end);}
