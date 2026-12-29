import {RegionKind,RegionVid,fmtRegionKind,stable_hash} from "../output/rustc_type_ir/src/region_kind";
import type {StableHasher,StableHashCtxt,fmt} from "../output/rustc_type_ir/src/region_kind.api";
import {DebruijnIndex} from "../output/rustc_type_ir/src/lib.binder";
class Input<K extends string> {
  constructor(readonly rust_type:K,public id:number){}
  stable_hash(_c:StableHashCtxt,h:StableHasher){h.write_u32(this.id)}
  debug(f:fmt.Formatter){return f.write_str("🦀"+this.id)}
}
type Ty={EarlyParamRegion:Input<"Early">;ErrorGuaranteed:object;DefId:Input<"Def">;Symbol:Input<"Symbol">};
class Sink {
  log="";
  fail=false;
  write_u8(n:number){this.log+="."+n}
  write_u32(n:number){this.log+="/"+n}
  stable_hash_controls(){return 0}
  write_str(s:string):fmt.Result{
    if(this.fail)return {ok:false,error:Error("full")};
    this.log+=s;
    return {ok:true,value:undefined};
  }
}
class Index<T extends 0|1> {
  constructor(readonly tag:T,readonly debruijn:T extends 0?DebruijnIndex:null){}
  stable_hash(_c:StableHashCtxt,h:StableHasher){
    h.write_u8(this.tag);
    if(this.debruijn)h.write_u32(this.debruijn.index());
  }
}
const t=new RegionKind<Ty>(),h=new Sink(),r=new Input("BoundRegion",3);
const first=t.ReBound(new Index(0,DebruijnIndex.from_u32(0)),r);
for(const v of [first,t.ReBound(new Index(0,DebruijnIndex.from_u32(4)),r),t.ReBound(new Index(1,null),r),
  t.ReEarlyParam(new Input("Early",5)),t.ReLateParam(new Input("LateParamRegion",6)),t.ReErased(),
  t.ReStatic(),t.ReError({}),t.RePlaceholder(new Input("PlaceholderRegion",7))]){
  if(!fmtRegionKind(v,h).ok)throw Error("format failure");
  stable_hash(v,h,h);
}
const last=t.ReVar(RegionVid.from_u32(9));
fmtRegionKind(last,h);
h.fail=true;
console.log(h.log,fmtRegionKind(first,h).ok);
try{stable_hash(last,h,h)}catch(e){console.log(String(e))}
