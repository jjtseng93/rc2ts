import {FromFnSig,FromInstance,FromTy} from "../output/rustc_middle/src/ptrauth/discriminator"
import {ptrauth_compute_fn_ptr_type_discriminator_for as compute,ptrauth_clone_discriminated_schema_for as clone} from "../output/rustc_middle/src/ptrauth/mod"
import {Tag as T,Kind as K,type ty,type ExternAbi,type Ty,type TyCtxt,type PointerAuthSchema} from "../output/rustc_middle/src/ptrauth/discriminator.inputs"
import {llvm_pointer_auth_stable_siphash as hash} from "../output/rustc_middle/src/ptrauth/llvm_siphash/mod"
import {Bytes} from "../src/host-api"
import {Ok,Err} from "../src/compat"

class Type implements Ty{
    constructor(readonly k:ty.Kind,readonly unit=false){}
    kind(){return this.k}
    is_unit(){return this.unit}
}
class Signature implements ty.FnSig{
    constructor(readonly i:Type[],readonly o:Type,readonly a:ExternAbi,readonly v:boolean){}
    inputs(){return this.i}
    output(){return this.o}
    abi(){return this.a}
    c_variadic(){return this.v}
}
class Bound<T>{
    constructor(readonly v:T){}
    skip_binder(){return this.v}
}
class Args{
    constructor(readonly field:Ty){}
    type_at(i:number){if(i!==0)throw Error("index");return this.field}
}
class Adt{
    constructor(readonly id:bigint){}
    did(){return this.id}
    is_enum(){return this.id===1n}
    repr(){return this}
    simd(){return this.id===2n}
}
class Float{
    constructor(readonly bits:number){}
    bit_width(){return this.bits}
}
class Context implements TyCtxt{
    failed=false
    bugs:string[]=[]
    constructor(readonly sig:Signature){}
    normalize_erasing_regions(_env:object,v:{value:Ty}){return v.value}
    instantiate_and_normalize_erasing_regions(args:Args,env:object,sig:ty.Early){return sig.instantiate(this,args)}
    fn_sig(id:bigint){if(typeof id!=="bigint"||id!==5n)throw Error("fn");return this}
    instantiate(_tcx:TyCtxt,args:ty.GenericArgs){return new Bound(this.sig)}
    layout_of(){return this.failed?Err({}):Ok({size:{bytes:()=>16n}})}
    dcx(){return this}
    delayed_bug(s:string){this.bugs.push(s)}
    item_name(id:bigint){return this}
    to_string(){return "型🦀"}
    is_diagnostic_item(s:string,id:bigint){return s==="Option"&&id===4n}
    lang_items(){return this}
    option_type(){return 4n}
}
const ch=new Type(K.plain(T.Char)),ptr=new Type(K.plain(T.RawPtr)),unit=new Type(K.plain(T.Tuple),true)
function adt(id:bigint,t:Ty){return new Type(K.adt(new Adt(id),new Args(t)))}
const a=new Type(K.array(new Type(K.array(ch))))
const floats=[16,32,64,128].map(bits=>new Type(K.float(new Float(bits))))
const sig=new Signature([ch,new Type(K.plain(T.Bool)),new Type(K.plain(T.Int)),new Type(K.plain(T.Uint)),...floats,a,
    adt(1n,ch),adt(2n,ch),adt(3n,ch),adt(4n,ptr),new Type(K.plain(T.Foreign)),new Type(K.plain(T.Error))],unit,{tag:"C",unwind:true},true)
const tcx=new Context(sig)
const fnptr=new Type(K.fnptr(new Bound(sig),sig))
const fndef=new Type(K.fndef(5n,new Bound(new Args(ch))))
const src=new FromTy(adt(4n,adt(4n,fnptr)))
const schema:PointerAuthSchema={constant_discriminator:19n,key:0,discrimination_kind:"Type",is_address_discriminated:false}
const expected=hash(Bytes.from(Buffer.prototype.toString.call(Buffer.from("FviiiiDhfdgAAiiDv167型🦀P??zE"),"latin1")))
const via=clone(tcx,schema,src)
if(via===null)throw Error("expected schema")
function checked(v:bigint|null,n:bigint){if(v===null)return false;return v===n}
console.log(via!==schema,via.is_address_discriminated===false,Object.is(schema.constant_discriminator,19n),Object.is(via.constant_discriminator,expected),checked(compute(tcx,new FromTy(fndef)),expected))
console.log(checked(compute(tcx,new FromInstance({def_id(){return 5n},args:new Args(ch)})),expected),checked(compute(tcx,new FromFnSig(sig)),expected))
console.log(compute(tcx,new FromTy(ch)),compute(tcx,new FromFnSig(new Signature([],unit,{tag:"Rust"},false))))
console.log(clone(tcx,null,new FromTy(ch)),checked(clone(tcx,schema,new FromTy(ch))?.constant_discriminator??null,19n))
tcx.failed=true
console.log(checked(compute(tcx,new FromFnSig(new Signature([adt(2n,ch),fnptr],unit,{tag:"System",unwind:false},false))),hash(Bytes.from("Fv?PE"))),tcx.bugs[0])
