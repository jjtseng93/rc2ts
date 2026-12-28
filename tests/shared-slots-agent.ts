import {Registry, WorkerLocal} from "../output/rustc_data_structures/src/sync/worker_local";
import {openSlots,type SharedSlots} from "../src/shared-slots";

declare const self:Worker;
self.onmessage=({data}:{data:SharedSlots})=>{
  const {locals,limit,counter}=openSlots(data);
  const registry=new Registry({thread_limit:limit,threads:counter});
  try{registry.register();}catch(e){self.postMessage(String(e));return;}
  const values=new WorkerLocal<SharedArrayBuffer>(locals,registry);
  const field=new Int32Array(values.deref());
  const old=Atomics.add(field,0,10);
  self.postMessage(old);
};
