import {onTrace,type TraceEvent} from "../src/flow";

export function traceEvents(){
    const events:TraceEvent[]=[];
    const off=onTrace(e=>{events.push(e)});
    return {events,off};
}
