import {QueryJob,QueryLatch,QueryState,type QueryJobId,type ActiveKeyStatus} from "../output/rustc_middle/src/query/job";
import {QueryVTable} from "../output/rustc_middle/src/query/system";
import type {QueryCache,QueryKey} from "../output/rustc_middle/src/query/system.imports";
import {is_dyn_thread_safe,set_dyn_thread_safe_mode} from "../output/rustc_data_structures/src/sync.api";
import {shards} from "../output/rustc_data_structures/src/sharded.api";
import {NonZero,Option,Mutex} from "../src/host-sync";

class Key implements QueryKey {
  constructor(readonly local:number|null){}
  as_local_key(){return Option(this.local);}
}
interface Cache extends QueryCache {Key:Key;Value:number}
function count(a:readonly object[]){return a.length;}
export function run(parallel:boolean){
  let uninitialized=false;
  try{QueryState.default<void,Key>();}catch{
    uninitialized=true;
  }
  if(!uninitialized)throw Error("missing initialize check");

  set_dyn_thread_safe_mode(parallel);
  set_dyn_thread_safe_mode(parallel);
  let changed=false;
  try{set_dyn_thread_safe_mode(!parallel);}catch{changed=true;}
  if(!changed||is_dyn_thread_safe()!==parallel)throw Error("mode");
  const raw=NonZero.new(0xffff_ffff_ffff_ffffn);
  if(raw===null||NonZero.new(0n)!==null)throw Error("nonzero");
  const id:QueryJobId=[raw];
  const parent=QueryJob.new<void>(id,0n,null),job=QueryJob.new<void>(id,1234n,parent.id);
  if(job.parent?.[0].get()!==raw.get()||job.span!==1234n||job.latch!==null||parent.parent!==null)throw Error("job");
  const latch=QueryLatch.new<void>(),next=QueryLatch.new<void>();
  job.latch=latch;
  if(latch.waiters===next.waiters)throw Error("shared queue");
  {
    const queue=job.latch.waiters.try_lock();
    if(!queue||!queue.value||queue.value.length||latch.waiters.try_lock())throw Error("queue");
    queue[Symbol.dispose]();
  }
  {
    const queue=latch.waiters.try_lock();
    if(!queue)throw Error("release");
    queue[Symbol.dispose]();
  }
  const v=new QueryVTable<void,Cache>();
  v.state=QueryState.default<void,Key>();
  v.cache_on_disk_local=true;
  v.separate_provide_extern=true;
  if(!v.will_cache_on_disk_for_key(new Key(0))||v.will_cache_on_disk_for_key(new Key(null)))throw Error("cache");
  const active=v.state.active;
  const seen=new Set<object>();
  function inspect(m:Mutex<[Key,ActiveKeyStatus<void>][]>){
    if(!(m instanceof Mutex))throw Error("mutex");
    const guard=m.try_lock();
    if(!guard||guard.value.length)throw Error("storage");
    if(seen.has(guard.value))throw Error("duplicate shard");
    seen.add(guard.value);
    guard[Symbol.dispose]();
  }
  if(active.kind==="Single"){
    if(parallel||shards()!==1)throw Error("single");
    if(!(active.one instanceof Mutex))throw Error("lock");
    const first=active.one.try_lock();
    if(!first||first.value.length)throw Error("single table");
    first[Symbol.dispose]();
  }else{
    if(!parallel||shards()!==32||count(active.many)!==shards())throw Error("count");
    const list=active.many;
    if(!Array.isArray(list))throw Error("shards");
    const pending=list.slice();
    while(pending.length){
      const slot=pending.pop();
      if(!Array.isArray(slot))throw Error("slot");
      inspect(slot[0]);
    }
  }
  console.log(shards());
}
