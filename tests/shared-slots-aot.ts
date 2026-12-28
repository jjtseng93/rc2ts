import {Registry,WorkerLocal} from "../output/rustc_data_structures/src/sync/worker_local";
import {NonZero} from "../src/std-checked";
let missing=0;
try{Registry.current();}catch{missing++;}
const limit=NonZero.new(3);
if(!limit)throw Error("limit");
const registry=Registry.new(limit);
registry.register();
try{registry.register();}catch{missing++;}
if(missing!==2)throw Error("registration");
const items=WorkerLocal.new(i=>i+10);
const initial=items.deref();
const values=items.into_inner();
console.log(initial,values.next().value,values.next().value,values.next().value,values.next().done);
const words=WorkerLocal.default({default(){return "🌳";}});
console.log(words.deref());
