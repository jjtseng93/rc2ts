import {FreeRegionMap,RegionRelations} from "../output/rustc_infer/src/infer/free_regions";
import {captureDebug} from "../src/linked";

class Region{
  constructor(readonly name:string,readonly param=true,readonly free=true){}
  is_param(){return this.param;}
  is_free(){return this.free;}
}
const a=new Region("甲"),b=new Region("乙"),other=new Region("甲"),bad=new Region("var",false,false);
const re_static=new Region("'static",false),alias=new Region("🐙");
const tcx={lifetimes:{re_static}};
class Relation{
  lookups=0;
  bounds=0;
  elements(){return [a,b,re_static,alias].values();}
  is_empty(){return false;}
  contains(x:Region,y:Region){
    this.lookups++;
    return x===a&&y===b||x===re_static&&y===alias;
  }
  postdom_upper_bound(x:Region,y:Region){
    this.bounds++;
    return x===a&&y===b?b:null;
  }
}
const relation=new Relation(),map=new FreeRegionMap(relation),view=RegionRelations.new(tcx,map);
console.log(map.is_empty(),[...map.elements()].length,map.sub_free_regions(tcx,b,re_static),relation.lookups);
console.log(map.sub_free_regions(tcx,b,alias),map.sub_free_regions(tcx,a,b),map.sub_free_regions(tcx,b,a),relation.lookups);
const events:{pattern:string;args:unknown[]}[]=[];
captureDebug(events);
console.log(view.lub_param_regions(a,a)===a,view.lub_param_regions(a,b)===b,view.lub_param_regions(a,other)===re_static);
captureDebug();
console.log(events.length,events[5].args[2]===re_static,relation.bounds);
try{map.sub_free_regions(tcx,a,bad);}catch{console.log("invalid subregion");}
try{view.lub_param_regions(b,re_static);}catch{console.log("invalid parameter");}
