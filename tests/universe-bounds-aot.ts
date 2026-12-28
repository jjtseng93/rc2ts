import {TypeVisitor} from "../output/rustc_type_ir/src/visit.visitor";
import {max_universe,max_universe_of_infer_vars,max_universe_of_placeholders} from "../output/rustc_type_ir/src/universe";
import {Const,Interner,Ty,RePlaceholder,ReVar,Region,InferCtxtLike} from "../output/rustc_type_ir/src/universe.api";
import {Option} from "../src/compat";

let visits=0,resolved=0;
class Flags{
    constructor(private infer:boolean,private placeholders:boolean){}
    has_infer(){return this.infer}
    has_placeholders(){return this.placeholders}
}
class Node extends Flags implements Ty<Interner>{
    constructor(private value:ReturnType<Ty<Interner>["kind"]>){super(true,true)}
    kind(){visits++;return this.value}
    visit_with(v:TypeVisitor<Interner>){v.visit_ty(this)}
    super_visit_with(_v:TypeVisitor<Interner>){}
}
class Constant extends Flags implements Const<Interner>{
    constructor(private value:ReturnType<Const<Interner>["kind"]>){super(true,true)}
    kind(){return this.value}
    visit_with(v:TypeVisitor<Interner>){v.visit_const(this)}
    super_visit_with(_v:TypeVisitor<Interner>){}
}
class Lifetime implements Region<Interner>{
    constructor(private value:ReturnType<Region<Interner>["kind"]>){}
    kind(){return this.value}
}
class Graph extends Flags{
    constructor(active=true){super(active,active)}
    visit_with(v:TypeVisitor<Interner>){
        const x=new Node({tag:"Infer",p:null,inf:{tag:"TyVar",data:2}})
        for(let n=0;n<520;n++)x.visit_with(v)
        new Node({tag:"Placeholder",inf:null,p:{universe:4}}).visit_with(v)
        new Constant({tag:"Placeholder",inf:null,p:{universe:5}}).visit_with(v)
        new Constant({tag:"Infer",p:null,inf:{tag:"Var",data:3}}).visit_with(v)
        v.visit_region(new Lifetime(RePlaceholder({universe:6})))
        v.visit_region(new Lifetime(ReVar(9)))
        v.visit_region(new Lifetime(ReVar(7)))
    }
}
const cx:InferCtxtLike<Interner>={
    deeply_resolve_ignoring_regions(t){resolved++;return t},
    shallow_resolve_region_var(v){return new Lifetime(v===7?RePlaceholder({universe:15}):ReVar(v+2))},
    universe_of_ty(v){return Option(v+10)},
    universe_of_const(v){return Option(v+10)},
    universe_of_region(v){return Option(v+10)}
}
const t=new Graph()
console.log(max_universe(cx,t),max_universe_of_infer_vars(cx,t),max_universe_of_placeholders(cx,t))
console.log(max_universe(cx,new Graph(false)),visits,resolved)
