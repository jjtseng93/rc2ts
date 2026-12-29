import {Type} from "../output/rustc_ast/src/expand/typetree";
import {fnc_typetrees,typetree_from_ty} from "../output/rustc_middle/src/ty/typetree";
import {AutoDiff,ty,type Kind,type Ty} from "../output/rustc_middle/src/ty/typetree.inputs";
import type {PseudoCanonicalInput} from "../output/rustc_middle/src/ty/mod.queryEnv";
import {onTrace} from "../src/flow";

type T=Ty<void>;
class Size{
    constructor(readonly n:number){}
    bytes(){return BigInt(this.n)}
    bytes_usize(){return this.n}
}
class Inputs{
    constructor(readonly items:T[]){}
    iter(){return this.items}
    is_empty(){return this.items.length===0}
}
class Field{
    constructor(readonly value:T){}
    ty(){return this}
    skip_norm_wip(){return this.value}
}
class Adt{
    constructor(readonly items:[number,Field][]){}
    is_box(){return false}
    is_struct(){return true}
    all_fields(){return this}
    enumerate(){return this.items}
}
class Len{
    constructor(readonly value:bigint|null){}
    try_to_target_usize(){return this.value}
}
class Shape<const K,E,L,V,D>{
    constructor(readonly tag:K,readonly element_ty:E,readonly len_const:L,readonly tuple_types:V,readonly def:D,readonly args={}){}
}
class Value{
    constructor(readonly k:Kind<void>,readonly n:number,public target:T|null=null){}
    kind(){return this.k}
    is_fn(){return this.k.tag===ty.FnDef}
    fn_sig(){return this}
    primitive_size(){return new Size(this.n)}
    debug(){return "🦀"}
    toString(){return "型別"}
    builtin_deref(explicit:boolean){return explicit?this.target:null}
}
function integer(){return new Value(new Shape(ty.Int,null,null,null,null),4)}
function float(n:number){return new Value(new Shape(ty.Float,null,null,null,null),n)}
function array(t:T,n:bigint|null){return new Value(new Shape(ty.Array,t,new Len(n),null,null),4)}
function ptr(t:T|null){return new Value(new Shape(ty.Ref,null,null,null,null),8,t)}
function tuple(...items:T[]){return new Value(new Shape(ty.Tuple,null,null,new Inputs(items),null),8)}
class Layout{
    constructor(readonly size:Size){}
    fields=this;
    offset(i:number){return new Size(16*i)}
}
class Options{
    enable=true;
    disabled=false;
    contains(n:AutoDiff){return n===AutoDiff.Enable?this.enable:n===AutoDiff.NoTT&&this.disabled}
}
const int=integer(),fl=float(8);
const slice=new Value(new Shape(ty.Slice,fl,null,null,null),0);
const adt=new Value(new Shape(ty.Adt,null,null,null,new Adt([[0,new Field(int)],[1,new Field(fl)]])),32);
const func=new Value(new Shape(ty.FnDef,null,null,null,null),0);
class Ctx{
    autodiff=new Options();
    sess={opts:{unstable_opts:{autodiff:this.autodiff}}};
    data_layout=this;
    types={f16:float(2),f32:float(4),f64:fl,f128:float(16)};
    pointer_size(){return new Size(8)}
    instantiate_bound_regions_with_erased(){return this}
    inputs(){return new Inputs([int,tuple(fl,int),adt,array(int,3n),ptr(int),ptr(slice)])}
    output(){return fl}
    struct_tail_for_codegen(t:T){return t}
    layout_of(q:PseudoCanonicalInput<void,T>){
        if(!(q.value instanceof Value))throw Error("bad type");
        return {ok:true as const,value:new Layout(q.value.primitive_size())};
    }
}
const cx=new Ctx();
const out=fnc_typetrees(cx,func);
console.log(out.args.length,out.ret.v.length);
for(const t of out.args){
    for(const x of t.v){if(!(x instanceof Type))throw Error();console.log(x.offset,x.size,x.kind,x.child.v.length);}
}
let cycle=ptr(null);cycle.target=cycle;
console.log(typetree_from_ty(cx,cycle).v.length,typetree_from_ty(cx,array(int,null)).v.length);
let depth=0;
let stop=onTrace(e=>{if(e.pattern.includes("depth limit"))depth++});
let next=int;
for(let i=0;i<8;i++)next=ptr(next);
console.log(typetree_from_ty(cx,next).v.length,depth);
stop();
try{typetree_from_ty(cx,float(3))}catch(e){console.log(String(e))}
try{typetree_from_ty(cx,ptr(null))}catch(e){console.log(String(e))}
console.log(fnc_typetrees(cx,int).args.length);
cx.autodiff.enable=false;
console.log(typetree_from_ty(cx,int).v.length);
cx.autodiff.disabled=true;
console.log(fnc_typetrees(cx,func).args.length);
