import {impl} from "../output/rustc_const_eval/src/interpret/intrinsics/atomic";
import {
    BinOp,AtomicOrdering,AtomicRmwOp,InterpCx,Scalar,Immediate,Machine,OpTy,PlaceTy,ImmTy,MPlaceTy,sym,
} from "../output/rustc_const_eval/src/interpret/intrinsics/atomic.api";

class OrderValue{
    constructor(readonly code:AtomicOrdering){}
    to_value(){return this;}
    to_branch(){return [this];}
    to_leaf(){return this;}
    to_atomic_ordering(){return this.code;}
}
export class Orders{
    seen:number[]=[];
    const_at(i:number){
        this.seen.push(i);
        return new OrderValue(i===2?AtomicOrdering.Relaxed:AtomicOrdering.SeqCst);
    }
}
type Cx=InterpCx<void,Memory>;
type Address=MPlaceTy<void,number>;
type Value=ImmTy<void,number>;
type Op=OpTy<void,number>;
type Dest=PlaceTy<void,number>;
type Word=Scalar<number>;

function int(n:number):Word{return {tag:"Int",data:BigInt.asUintN(32,BigInt(n)),size:4};}
export function numberOf(w:Word){
    if(w.tag!=="Int")throw Error("not an integer");
    return Number(w.data);
}
class Cell{
    constructor(readonly value:number){}
}
export function arg(n:number){return {op:new Cell(n),layout:{}};}
function read(v:Value){
    if(!(v.imm instanceof Cell))throw Error("foreign immediate");
    return v.imm.value;
}
const addr={};
export class Memory implements Machine<void>{
    declare readonly Provenance:number;
    readonly words=new Int32Array(1);
    events:string[]=[];
    private visit(cx:Cx,p:Address,ord:AtomicOrdering,op:string){
        if(cx.M!==this||p.mplace!==addr)throw Error("wrong address");
        this.events.push(op+":"+ord);
    }
    atomic_load(cx:Cx,p:Address,ord:AtomicOrdering){
        this.visit(cx,p,ord,"load");
        return int(Atomics.load(this.words,0));
    }
    atomic_store(cx:Cx,p:Address,v:Value,ord:AtomicOrdering){
        this.visit(cx,p,ord,"store");
        Atomics.store(this.words,0,read(v));
    }
    atomic_rmw(cx:Cx,p:Address,op:AtomicRmwOp,v:Value,ord:AtomicOrdering){
        this.visit(cx,p,ord,op.tag);
        const mem=this.words,n=read(v);
        for(;;){
            const old=Atomics.load(mem,0);
            let next:number;
            switch(op.tag){
                case "Max":next=Math.max(old,n);break;
                case "Min":next=Math.min(old,n);break;
                case "Swap":next=n;break;
                case "MirOp":
                    switch(op.op){
                        case BinOp.BitXor:next=old^n;break;
                        case BinOp.BitOr:next=old|n;break;
                        case BinOp.BitAnd:next=old&n;break;
                        case BinOp.Add:next=old+n;break;
                        case BinOp.Sub:next=old-n;break;
                        default:throw Error("bad operation");
                    }
                    if(op.neg)next=~next;
            }
            if(Atomics.compareExchange(mem,0,old,next)===old)return int(old);
        }
    }
    atomic_compare_exchange(cx:Cx,p:Address,old:Value,v:Value,weak:boolean,success:AtomicOrdering,failure:AtomicOrdering):[Word,boolean]{
        this.visit(cx,p,success,"cmp:"+weak+":"+failure);
        const expected=read(old),actual=Atomics.compareExchange(this.words,0,expected,read(v));
        return [int(actual),actual===expected];
    }
    atomic_fence(cx:Cx,ord:AtomicOrdering,singlethread:boolean){
        if(cx.M!==this)throw Error("foreign context");
        this.events.push("fence:"+singlethread+":"+ord);
        Atomics.load(this.words,0);
    }
}
export class Context implements Cx{
    readonly M=new Memory();
    readonly generic_args=new Orders();
    readonly #site={label:"機器🦀"};
    readonly dest={place:{},layout:{}};
    readonly fault=Error("invalid pointer");
    readonly blocks:(number|null)[]=[];
    readonly reads:number[]=[];
    readonly dumps:Dest[]=[];
    scalar:Word|null=null;
    pair:Immediate<number>|null=null;
    cur_span(){return this.#site;}
    dump_place(dest:Dest){this.dumps.push(dest);return dest;}
    deref_pointer(ptr:Op){
        if(!(ptr.op instanceof Cell)||ptr.op.value!==0)throw this.fault;
        return {mplace:addr,layout:ptr.layout};
    }
    read_immediate(op:Op){
        if(!(op.op instanceof Cell))throw Error("not a cell");
        this.reads.push(op.op.value);
        return {imm:op.op,layout:op.layout};
    }
    write_scalar(v:Word,dest:Dest){
        if(dest!==this.dest)throw Error("foreign destination");
        this.scalar=v;
    }
    write_immediate(v:Immediate<number>,dest:Dest){
        if(dest!==this.dest)throw Error("foreign destination");
        this.pair=v;
    }
    return_to_block(target:number|null){this.blocks.push(target);}
    run(name:string,args:Op[],target:number|null=7){
        return impl.eval_atomic_intrinsic<void,Memory>(this,name,this.generic_args,args,this.dest,target);
    }
}
export function run(){
    const cx=new Context(),ptr=arg(0),mem=cx.M;
    cx.run(sym.atomic_store,[ptr,arg(7)]);
    cx.run(sym.atomic_nand,[ptr,arg(3)]);
    cx.run(sym.atomic_cxchgweak,[ptr,arg(-4),arg(91)]);
    cx.run(sym.atomic_load,[ptr]);
    cx.run(sym.atomic_fence,[],null);
    return [numberOf(cx.scalar!),numberOf(cx.pair!.first),numberOf(cx.pair!.second),cx.blocks.length,mem.events.join(","),cx.run("🦀",[])].join("/");
}
if(import.meta.main)console.log(run());
