import {SparseIntervalMatrix} from "../output/rustc_index/src/interval";
import {DeferredRegionLiveness,RegionLiveness} from "../output/rustc_borrowck/src/polonius/liveness";
import {ConstraintDirection as D,IndexVec,type RegionVid,type Local,type PointIndex,type GenericArg,type Ty,type Region,type LivenessValues,type UniversalRegions,type LiveRegionVariances} from "../output/rustc_borrowck/src/polonius/liveness.imports";
const id=(i:number)=>i as RegionVid;
const point=(i:number)=>i as PointIndex;
class R {
  constructor(readonly vid:RegionVid,private mode:number){}
  is_bound(){return this.mode===1;}
  is_erased(){return this.mode===2;}
}
const all={
  is_universal_region(r:RegionVid){return r===0;},
  to_region_vid(r:Region<"ctx">){return (r as R).vid;}
};
const tcx={
  for_each_free_region(t:Ty<"ctx">,callback:(r:Region<"ctx">)=>void){
    for(const r of t as unknown as R[])callback(r);
  }
};
const ty=[new R(id(1),0),new R(id(2),0),new R(id(3),1),new R(id(4),2)] as unknown as Ty<"ctx">;
const matrix=SparseIntervalMatrix.new<RegionVid,PointIndex>(20);
matrix.insert(id(1),point(7));
const variances:LiveRegionVariances=IndexVec.default();
variances.insert(id(1),D.Backward);
const first=RegionLiveness.new(id(1),variances,all,matrix);
if(!first.is_live_at(point(7))||first.is_live_at(point(6))||first.direction!==D.Backward)throw Error("row");
const root=RegionLiveness.new(id(0),variances,all,matrix);
if(root.is_live_at(point(7))||root.direction!==D.Forward)throw Error("universal");
if(RegionLiveness.new(id(3),variances,all,matrix).direction!==D.Bidirectional)throw Error("default");
const local=0 as Local,live={} as LivenessValues;
const input=[{} as GenericArg<"ctx">],saved=input[0];
let calls=0;
const comp={
  compute(l:Local,u:UniversalRegions<"ctx">,v:LiveRegionVariances|null,store:LivenessValues,read:()=>readonly GenericArg<"ctx">[]){
    calls++;
    if(l!==local||u!==all||v!==variances||store!==live||read().at(0)!==saved)throw Error("lost argument");
  }
};
const d=DeferredRegionLiveness.default<"ctx">();
d.defer_local(tcx,all,local,ty,input);
input.pop();
for(const n of [3,4,0,1,1,2])d.ensure_deferred_liveness(id(n),all,live,variances,comp);
console.log(calls);
const duplicate=DeferredRegionLiveness.default<"ctx">();
duplicate.defer_local(tcx,all,local,ty,input);
export function conflict(){duplicate.defer_local(tcx,all,5 as Local,ty,input);}
