// A synchronous trace-level span for one recorded argument. The caller
// supplies the name from the declaration, which also survives AOT builds.
export type SpanMetadata={level:string;target:string};
export type SpanEvent={name:string;field:string;value:unknown;meta?:SpanMetadata};
let spans:Set<(event:SpanEvent)=>void>|undefined;
export function onSpan(visit:(event:SpanEvent)=>void){
  const set=spans??=new Set();
  set.add(visit);
  return ()=>set.delete(visit);
}
// The skip-all form still enters and exits a span. Neither arguments
// nor the result become fields, including when the visitor throws.
type SpanPhase="enter"|"exit";
type Transition=(name:string,phase:SpanPhase,meta?:SpanMetadata)=>void;
let transitions:Set<Transition>|undefined;
export function onSpanTransition(listener:Transition){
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
export function span(name:string,fields:Record<string,unknown>,meta?:SpanMetadata){
  if(spans?.size)for(const field of Object.keys(fields))for(const sink of spans){
    const value=fields[field];
    sink(meta?{name,field,value,meta}:{name,field,value});
  }
  if(transitions)for(const sink of transitions)sink(name,"enter",meta);
  // An explicit record distinguishes a successful unit return from unwind.
  return (ret?:{value:unknown})=>{
    try{
      if(ret&&spans)for(const sink of spans){
        const value=ret.value;
        sink(meta?{name,field:"return",value,meta}:{name,field:"return",value});
      }
    }finally{if(transitions)for(const sink of transitions)sink(name,"exit",meta);}
  };
}

// The return field is recorded before exit, including for early returns.
export function instrument_ret<T>(name:string,fields:Record<string,unknown>,run:()=>T):T{
  if(!spans?.size&&!transitions?.size)return run();
  const exit=span(name,fields);
  // Keep the generic result out of the span closure. Its return record is
  // needed by instrumented blocks with early returns, but here the result
  // has a single observation point before the finally clause.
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
