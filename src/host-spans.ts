// A synchronous trace-level span for one recorded argument. The caller
// supplies the name from the declaration, which also survives AOT builds.
export type SpanEvent={name:string;field:string;value:unknown};
const spans=new Set<(event:SpanEvent)=>void>();
export function onSpan(visit:(event:SpanEvent)=>void){
  spans.add(visit);
  return ()=>spans.delete(visit);
}
// The skip-all form still enters and exits a span. Neither arguments
// nor the result become fields, including when the visitor throws.
type SpanPhase="enter"|"exit";
const transitions=new Set<(name:string,phase:SpanPhase)=>void>();
export function onSpanTransition(listener:(name:string,phase:SpanPhase)=>void){
  transitions.add(listener);
  return ()=>transitions.delete(listener);
}
export function instrument(name:string,body:()=>void):void;
export function instrument<T,R>(name:string,field:string,fn:(arg:T)=>R):(arg:T)=>R;
export function instrument<T,R>(name:string,field:string|(()=>void),fn?:(arg:T)=>R){
  if(typeof field!=="string"){
    if(!transitions.size)return field();
    for(const sink of transitions)sink(name,"enter");
    try{return field();}
    finally{for(const sink of transitions)sink(name,"exit");}
  }
  if(!fn)throw TypeError("missing instrumented function");
  return (arg:T)=>{
    if(!spans.size)return fn(arg);
    for(const sink of spans)sink({name,field,value:arg});
    const value=fn(arg);
    for(const sink of spans)sink({name,field:"return",value});
    return value;
  };
}

// Observe borrowed arguments before mutation and always close the span,
// including a guard returning early or a failing assertion.
export function span(name:string,fields:Record<string,unknown>){
  if(spans.size)for(const field of Object.keys(fields))for(const sink of spans)sink({name,field,value:fields[field]});
  for(const sink of transitions)sink(name,"enter");
  return ()=>{for(const sink of transitions)sink(name,"exit");};
}
