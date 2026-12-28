import {OutlivesConstraint,OutlivesConstraintSet,OutlivesConstraintIndex as Edge,ConstraintSccIndex as Scc} from "../output/rustc_borrowck/src/constraints/mod";
import {Locations} from "../output/rustc_borrowck/src/constraints/mod.imports";
import {RegionVid} from "../output/rustc_borrowck/src/constraints/graph.imports";
import type {Input} from "../output/rustc_borrowck/src/region_infer/dump_mir.imports";
import {captureDebug} from "../src/linked";
class Text{
  constructor(readonly label:string){}
  debug(){return this.label;}
}
class Sink{
  calls=0;
  text="";
  readonly err={ok:false,error:Error("failed write")} as const;
  constructor(readonly fail:number){}
  write_str(text:string){
    if(++this.calls===this.fail)return this.err;
    this.text+=text;
    return {ok:true,value:undefined} as const;
  }
}
function r(n:number){return RegionVid.from_usize(n);}
function edge(a:number,b:number,all:boolean){
  const span=new Text("來源🦀");
  const sup=r(a),sub=r(b),category=new Text("Return"),variance=new Text("Invariant");
  const loc:Locations=all?{tag:Locations.All,data:span}:{tag:Locations.Single,data:new Text("bb1[2]")};
  const constraint = new OutlivesConstraint<"arena">();
  constraint.sup=sup;constraint.sub=sub;constraint.locations=loc;constraint.span=span;
  constraint.category=category;constraint.variance_info=variance;constraint.from_closure=false;
  return constraint;
}
const store=new OutlivesConstraintSet<"arena">();
const input:Input<"arena">["constraints"]=store;
const events:{pattern:string;args:unknown[]}[]=[];
captureDebug(events);
const a=edge(1,2,true),b=edge(1,0,false);
store.push(edge(1,1,true));
store.push(a);
store.push(b);
captureDebug();
if(events.length!==3||events[1].args[0]!==a||events[0].pattern!=="OutlivesConstraintSet::push({:?})")throw Error("trace");
if(store.outlives().len()!==2||store.index(Edge.ZERO)!==a||store.index(Edge.from_u32(1))!==b)throw Error("index");
const forward=store.graph(3),back=store.reverse_graph(3);
store.push(edge(1,2,false));
const cursor=forward.outgoing_edges_from_graph(r(1),store.self);
if(cursor.next()!==a||cursor.next()!==b||cursor.next()!==null)throw Error("frozen edges");
const rows=back.region_graph(store.self,r(0)).successors(r(2));
if(rows.next()!==1||rows.next()!==null)throw Error("reverse iterator");
let count=0;for(const row of input.outlives().iter().collect())count++;
if(count!==3)throw Error("report");
if(Scc.ZERO!==0||Scc.index(Scc.from_u16(25))!==25||Scc.as_u32(Scc.MAX)!==Scc.MAX_AS_U32||Edge.as_usize(Edge.from_usize(2))!==2)throw Error("numeric conversions");
for(const item of [a,b]){
  const sink=new Sink(0);
  if(!item.fmt(sink).ok)throw Error("format");
  console.log(sink.text);
  const fail=new Sink(3);
  if(item.fmt(fail)!==fail.err||fail.calls!==3)throw Error("write error");
}
