import {AtomicU64,Ordering} from "../src/compat";
const max=0xffff_ffff_ffff_ffffn;
const counter=AtomicU64.new(1);
if(counter.fetch_add(1,Ordering.Relaxed)!==1n)throw Error("incorrect fetch_add");
if(counter.fetch_max(max,Ordering.SeqCst)!==2n)throw Error("incorrect fetch_max");
if(counter.fetch_min(3,Ordering.SeqCst)!==max)throw Error("incorrect fetch_min");
if(counter.load(Ordering.Acquire)!==3n)throw Error("incorrect load");
counter.store(7,Ordering.Release);
if(counter.load(Ordering.SeqCst)!==7n)throw Error("incorrect store");
