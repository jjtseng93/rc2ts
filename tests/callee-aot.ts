import {get_fn} from "../output/rustc_codegen_llvm/src/callee"
import {Arch,Env,Os,CfgAbi,InlineAttr,DllCallingConvention as D,DllImportSymbolType as S,PeImportNameType as N,Borrow,Slice,ty,common,
    type CodegenCx,type Instance,type Target,type Value,type DllImport,type NativeLib,type TyCtxt} from "../output/rustc_codegen_llvm/src/callee.inputs"
import {Module,BasicBlock} from "../src/llvm"
import {onTrace} from "../src/flow"

function check(x:boolean){if(!x)throw Error("callee check failed")}
const target:Target={arch:Arch.X86,os:Os.Windows,env:Env.Msvc,cfg_abi:CfgAbi.Unspecified}
class Item implements Instance<unknown>{
    args=this
    def=this
    n=0
    infer=false
    escape=false
    generic=false
    local=true
    upstream:number|null=null
    constructor(readonly name:string){}
    has_infer(){return this.infer}
    has_escaping_bound_vars(){return this.escape}
    non_erasable_generics(){return this}
    next(){return this}
    is_some(){return this.generic}
    ty(){this.n++;return this}
    def_id(){return this}
    is_local(){return this.local}
    as_local(){return this.local?this:null}
    upstream_monomorphization(){return this.upstream}
}
const cache=new Map<Instance<unknown>,Value>()
const module_=new Module()
const signature={result:"void",params:[]}
let native:NativeLib|null=null,share=false,reach=true,exported=true,codegened=false,never=false
let symbols=0,abis=0,declarations=0,dsos=0
class Context implements CodegenCx<unknown,unknown,typeof signature>,TyCtxt<unknown>{
    use_dll_storage_attrs=true
    instances=this
    sess={target,opts:{share_generics(){return share}}}
    borrow(){return cache}
    borrow_mut(){return this}
    insert(k:Instance<unknown>,v:Value){cache.set(k,v)}
    tcx(){return this}
    typing_env(){return this}
    symbol_name(instance:Item){symbols++;return instance}
    native_library(){return new Borrow(native)}
    codegen_instance_attrs(){return {inline:never?InlineAttr.Never as const:InlineAttr.Hint as const}}
    is_unreachable_local_definition(){return !reach}
    is_reachable_non_generic(){return reach}
    local_crate_exports_generics(){return exported}
    is_codegened_item(){return codegened}
    fn_abi_of_instance(_:Item,args:ReturnType<typeof ty.List.empty>){check(args===ty.List.empty());abis++;return signature}
    get_declared_value(name:string){return module_.get_declared_value(name)}
    declare_fn(name:string,abi:typeof signature,instance:Item){
        check(abi===signature&&instance.name.length>0);declarations++
        return module_.declare_fn(name,signature)
    }
    assume_dso_local(v:Value,declaration:boolean){
        check(declaration);dsos++
        const local=codegened&&!native
        if(local)v.set_dso_local(true)
        return local
    }
}
const cx=new Context()
const alias="函式🦀"
const convention:DllImport["calling_convention"]={tag:D.Stdcall,v0:16n}
const dll:DllImport={
    name:{as_str(){return alias}},import_name_type:N.Undecorated,calling_convention:convention,
    span:9n,symbol_type:S.Function,size:4n
}
let is_dll=true
const lib:NativeLib={kind:{is_dllimport(){return is_dll}},dll_imports:new Slice([dll])}
native=lib
const item=new Item(alias)
const first=get_fn(cx,item)
check(get_fn(cx,item)===first&&symbols===1&&abis===1&&declarations===1&&item.n===0)
for(const s of ["infer","escape"]){
    item.infer=s==="infer";item.escape=s==="escape"
    let threw=false
    try{get_fn(cx,item)}catch{threw=true}
    check(threw)
}
item.infer=false;item.escape=false
check(common.i686_decorated_name(dll,false,false,false)===alias)
dll.import_name_type=N.NoPrefix
check(common.i686_decorated_name(dll,false,false,true)===alias+"@16")
dll.import_name_type={tag:N.Ordinal,v0:4}
dll.calling_convention={tag:D.Fastcall,v0:4n}
check(common.i686_decorated_name(dll,false,false,true)==="@"+alias+"@4")
dll.calling_convention={tag:D.Vectorcall,v0:8n}
check(common.i686_decorated_name(dll,true,false,true)===alias+"@@8")
dll.symbol_type=S.Static
check(common.i686_decorated_name(dll,false,false,false)==="_"+alias)
dll.symbol_type=S.Function;dll.calling_convention={tag:D.C,v0:undefined}
target.env=Env.Gnu
check(common.is_using_dlltool(target))
get_fn(cx,new Item(alias))
target.arch=Arch.X86_64
get_fn(cx,new Item("gnu"))
target.env=Env.Uclibc
get_fn(cx,new Item("uclibc"))
target.env=Env.Msvc
get_fn(cx,new Item("dll"))
cx.use_dll_storage_attrs=false
get_fn(cx,new Item("nostorage"))
native=null
target.arch=Arch.AArch64
const pre=module_.declare_fn("prior",signature)
check(get_fn(cx,new Item("prior"))===pre)
const p=new Item("generic")
p.generic=true
const log:string[]=[]
const off=onTrace(e=>log.push(e.pattern))
get_fn(cx,p)
get_fn(cx,p)
off()
check(log.length===4&&p.n===1)
never=true
const pinned=new Item("pinned")
pinned.generic=true
get_fn(cx,pinned)
reach=false
const hidden=new Item("unreachable")
hidden.generic=true
get_fn(cx,hidden)
reach=true;never=false
const q=new Item("ordinary")
q.generic=true
share=true
get_fn(cx,q)
const upstream=new Item("upstream")
upstream.generic=true
upstream.local=false
exported=false
get_fn(cx,upstream)
const shared=new Item("shared")
shared.generic=true;shared.local=false;shared.upstream=1
get_fn(cx,shared)
const external=new Item("external")
external.local=false
codegened=true
get_fn(cx,external)
check(dsos===declarations)
const block=new BasicBlock("@run","entry")
block.emit("call void "+first.operand()+"()")
block.emit("ret void",true)
module_.blocks.push(block)
console.log(module_.render("@run"))
