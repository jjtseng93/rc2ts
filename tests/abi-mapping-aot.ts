import {OffloadMetadata as Meta,MappingFlags as F,is_region_ty} from "../output/rustc_middle/src/ty/offload_meta";
import {type PseudoCanonicalInput,Static,Slice,BackendRepr as B,type Ty,ty,sym} from "../output/rustc_middle/src/ty/offload_meta.inputs";
import {Mut} from "../output/rustc_middle/src/ty/sty.ptrInputs";

type T=Ty<void>;
class Shape<const K,A,D,V,W,M>{
    constructor(readonly tag:K,readonly args:A,readonly def:D,readonly inner:V,readonly elem_ty:W,readonly mutbl:M){}
}
class Value{
    constructor(readonly k:ty.Kind<void>,readonly bytes_:bigint){}
    kind(){return this.k}
    debug(){return "型別🦀"}
}
class Field{
    constructor(readonly ty:Value,readonly size:ValueSize){}
}
class ValueSize{
    constructor(readonly n:bigint){}
    bytes(){return this.n}
}
class Layout{
    readonly fields=this;
    readonly backend_repr:{tag:B};
    order="";
    constructor(readonly args:Field[],tag:B){this.backend_repr={tag}}
    field(cx:number,i:number){this.order+=String(i);const f=this.args[(i+cx)|0];if(!(f instanceof Field))throw Error("missing field");return f}
    index_by_increasing_offset(){return [2,0,1]}
}
class Interner{
    intern_raw_ptr(t:T,m:Mut){return new Value(new Shape(ty.RawPtr,null,null,t,null,m),8n)}
    intern_slice(t:T){return new Value(new Shape(ty.Slice,null,null,null,t,null),0n)}
}
class LayoutResult{
    constructor(readonly size:ValueSize){}
    unwrap(){return this}
}
const word=new Value(new Shape(ty.Uint,null,null,null,null,null),8n);
const elem=new Value(new Shape(ty.Int,null,null,null,null,null),4n);
class Context{
    types={usize:word};
    interners=new Interner();
    layout_of(q:PseudoCanonicalInput<void,T>){
        if(q.typing_env.typing_mode[0]!=="Codegen"||!(q.value instanceof Value))throw Error("layout");
        return new LayoutResult(new ValueSize(q.value.bytes_));
    }
    dcx(){return this}
    span_err(span:bigint,message:string){console.log(String(span),message)}
    get_diagnostic_item(name:string){return name===sym.offload_region?1n:null}
}
const cx=new Context();
class Adt{
    constructor(readonly n:bigint){}
    did(){return this.n}
    type_at(i:number){if(i!==1)throw Error("element");return elem}
}
const d=new Adt(1n),other=new Adt(0n);
const region=new Value(new Shape(ty.Adt,d,d,null,null,null),16n);
const unknown=new Value(new Shape(ty.Adt,other,other,null,null,null),16n);
console.log(is_region_ty(cx,region),is_region_ty(cx,unknown),F.MEMBER_OF.toString(16));
const ptr=Meta.from_ty(cx,cx.interners.intern_raw_ptr(elem,Mut.Not));
console.log(BigInt(ptr.mode)===BigInt(F.TO),ptr.payload_size instanceof Static&&String(ptr.payload_size.Static));
const mutable=new Value(new Shape(ty.Ref,null,null,elem,null,Mut.Mut),8n);
console.log(String(Meta.from_ty(cx,mutable).mode));
const fields=[new Field(word,new ValueSize(8n)),new Field(word,new ValueSize(0n)),new Field(mutable,new ValueSize(8n))];
const layout=new Layout(fields,B.Memory);
const list=Meta.handle_abi(0,cx,region,{layout});
console.log(layout.order,list.length);
for(const [x,t] of list){
    const p=x.payload_size;
    console.log(t.kind().tag,String(x.mode),String(p instanceof Slice?p.Slice.element_size:p.Static));
}
const pair=new Layout(fields,B.ScalarPair);
console.log(Meta.handle_abi(0,cx,unknown,{layout:pair}).length,pair.order);
console.log(Meta.handle_abi(0,cx,unknown,{layout}).length);
console.log(String(Meta.from_ty(cx,new Value(new Shape(ty.Never,null,null,null,null,null),0n)).mode));
try{Meta.from_ty(cx,new Value(new Shape(ty.View,null,null,null,null,null),0n))}catch{console.log("view")}
