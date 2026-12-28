import {variant} from "../src/host-variants";
import {ExplicitClausesMap} from "../output/rustc_hir_analysis/src/outlives/explicit";
import type {Kind,DefId} from "../output/rustc_hir_analysis/src/outlives/explicit.types";
import {Context,target,source,other,param,alias,closure} from "./type-folder-outlives-data";
class Id {
    constructor(readonly krate:number,readonly index:number){}
    is_local(){return this.krate===0}
}
class Clause {
    constructor(readonly node:Kind<unknown>){}
    kind(){return this}
    skip_binder(){return this.node}
}
class Env extends Context {
    local=0;
    external=0;
    explicit_clauses_of(id:DefId){
        this.local++;
        return {clauses:[
            {clause:new Clause(variant("Trait",null,null,null)),span:5n},
            {clause:new Clause(variant("TypeOutlives",{a:id.index===2?alias:param,b:target},null,null)),span:7n},
            {clause:new Clause(variant("TypeOutlives",{a:closure,b:target},null,null)),span:9n}
        ]};
    }
    clauses_of(id:DefId){
        this.external++;
        return {clauses:[{clause:new Clause(variant("RegionOutlives",{a:source,b:other},null,null)),span:11n}]};
    }
}
const cx=new Env(),table=ExplicitClausesMap.new();
for(const id of [new Id(0,1),new Id(0,1),new Id(1,1)]){
    const view=table.explicit_clauses_of(cx,id);
    for(const e of view.value.iter())console.log(e.value,e.key.second.debug(),cx.local,cx.external);
}
for(let i=0;i<2;i++){
    try{table.explicit_clauses_of(cx,new Id(0,2));}
    catch(e){console.log("rigid",cx.local)}
}
