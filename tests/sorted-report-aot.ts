import {RegionInferenceContext} from "../output/rustc_borrowck/src/region_infer/dump_mir";
import {NllRegionVariableOrigin as Origin,Locations,ReportSlice,Ok,io,type Input,type OutlivesConstraint,type TyCtxt,type Span,type Write} from "../output/rustc_borrowck/src/region_infer/dump_mir.imports";
class Text {
  constructor(readonly value:string){}
  debug(){return this.value;}
}
let calls=0,lookups=0;
const tcx:TyCtxt<unknown>={sess:{source_map(){return {span_to_diagnostic_string(span:Span){lookups++;return span.debug();}};}}};
function row(sup:number,sub:number,reason:string,all:boolean):OutlivesConstraint<unknown>{
  const data=new Text(all?"來源🦀.rs":"bb0[10]");
  return {sup,sub,category:new Text(reason),span:new Text("$DIR/storage_ranges.rs:7:17: 7:25 (#0)"),
    locations:all?{tag:Locations.All,data}:{tag:Locations.Single,data}};
}
const rows=[row(2,3,"Assignment",false),row(1,3,"Earlier",true),row(1,1,"First",false),row(1,3,"Later",false)];
const constraints=new ReportSlice(rows);
const definitions=[Origin.FreeRegion,Origin.FreeRegion,Origin.Placeholder,Origin.Existential];
const inputs:Input<unknown>={
  definitions:Array.from({length:4},(_,i)=>({origin:{tag:definitions[i]}})),
  regions(){calls++;return [0,1,2,3];},
  universal_regions(){return {region_classification(r){return r===0?"Global":"Local";}};},
  universal_region_relations:{regions_outlived_by(r){return r===0?[0,1]:[1];}},
  constraint_sccs:{scc(r){return r;}},
  max_nameable_universe(){return 0;},
  region_value_str(r){return ["{bb0[0..=22], '?0, '?1}","{bb0[0..=22], '?1}","{bb0[10..=11]}","{bb0[11]}"][r >>> 0];},
  liveness_constraints(){return {pretty_print_live_points(r){return ["{bb0[0..=22]}","{}","{bb0[10]}","{bb0[11]}"][r >>> 0];}};},
  constraints:{outlives(){return constraints;}},
};
class Sink implements Write{
  log="";
  count=0;
  readonly error=io.other("write failed");
  constructor(readonly stop:number){}
  write_str(text:string){
    if(++this.count===this.stop)return this.error;
    this.log+=text;
    return Ok();
  }
}
const context=new RegionInferenceContext(inputs);
for(const stop of [1,3,7,13,16,99]){
  calls=0;lookups=0;
  const sink=new Sink(stop);
  const result=context.dump_mir(tcx,sink);
  if(stop===99){
    if(!result.ok)throw result.error;
    console.log(sink.log.trimEnd());
  }else{
    if(result!==sink.error||sink.count!==stop)throw Error("I/O failure propagation");
    console.log(stop,calls,lookups);
  }
}
if(rows[0].sup!==2)throw Error("mutated source order");
