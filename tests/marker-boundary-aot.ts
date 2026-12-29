import {FatalError,FatalErrorMarker,Error as Trait,Display,catch_fatal_errors as attempt} from "../output/rustc_span/src/fatal_error";
import {unwind,Ok,type Send} from "../src/compat";

// Negative auto-trait bounds matter even for a unit result.
type IsSend<T>=T extends Send ? true : false;
const guard:IsSend<FatalError>=false;
const send:IsSend<typeof FatalErrorMarker>=true;

class Writer {
    value="";
    write_str(value:string){
        this.value+=value;
        return Ok(undefined);
    }
}

export function checks(){
    const e=attempt(()=>new FatalError().raise());
    if(e.ok||!(e.error instanceof FatalError)||guard||!send||Trait.source(e.error)!==null)throw Error("marker");
    let calls=0;
    const ok=attempt(()=>{calls++;return 42});
    if(!ok.ok||ok.value!==42||calls!==1)throw Error("arity");
    let nested:unknown;
    const outer=attempt(()=>{
        const inner=attempt(()=>unwind.resume_unwind(FatalErrorMarker));
        if(inner.ok||!(inner.error instanceof FatalError))throw Error("inner");
        nested=inner;
        return inner;
    });
    if(!outer.ok||outer.value!==nested)throw Error("nested");
    const obj={tag:"same"};
    const noop=attempt(()=>obj);
    if(!noop.ok||noop.value!==obj)throw Error("identity");
    for(const x of [null,undefined,"測試🦀",Error("failure")]){
        let escaped=false;
        try{attempt(()=>{throw x})}catch(actual){escaped=Object.is(actual,x)}
        if(!escaped)throw Error("swallowed");
    }
    const foreign=structuredClone(FatalErrorMarker);
    let foreignEscaped=false;
    try{attempt(()=>{throw foreign})}catch(error){foreignEscaped=Object.is(error,foreign)}
    if(!foreignEscaped)throw Error("foreign");
    const w=new Writer();
    if(!Display.fmt(e.error,w).ok)throw Error("display");
    return w.value;
}
if(import.meta.main)console.log(checks());
