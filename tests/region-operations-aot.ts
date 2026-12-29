import {get_name} from "../output/rustc_middle/src/ty/region.names"
import {EarlyParamRegion as Early,LateParamRegionKind as Late,debug,early,getter,late,index} from "../output/rustc_middle/src/ty/region"
import {type DefId,type TyCtxt,kw} from "../output/rustc_middle/src/ty/region.api"
const named=new Early(2,"'語🦀"),unnamed=new Early(4,kw.UnderscoreLifetime)
const tcx={item_name(id:DefId){return id.index===2?named.name:unnamed.name}}
const v={as_u32(){return 8}}
for(const br of [{tag:"Anon",def_id:null,name:null},{tag:"ClosureEnv",def_id:null,name:null},{tag:"Named",name:null,def_id:{index:2,krate:7}},{tag:"Named",name:null,def_id:{index:3,krate:0}},{tag:"NamedForPrinting",def_id:null,name:"🐈"}] as const){
 const l=Late.from_bound(v,br)
 if(get_name(l.data,tcx)!==l.get_name(tcx))throw Error("lifetime projection disagrees")
 console.log(l.data.tag,late.is_named(l,tcx),late.get_name(l,tcx),getter.get_def_id(l)?.index)
}
console.log(early.get_name(named,tcx),early.is_named(unnamed,tcx),index.index(named))
class Formatter {
 constructor(readonly fail:boolean){}
 write_str(s:string){
   console.log(s)
   return this.fail?{ok:false as const,error:new Error(s)}:{ok:true as const,value:undefined}
 }
}
debug.fmt(named,new Formatter(false))
console.log(debug.fmt(unnamed,new Formatter(true)).ok)
