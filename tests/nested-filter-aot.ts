import {Visitor,type BodyId,type NestedFilter} from "../output/rustc_hir/src/intravisit.bodies";
import {Bodies,hir,leaf} from "./nested-bodies-aot";

export class Shallow extends Visitor<number>{
    readonly tcx=new Bodies();
}
export class Filtered extends Shallow{
    constructor(readonly NestedFilter:NestedFilter){
        super();
        this.tcx.register(7,leaf());
    }
    maybe_tcx(){return this}
    hir_item(){return {}}
    hir_body(id:BodyId){return this.tcx.hir_body(id)}
}
export function run(v:Visitor<number>){
    v.visit_nested_item({});
    v.visit_nested_body({hir_id:hir(7)});
}
if(import.meta.main){
    for(let n=0;n<4;n++){
        const v=new Filtered({INTER:(n&1)!==0,INTRA:(n&2)!==0});
        run(v);
        console.log(n,v.tcx.log.join("-")||"skip",v.tcx.opened.length);
    }
}
