// A synchronous trace-level span for one recorded argument. The caller
// supplies the name from the declaration, which also survives AOT builds.
export type SpanEvent={name:string;field:string;value:unknown};
let spans:Set<(event:SpanEvent)=>void>|undefined;
export function onSpan(visit:(event:SpanEvent)=>void){
  const set=spans??=new Set();
  set.add(visit);
  return ()=>set.delete(visit);
}
// The skip-all form still enters and exits a span. Neither arguments
// nor the result become fields, including when the visitor throws.
type SpanPhase="enter"|"exit";
let transitions:Set<(name:string,phase:SpanPhase)=>void>|undefined;
export function onSpanTransition(listener:(name:string,phase:SpanPhase)=>void){
  const set=transitions??=new Set();
  set.add(listener);
  return ()=>set.delete(listener);
}
export function instrument(name:string,body:()=>void):void;
export function instrument<T,R>(name:string,field:string,fn:(arg:T)=>R):(arg:T)=>R;
export function instrument<T,R>(name:string,field:string|(()=>void),fn?:(arg:T)=>R){
  if(typeof field!=="string"){
    if(!transitions?.size)return field();
    for(const sink of transitions)sink(name,"enter");
    try{return field();}
    finally{for(const sink of transitions)sink(name,"exit");}
  }
  if(!fn)throw TypeError("missing instrumented function");
  return (arg:T)=>{
    if(!spans?.size)return fn(arg);
    for(const sink of spans)sink({name,field,value:arg});
    const value=fn(arg);
    for(const sink of spans)sink({name,field:"return",value});
    return value;
  };
}

// Observe borrowed arguments before mutation and always close the span,
// including a guard returning early or a failing assertion.
export function span(name:string,fields:Record<string,unknown>){
  if(spans?.size)for(const field of Object.keys(fields))for(const sink of spans)sink({name,field,value:fields[field]});
  if(transitions)for(const sink of transitions)sink(name,"enter");
  return ()=>{if(transitions)for(const sink of transitions)sink(name,"exit");};
}

// The return field is recorded before exit, including for early returns.
export function instrument_ret<T>(name:string,fields:Record<string,unknown>,run:()=>T):T{
  if(!spans?.size&&!transitions?.size)return run();
  const exit=span(name,fields);
  try{
    const value=run();
    if(spans)for(const sink of spans)sink({name,field:"return",value});
    return value;
  }finally{exit();}
}

export function trace2(name:string,a:string,first:unknown,b?:string,second?:unknown){
  if(spans?.size)for(const sink of spans){
    sink({name,field:a,value:first});
    if(b!==undefined)sink({name,field:b,value:second});
  }
  if(transitions?.size)for(const sink of transitions)sink(name,"enter");
  return ()=>{if(transitions)for(const sink of transitions)sink(name,"exit")};
}
