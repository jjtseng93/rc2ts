import {impl} from "../output/rustc_middle/src/ty/impls_ty"
import {StableHasher,RawList,Parts,Option,AllocationContext,Fingerprint,type StableHashCtxt} from "../output/rustc_middle/src/ty/impls_ty.api"
import {ImplicitCtxt,tls} from "../output/rustc_middle/src/ty/context/tls";
import {TyCtxt} from "../output/rustc_middle/src/ty/context/tls.inputs";
import {CompilerInput,Session} from "../src/interface";
import {CodegenOptions,UnstableOptions} from "../src/session";
class Value{
    visits=0
    constructor(readonly n:number){}
    stable_hash(cx:StableHashCtxt,h:StableHasher){
        this.visits++
        h.write_usize(this.n)
        if(cx.stable_hash_controls().hash_spans)h.write_u8(42)
    }
    kind(){return this}
}
class HashContext{
    flag=false
    stable_hash_controls(){return {hash_spans:this.flag}}
}
class Compiler extends AllocationContext{
    readonly to_alloc=new Map<bigint,Value>([[1n,new Value(42)]])
    try_get_global_alloc(id:bigint){return new Option(this.to_alloc.get(id)??null)}
}
class Provenance{
    into_parts(){return new Parts(1n,false,true)}
}
const h=StableHasher.new(),cx=new HashContext(),v=new Value(7),list=RawList.new([v])
impl.StableHash_for_ty_list_RawList(list,cx,h)
impl.StableHash_for_ty_list_RawList(list,cx,h)
cx.flag=true
impl.StableHash_for_ty_list_RawList(list,cx,h)
impl.StableHash_for_ty_list_RawList(RawList.bytes(Uint8Array.of(0,29)),cx,h)
impl.StableHash_for_ty_GenericArg(v,cx,h)
console.log(v.visits)
const sess=new Session({input:CompilerInput.Str("測試.rs","fn main() {}")},{
    unstable_opts:new UnstableOptions(false,false,false),cg:new CodegenOptions(),debug_assertions:true
})
const context=ImplicitCtxt.new({sess})
context.tcx=new Compiler({sess})
tls.enter_context(context,()=>{
    impl.StableHash_for_mir_interpret_AllocId(0n,cx,h)
    impl.StableHash_for_mir_interpret_CtfeProvenance(new Provenance(),cx,h)
})
const {words}=h.finish(Fingerprint)
console.log(words._0,words._1)
