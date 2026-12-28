import {RetainedDepGraph} from "../output/rustc_middle/src/dep_graph/retained";
import {TaskReads,ReadsRecorder,SMALL_READS_MAX} from "../output/rustc_middle/src/dep_graph/edges";
import {type Vec,type DepNodeIndex, type Lock} from "../output/rustc_middle/src/dep_graph/edges.imports";
import {PoolRows} from "../src/collection-bytes";
class Guard {
  constructor(private pool:Pool){}
  [Symbol.dispose](){this.pool.held=false;}
  push(value:ReadsRecorder){this.pool.records.push(value);}
  pop(){return this.pool.records.pop();}
  len(){return this.pool.records.len();}
}
class Pool implements Lock<Vec<ReadsRecorder>>{
  held=false;
  records=new PoolRows<ReadsRecorder>();
  lock(){
    if(this.held)throw Error("re-entry");
    this.held=true;
    return new Guard(this);
  }
}
function inline(store:TaskReads){return store.self.Small!==null;}
const index=(n:number)=>n as DepNodeIndex;
const pool=new Pool();
for(let n=0;n<259;n++){
  const reads=TaskReads.new();
  for(let i=0;i<SMALL_READS_MAX;i++){
    if(!reads.insert(index(i),pool)||reads.insert(index(i),pool))throw Error("dedup");
  }
  if(reads.edges().length!==16||!inline(reads))throw Error("inline");
  if(!reads.insert(index(64),pool)||pool.held)throw Error("spill");
  const list=reads.edges();
  if(list.length!==17||list[16]!==64||reads.insert(index(0),pool)||reads.insert(index(64),pool))throw Error("seed");
  for(let i=0;i<16;i++)if(list[i]!==i)throw Error("order");
  if((n===0||n===255)&&!reads.insert(index(86),pool))throw Error("stale epoch");
  const state=reads.self;
  if(!state.Recorded)throw Error("expected recorder");
  const recorder=state.Recorded;
  if(recorder.epochs.raw.len()!==128||recorder.epoch!==n%255+1)throw Error("epoch");
  recorder.release(pool);
  if(pool.held)throw Error("release");
}
class Example{
  constructor(readonly kind:number){}
  key_fingerprint=[1n,2n] as const;
  debug(){return String(this.kind);}
}
const input=TaskReads.new(),retained=RetainedDepGraph.new(2),first=new Example(1),second=new Example(2);
retained.push(index(0),first,input.edges());
input.insert(index(0),pool);
input.insert(index(0),pool);
retained.push(index(1),second,input.edges());
const order=retained.transitive_predecessors(new Example(1));
if(order.length!==2||order[0]!==first||order[1]!==second||retained.edges().length!==1)throw Error("retained graph");
console.log(pool.records.len());
