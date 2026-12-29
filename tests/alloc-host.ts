import {Bytes} from "../src/source";
// Typed test inputs for the untranslated interpreter operations. Exercise
// the generated bridge with real backing bytes, InitMask and AllocRange.
import {Align,Size} from "../output/rustc_abi/src/lib.scalars";
import {Mutability} from "../output/rustc_ast_ir/src/lib";
import {InitMask} from "../output/rustc_middle/src/mir/interpret/allocation/init_mask.mask";
import type {AllocRange} from "../output/rustc_middle/src/mir/interpret/allocation.ranges";
import type {AllocId as Id} from "types/rustc_middle/mir/interpret";
import type {Ty as Handle} from "types/rustc_middle/ty";
import type {Result} from "../src/compat";
import type {DebugValue} from "../src/collections";
import {AllocInit,type Allocation as Store,type AllocId,type Pointer,type Scalar,type DataLayout,type Query,type Provenance,type ConstAllocation} from "../output/rustc_public_bridge/src/alloc.api";
import type {CompilerCtxt as Borrow} from "../output/rustc_public_bridge/src/context/mod.CompilerCtxt.input";
import type {Tables as IdTables} from "../output/rustc_public_bridge/src/lib.Bridge.input";
import type {Bridge,CompilerCtxt,Tables} from "../output/rustc_public_bridge/src/alloc.api";

// Keep query and write results separate from unrelated Result consumers.
class Good<T>{readonly ok=true;constructor(readonly value:T){}}
class Bad<E>{readonly ok=false;constructor(readonly error:E){}}
export interface Decoded{
    bytes:(number|null)[];
    ptrs:[number,number][];
    align:bigint;
    mutability:Mutability;
}
export interface BridgeTys extends Bridge{readonly Allocation:Decoded;readonly Error:Failure;}
export const size=(n:number)=>Size.from_bytes(n);
export class Failure{
    constructor(readonly why:string){}
    debug(_pretty:boolean){return this.why;}
}
export interface Address extends Id{}
export class Address implements AllocId,Provenance{
    constructor(readonly position:number){}
    into(){return this;}
    alloc_id(){return this;}
}
export class Word implements Scalar{
    constructor(readonly bits:bigint,private width:Size,readonly ptr:Provenance|null=null){}
    size(){return this.width;}
}
export class Storage implements Store{
    readonly mask:InitMask;
    readonly bytes:Uint8Array;
    readonly entries:{offset:Size,prov:Provenance}[]=[];
    set(offset:Size,prov:Provenance){this.entries.push({offset,prov});}
    writes=0;
    constructor(private length:Size,readonly align:Align,init:AllocInit,readonly mutability:Mutability,readonly little:boolean,readonly failAt=0){
        this.mask=InitMask.new(length,init!==AllocInit.Uninit);
        this.bytes=new Uint8Array(length.bytes_usize());
    }
    size(){return this.length;}
    write_scalar(cx:DataLayout,range:AllocRange,val:Scalar):Result<void,DebugValue>{
        this.writes++;
        if(this.writes===this.failAt)return new Bad(new Failure("寫入失敗🦀"));
        if(!(val instanceof Word)||range.size.bytes()!==val.size().bytes())throw Error("size mismatch");
        if(val.ptr&&cx.data_layout.pointer_size().bytes()!==range.size.bytes())throw Error("pointer width");
        const start=range.start.bytes_usize(),n=range.size.bytes_usize();
        if(start+n>this.bytes.length)return new Bad(new Failure("short storage"));
        for(let i=0;i<n;i++){
            const shift=BigInt((this.little?i:n-i-1)*8);
            this.bytes[start+i]=Number((val.bits>>shift)&255n);
        }
        this.mask.set_range(range,true);
        if(val.ptr)this.set(range.start,val.ptr);
        return new Good(undefined);
    }
    inspect_with_uninit_and_ptr_outside_interpreter(start:number,end:number){
        if(end>this.bytes.length||start>end)throw RangeError("bad range");
        return new Bytes(this.bytes,start,end);
    }
    init_mask(){return this.mask;}
    provenance(){return this;}
    ptrs(){return this.entries;}
}
export interface Lookups extends Tables<string,BridgeTys>{}
export class Lookups{
    calls=0;
    create_alloc_id(id:Id){
        this.calls++;
        if(!(id instanceof Address))throw Error("foreign address");
        return id.position;
    }
}
export interface InternedType extends Handle<string>{}
export class InternedType{
    debug(_pretty:boolean){return "字串🦀";}
}
type Cx=CompilerCtxt<string,BridgeTys>;
export interface Engine extends Borrow<string,BridgeTys>{}
export class Engine implements Cx{
    get tcx(){return this;}
    get data_layout(){return this;}
    get Allocation(){return this;}
    failAt=0;
    miss=false;
    last:Storage|null=null;
    readonly region=new Storage(size(32),Align.EIGHT,AllocInit.Uninit,Mutability.Not,true);
    constructor(readonly width=8,readonly little=true,public bytes=2*width){}
    pointer_size(){return size(this.width);}
    typing_env(){return this;}
    as_query_input(value:Handle<string>){return {value};}
    layout_of(input:Query<string>){
        if(this.miss)return new Bad(new Failure("missing layout"));
        return new Good({ty:input.value,size:size(this.bytes),align:Align.EIGHT});
    }
    global_alloc(id:AllocId){
        if(!(id instanceof Address)||id.position!==5)throw Error("wrong address");
        return this;
    }
    unwrap_memory():ConstAllocation<string>{return [this.region];}
    new(n:Size,align:Align,init:AllocInit,mutability:Mutability,_params:void){
        const s=new Storage(n,align,init,mutability,this.little,this.failAt);
        this.last=s;
        return s;
    }

    readonly Pointer=class{static new(provenance:Provenance,offset:Size):Pointer{return {provenance,offset};}};
    readonly Scalar=class{
        static from_pointer(ptr:Pointer,cx:DataLayout){return new Word(ptr.offset.bytes(),cx.data_layout.pointer_size(),ptr.provenance);}
        static from_target_usize(n:bigint,cx:DataLayout){
            const width=cx.data_layout.pointer_size();
            if(n<0n||n>=(1n<<width.bits()))throw RangeError("meta too wide");
            return new Word(n,width);
        }
    };
    readonly B:Cx["B"]={
        Error:{
            new(msg){return new Failure(msg);},
            from_internal(e){return new Failure(e.debug(false));}
        },
        Allocation:class{
            static new<C>(bytes:(number|null)[],ptrs:[number,Id][],align:bigint,mutability:Mutability,tables:IdTables<C,BridgeTys>,_cx:Borrow<C,BridgeTys>):Decoded{
                if(!(tables instanceof Lookups))throw Error("wrong table");
                return {bytes,ptrs:ptrs.map(([i,id])=>[i,tables.create_alloc_id(id)]),align,mutability};
            }
        }
    };
}
