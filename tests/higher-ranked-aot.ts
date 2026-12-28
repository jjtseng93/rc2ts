import { enter_forall, enter_forall_and_leak_universe, leak_check } from "../output/rustc_infer/src/infer/relate/higher_ranked";
import type { FnMutDelegate, TyCtxt, InferCtxt, TypeFoldable } from "../output/rustc_infer/src/infer/relate/@higher_ranked";
import { BoundTyKind, type Binder } from "../output/rustc_type_ir/src/binder.bounds";
import { BoundConst, PlaceholderType, type PlaceholderRegion, type PlaceholderConst } from "../output/rustc_type_ir/src/binder.placeholder";
import { RegionTag, type RegionKind } from "../output/rustc_type_ir/src/sty/mod.placeholder_kind";
import { ConstTag, type ConstKind } from "../output/rustc_type_ir/src/sty/consts.placeholder_kind";
import { Ty } from "../output/rustc_middle/src/ty/sty.placeholder";

type Data = {
    Ty:{kind:string;index:number;universe:number}; DefId:number; BoundRegionKind:string;
    Region:PlaceholderRegion<Data>; Const:PlaceholderConst<Data>;
    CombinedSnapshot:{id:number}; TypeError:string;
};
class Clause {
    region?:Data["Region"];
    ty?:Data["Ty"];
    ct?:Data["Const"];
    constructor(public escaping:boolean){}
    has_escaping_bound_vars(){return this.escaping}
}
class Context implements TyCtxt<Data> {
    declare readonly Region:Data["Region"];
    declare readonly Ty:Data["Ty"];
    declare readonly Const:Data["Const"];
    readonly types={placeholder_root_anons:[{kind:"cache",index:0,universe:0}]};
    readonly sess={opts:{unstable_opts:{no_leak_check:false}}};
    readonly interners={
        intern_placeholder(p:PlaceholderType<Data>){
            return {kind:p.bound.kind===BoundTyKind.Anon?"anon":"param",index:p.bound.var,universe:p.universe}
        }
    };
    intern_region(k:RegionKind<Data>){
        if(k.tag!==RegionTag.RePlaceholder)throw Error("region tag");
        return k.placeholder
    }
    mk_ct_from_kind(k:ConstKind<Data>){
        if(k.tag!==ConstTag.Placeholder)throw Error("constant tag");
        return k.placeholder
    }
    replace_bound_vars_uncached<T extends TypeFoldable<TyCtxt<Data>>>(binder:Binder<Data,T>,delegate:FnMutDelegate<Data>):T {
        const v=binder.skip_binder();
        if(!(v instanceof Clause))throw Error("foreign clause");
        v.region=delegate.regions({var:1,kind:"🦀"});
        v.ty=delegate.types({var:0,kind:BoundTyKind.Anon});
        v.ct=delegate.consts(BoundConst.new<Data>(3));
        v.escaping=false;
        return v;
    }
}
export class Input implements InferCtxt<Data> {
    readonly tcx=new Context();
    skip_leak_check=false;
    current=0;
    checks=0;
    create_next_universe(){return ++this.current}
    universe(){return this.current}
    readonly inner={borrow_mut:()=>({unwrap_region_constraints:()=>({
        leak_check:(cx:TyCtxt<Data>,outer:number,max:number,snapshot:Data["CombinedSnapshot"]|null)=>{
            ++this.checks;
            if(cx!==this.tcx||max!==this.current||outer!==0)throw Error("collector");
            return snapshot?{ok:false as const,error:"leak "+snapshot.id}:{ok:true as const,value:undefined}
        }
    })})};
}
export class Bound implements Binder<Data,Clause> {
    constructor(readonly value:Clause){}
    as_ref(){return this}
    skip_binder(){return this.value}
}
export function run(cx:Input,escape:boolean){
    return enter_forall<Data,Clause,Clause>(cx,new Bound(new Clause(escape)),v=>v)
}
export function verify(){
    const cx=new Input();
    const plain=new Bound(new Clause(false));
    if(enter_forall_and_leak_universe<Data,Clause>(cx,plain)!==plain.value||cx.universe()!==0)throw Error("fast path");
    for(let i=1;i<=3;i++){
        const v=run(cx,true);
        if(v.region?.universe!==i||v.region.bound.kind!=="🦀"||v.region.bound.var!==1||
            v.ty?.kind!=="anon"||v.ty.universe!==i||v.ty.index!==0||
            v.ct?.universe!==i||v.ct.bound.var!==3||cx.universe()!==i)throw Error("placeholder");
    }
    const root=Ty.new_placeholder<Data>(cx.tcx,PlaceholderType.new<Data>(0,{var:0,kind:BoundTyKind.Anon}));
    const miss=Ty.new_placeholder<Data>(cx.tcx,PlaceholderType.new<Data>(0,{var:1,kind:BoundTyKind.Anon}));
    const named=Ty.new_placeholder<Data>(cx.tcx,PlaceholderType.new<Data>(0,{var:0,kind:{tag:BoundTyKind.Param,id:10}}));
    if(root!==cx.tcx.types.placeholder_root_anons[0]||miss.kind!=="anon"||named.kind!=="param")throw Error("cache");
    if(!leak_check<Data>(cx,0,null).ok)throw Error("empty");
    const fail=leak_check<Data>(cx,0,{id:4});
    if(fail.ok||fail.error!=="leak 4")throw Error("snapshot");
    cx.skip_leak_check=true;
    if(!leak_check<Data>(cx,0,{id:5}).ok)throw Error("skip");
    cx.skip_leak_check=false;
    cx.tcx.sess.opts.unstable_opts.no_leak_check=true;
    if(!leak_check<Data>(cx,0,{id:6}).ok||cx.checks!==2)throw Error("options");
}
if(import.meta.main)verify();
