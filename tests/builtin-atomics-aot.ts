import {Builder} from "../output/rustc_codegen_gcc/src/atomics";
import {AtomicRmwBinOp as Op,ComparisonOp,BinaryOp,UnaryOp,type Block,type Type,type Function,type RValue,type ToRValue} from "../output/rustc_codegen_gcc/src/atomics.api";
import {Arch} from "../output/rustc_target/src/spec/index";
import {Symbol,Interner} from "../output/rustc_span/src/symbol.interner";
import {SessionGlobals,SESSION_GLOBALS} from "../src/text-symbol";

// Record a symbolic instruction graph. The test creates gccjit handles
// only at the external interface and checks their uses and control flow.
type Ty=Type<number>;
type V=RValue<number>;
class Int {
    constructor(readonly label:string){}
    to_signed():Int{return signed;}
    to_unsigned():Int{return unsigned;}
}
const signed=new Int("i128"),unsigned=new Int("u128"),pointer=new Int("ptr"),flag=new Int("bool");
class Value {
    constructor(readonly text:string,readonly ty:Ty){}
    get_type(){return this.ty;}
    to_rvalue(){return this;}
}
function show(v:V){
    if(!(v instanceof Value))throw Error("value");
    return v.text;
}
function name(t:Ty){
    if(!(t instanceof Int))throw Error("type");
    return t.label;
}
function label(bb:Block<number>){
    if(!(bb instanceof BB))throw Error("block");
    return bb.id;
}
class BB {
    constructor(readonly id:string,readonly lines:string[]){}
    add_assignment(loc:number,target:ToRValue<number>,value:V){
        this.lines.push(loc+":"+this.id+" "+show(target.to_rvalue())+"="+show(value));
    }
    end_with_jump(loc:number,target:Block<number>){
        this.lines.push(loc+":"+this.id+" goto "+label(target));
    }
    end_with_conditional(loc:number,cond:V,yes:Block<number>,no:Block<number>){
        this.lines.push(loc+":"+this.id+" "+show(cond)+"?"+label(yes)+":"+label(no));
    }
}
class Func {
    constructor(readonly id:string,readonly lines:string[]){}
    get_param(index:number){return new Value("param"+index,index===0?pointer:unsigned);}
    new_block(id:string){return new BB(id,this.lines);}
}
class Cx {
    readonly lines:string[]=[];
    get_builtin_function(id:string){return new Func(id,this.lines);}
    new_cast(loc:number,v:V,t:Ty){return new Value(name(t)+"("+show(v)+")",t);}
    new_rvalue_zero(t:Ty){return new Value("zero",t);}
    new_comparison(loc:number,op:ComparisonOp,l:V,r:V){
        const relation=op===ComparisonOp.Equals?"==":op===ComparisonOp.LessThanEquals?"<=":op===ComparisonOp.GreaterThanEquals?">=":"??";
        return new Value(show(l)+relation+show(r),flag);
    }
    new_call(loc:number,fn:Function<number>,args:V[]){
        if(!(fn instanceof Func))throw Error("function");
        return new Value(fn.id+"("+args.map(show).join(",")+")",unsigned);
    }
    new_binary_op(loc:number,op:BinaryOp,t:Ty,l:V,r:V){
        if(op!==BinaryOp.BitwiseAnd)throw Error("binary");
        return new Value(show(l)+"&"+show(r),t);
    }
    new_unary_op(loc:number,op:UnaryOp,t:Ty,v:V){
        if(op!==UnaryOp.BitwiseNegate)throw Error("unary");
        return new Value("~("+show(v)+")",t);
    }
}
export class Recorder extends Builder<void,number,void>{
    readonly context=new Cx();
    readonly location=42;
    readonly bool_type=flag;
    readonly fn=new Func("caller",this.context.lines);
    private bb:Block<number>=this.fn.new_block("entry");
    private count=0;
    arch:Arch=Arch.X86_64;
    supports_128bit_integers=true;
    readonly features=new Set<string>();
    readonly lookups:string[]=[];
    contains(sym:Symbol){const key=sym.as_str();this.lookups.push(key);return this.features.has(key);}
    tcx(){return {sess:{target:this,rust_target_features:this}};}
    llbb(){return this.bb;}
    switch_to_block(block:Block<number>){this.bb=block;}
    current_func(){return this.fn;}
    type_ix(bits:bigint){
        if(bits!==128n)throw Error("width");
        return unsigned;
    }
    new_temp(fn:Function<number>,loc:number,ty:Ty){
        if(fn!==this.fn||loc!==this.location)throw Error("location");
        return new Value("%"+this.count++,ty);
    }
    select(cond:V,yes:V,no:V){return new Value("("+show(cond)+"?"+show(yes)+":"+show(no)+")",yes.get_type());}
}
class Size {
    bits(){return 128n;}
    bytes(){return 16n;}
}
const dst=new Value("dst",pointer),src=new Value("值🦀",signed),size=new Size();
export function lower(b:Recorder,op:Op|"load"|"store"|"cas"){
    if(op==="store"){b.sync_atomic_store(src,dst,size);return "";}
    if(op==="load")return show(b.sync_atomic_load(signed,dst,size));
    if(op==="cas"){
        const [old,ok]=b.sync_atomic_cmpxchg(dst,new Value("cmp",signed),src,16n);
        return show(old)+","+show(ok);
    }
    return show(b.sync_atomic_rmw(op,dst,src,size));
}
export function run(){
    using globals=SESSION_GLOBALS.enter(SessionGlobals.new(0,[],null,Interner));
    const b=new Recorder();
    b.features.add("cmpxchg16b");
    if(!b.use_sync_atomics(16n))throw Error("feature");
    const ops=[Op.AtomicAdd,Op.AtomicSub,Op.AtomicAnd,Op.AtomicOr,Op.AtomicXor,Op.AtomicXchg,Op.AtomicNand,
        Op.AtomicMax,Op.AtomicMin,Op.AtomicUMax,Op.AtomicUMin];
    const results=[lower(b,"load"),lower(b,"store"),lower(b,"cas")];
    for(const op of ops)results.push(lower(b,op));
    return results.join("|")+"\n"+b.context.lines.join("\n");
}
if(import.meta.main)console.log(run());
