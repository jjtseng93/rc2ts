import {onSpan,onSpanTransition} from "../src/flow";
import {verify} from "./query-visitor-aot";
const events:string[]=[],fields:string[]=[];
const off=onSpanTransition((name,phase)=>events.push(name+"."+phase));
const stop=onSpan(e=>fields.push(e.field));
try{verify();}finally{off();stop();}
if(fields.join()!=="ty,variance,ty,variance,ty,variance")throw Error("instrument fields");
const enter="add_constraints_from_ty.enter",exit="add_constraints_from_ty.exit";
if(!Bun.deepEquals(events,[enter,exit,enter,enter,exit,exit]))throw Error("span order");
