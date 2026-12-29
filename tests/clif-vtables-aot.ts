import {Pair} from "../src/compat";
import {Pointer} from "../output/rustc_codegen_cranelift/src/pointer";
import {Offset32,type MemFlagsData} from "../output/rustc_codegen_cranelift/src/pointer.api";
import {BackendRepr,type ExistentialTraitRef,type Ty,type CValue,type FunctionCx,type Layout,type Module,Mutability} from "../output/rustc_codegen_cranelift/src/vtable.api";
import {ConstantCx,data_id_for_alloc_id} from "../output/rustc_codegen_cranelift/src/constant.vtable";
import {drop_fn_of_obj,size_of_obj,align_of_obj,get_ptr_and_method_ref,get_vtable} from "../output/rustc_codegen_cranelift/src/vtable";
import {Alignment,Memory} from "./clif-address-aot";

type Fx=FunctionCx<"db">;
type Trait=ExistentialTraitRef<"db">;
export class Kind implements Ty<"db">{
    constructor(private readonly tag:number){}
    is_raw_ptr(){return this.tag===1;}
    is_ref(){return this.tag===2;}
}

export class Argument implements CValue<"db">,Layout<"db">{
    readonly size={bytes(){return 8n;}};
    readonly ty:Kind;
    next:Argument|null=null;
    pair:[number,number]=[0,9];
    addr:Pair<Pointer,number|null>|null=new Pair(Pointer.new(3),11);
    constructor(public backend_repr:BackendRepr,tag=0){this.ty=new Kind(tag);}
    layout(){return this;}
    non_1zst_field(_fx:Fx):[number,Argument]|null{return this.next?[2,this.next]:null;}
    value_field(_fx:Fx,idx:number){
        if(!this.next||idx!==2)throw Error("field");
        return this.next;
    }
    load_scalar_pair(_fx:Fx){return this.pair;}
    try_to_ptr(){return this.addr;}
}

export class ObjectCode extends Memory implements Fx,Module{
    readonly constants_cx=ConstantCx.new();
    readonly func={};
    readonly types={usize:new Kind(0)};
    readonly layout=new Argument(BackendRepr.Scalar);
    readonly offsets:bigint[]=[];
    readonly allocations:bigint[]=[];
    readonly declarations:boolean[]=[];
    readonly comments:string[]=[];
    commentsOn=false;
    fail=false;
    get tcx(){return this;}
    get clif_comments(){return this;}
    get module(){return this;}
    enabled(){return this.commentsOn;}
    add_comment(id:number,text:string){this.comments.push(String(id)+"="+text);}
    declare_anonymous_data(writable:boolean,tls:boolean){
        if(tls)throw Error("tls");
        this.declarations.push(writable);
        const failed=this.fail;
        const n=this.declarations.length-1;
        return {unwrap(){if(failed)throw Error("declaration");return n;}};
    }
    declare_data_in_func(id:number,func:object){
        if(func!==this.func)throw Error("func");
        return id+7;
    }
    symbol_value(ty:number,gv:number){
        if(ty!==this.pointer_type)throw Error("type");
        return gv+3;
    }
    vtable_allocation([input,trait]:[Ty<"db">,Trait|null]){
        if(input!==this.types.usize)throw Error("wrong type");
        const n=trait?0x1000000000000001n:0x1000000000000002n;
        this.allocations.push(n);
        return n;
    }
    layout_of(ty:Ty<"db">){
        if(ty!==this.types.usize)throw Error("layout");
        return this.layout;
    }
    override load(ty:number,flags:MemFlagsData,p:number,n:Offset32){
        if(ty!==64||flags.region!==null||flags.flags.bits!==3)throw Error("invalid load");
        this.offsets.push(n.into());
        return p;
    }
}
export function run(){
    const fx=new ObjectCode();
    const trait:Trait={def_id:{krate:0,index:1},args:[]};
    const v=get_vtable(fx,fx.types.usize,trait);
    fx.commentsOn=true;
    if(get_vtable(fx,fx.types.usize,trait)!==v||get_vtable(fx,fx.types.usize,null)!==v+1||v!==10)throw Error("cache");
    if(data_id_for_alloc_id(fx.constants_cx,fx,17n,Mutability.Mut)!==2)throw Error("mutable");
    if(drop_fn_of_obj(fx,v)!==v||size_of_obj(fx,v)!==v||align_of_obj(fx,v)!==v)throw Error("metadata");
    const wrapper=new Argument(BackendRepr.Scalar);
    wrapper.next=new Argument(BackendRepr.ScalarPair,2);
    const [ptr,m]=get_ptr_and_method_ref(fx,wrapper,3n);
    if(ptr.get_addr(fx)!==0||m!==9)throw Error("pair");
    const [addr,n]=get_ptr_and_method_ref(fx,new Argument(BackendRepr.Memory),0x10000000fffffffFn);
    if(addr.get_addr(fx)!==3||n!==11)throw Error("indirect");
    const fallback=new Argument(BackendRepr.Scalar,1);
    fallback.addr=new Pair(Pointer.dangling(new Alignment(8n)),0);
    const [zero,v0]=get_ptr_and_method_ref(fx,fallback,0n);
    if(zero.get_addr(fx)!==1||v0!==0)throw Error("zero metadata");
    return fx.offsets.join(",")+"/"+fx.declarations.join(",")+"/"+fx.comments.join(",")+"/"+fx.constants_cx.todo.map(x=>String(x.v0)).join(",");
}
if(import.meta.main)console.log(run());
