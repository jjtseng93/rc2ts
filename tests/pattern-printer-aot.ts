import {PatternKind} from "../output/rustc_type_ir/src/pattern"
import type {TyCtxt} from "../output/rustc_middle/src/ty/pattern.api"
import {impl,fmt_Debug_for_Pattern} from "../output/rustc_middle/src/ty/pattern"
import {Pattern} from "../output/rustc_middle/src/ty/pattern.api"
import {Binder,type Interner,type TyKind,type Const,type Value} from "../output/rustc_type_ir/src/flags.values"
import type {ConstKind} from "../output/rustc_type_ir/src/const_kind"
import {Ok,type fmt} from "../src/compat"
const {Flags_for_Pattern,TyCtxt:IrPrint}=impl
class Writer{
    text=""
    write_str(s:string){this.text+=s;return Ok(undefined)}
}
class Size{
    bits(){return 8}
    signed_int_max(){return 127n}
    unsigned_int_max(){return 255n}
}
class Ty{
    constructor(private readonly k:TyKind){}
    kind(){return this.k}
    flags(){return 4}
    outer_exclusive_binder(){return new Binder(2)}
}
class Scalar{
    constructor(readonly data:bigint){}
    size(){return new Size()}
    debug(f:fmt.Formatter){return f.write_str(String(this.data))}
    kind(){return this.data===0n ? {tag:"Branch" as const,tree:args} : {tag:"Leaf" as const,tree:this}}
}
class Bound implements Const,Value{
    ty:Ty
    valtree:Scalar
    constructor(x:bigint,t:TyKind){this.ty=new Ty(t);this.valtree=new Scalar(x)}
    kind():ConstKind<Interner>{return {tag:"Value",Value:[this]}}
    try_to_value(){return this}
    flags(){return this.ty.flags()}
    outer_exclusive_binder(){return this.ty.outer_exclusive_binder()}
    fmt(f:fmt.Formatter){return this.valtree.debug(f)}
    debug(f:fmt.Formatter){return this.fmt(f)}
    to_leaf(){return this.valtree}
}
const start=new Bound(2n,"Int")
const inner=new Pattern({v0:{start,end:new Bound(127n,"Int")}})
const other=new Pattern({v0:{start,end:new Bound(128n,"Uint")}})
const patterns=new PatternKind<TyCtxt>()
const outer=new Pattern(patterns.Or([inner,new Pattern(patterns.NotNull),other]))
const f=new Writer()
IrPrint.print(outer.value,f)
fmt_Debug_for_Pattern.fmt(inner.value,f)
console.log(f.text,Flags_for_Pattern.flags(outer.value),outer.outer_exclusive_binder().i)

import {FlagComputation} from "../output/rustc_type_ir/src/flags.constant"
import {Kinds,_use_alias_new_instead} from "../output/rustc_type_ir/src/const_kind.api"
class Argument{
    constructor(readonly value:ReturnType<Interner["GenericArg"]["kind"]>){}
    kind(){return this.value}
}
class Args{
    args(){return this}
    as_slice(){return [new Argument({tag:"Type",ty:start.ty}),new Argument({tag:"Lifetime",lt:region}),new Argument({tag:"Const",ct:start})]}
    iter(){return [start]}
    debug(f:fmt.Formatter){return f.write_str("args")}
}
const region={flags(){return 32},kind(){return {tag:"ReBound",binder:{tag:0,debruijn:new Binder(3)},value:{}} as const}}
const args=new Args()
const free=new Kinds<Interner>().Free({rust_type:"FreeConstAliasId",into(){return 1},debug(f){return f.write_str("Alias")}})
const alias={kind:free,args,[_use_alias_new_instead]:undefined}
const cases:ConstKind<Interner>[]=[
    {tag:"Alias",Alias:[0,alias]},
    {tag:"Infer",Infer:[{tag:"Fresh",n:1}]},
    {tag:"Bound",Bound:[{tag:0,debruijn:new Binder(5)},start]},
    {tag:"Expr",Expr:[args]},
    {tag:"Param",Param:[args]},
    {tag:"Value",Value:[new Bound(0n,"Uint")]},
    {tag:"Placeholder",Placeholder:[start]},
    {tag:"Error",Error:[{}]},
    {tag:"Bound",Bound:[{tag:1},start]},
    {tag:"Alias",Alias:[1,alias]}
]
for(const c of cases){
    const fc=FlagComputation.for_const_kind(c)
    console.log(fc.flags,fc.outer_exclusive_binder.i)
}
