// The compiler checks the format string and supplies the arguments in
// occurrence order. Width counts Unicode scalar values, not UTF-16 units.
export function formatWidth(pattern:string,...args:(string|number|bigint)[]){
  let pos=0,out="";
  for(const arg of args){
    const begin=pattern.indexOf("{",pos),end=pattern.indexOf("}",begin+1);
    out+=pattern.slice(pos,begin);pos=end+1;
    const slot=pattern.slice(begin+1,end),colon=slot.indexOf(":");
    let spec=colon<0?"":slot.slice(colon+1);
    const text=String(arg);
    if(!spec||spec==="?"){out+=text;continue;}
    const right=spec[0]===">"||spec[0]!=="<"&&typeof arg!=="string";
    if(spec[0]===">"||spec[0]==="<")spec=spec.slice(1);
    const width=Number(spec),pad=" ".repeat(Math.max(0,width-Array.from(text).length));
    out+=right?pad+text:text+pad;
  }
  return out+pattern.slice(pos);
}
export function joinDisplay(values:readonly number[],prefix:string,separator:string){
  let out="";
  for(let i=0;i<values.length;i++)out+=(i?separator:"")+prefix+values[i];
  return out;
}
