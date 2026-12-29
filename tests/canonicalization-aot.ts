import {canonicalize_binary_operations as run} from "../output/rustc_mir_transform/src/canonicalization";
import {BinOp,Ref,Mut,type Local,type LocalDecls,type Operand,type RawOperand,Slot,type Ty,type TyCtxt} from "../output/rustc_mir_transform/src/canonicalization.api";
import type {VariantIdx,FieldIdx} from "types/rustc_abi";
import type {ConstOperand,RuntimeChecks} from "types/rustc_middle/mir/syntax";
import {Symbol as Interned} from "../output/rustc_span/src/symbol.interner";
import {PlaceWrapperTy} from "../output/rustc_middle/src/mir/syntax.PlaceWrapperTy.enum";
import {ty} from "./mir-handles";
type T=unknown;
type P=Slot<Local,Ty<T>>;
const P=Slot.typed<Local,Ty<T>>();
const cx={} as TyCtxt<T>,locals={} as LocalDecls<T>;
let count=0;
let integral=true;
function is_integral(){return integral;}
function type(d:LocalDecls<T>,t:TyCtxt<T>){
    if(d!==locals||t!==cx)throw Error("context");
    count++;return {is_integral} as Ty<T>&{is_integral():boolean};
}
class Place{
    constructor(public local:Local,public projection:readonly Slot<Local,Ty<T>>[]){}
}
class InputOperand implements Operand<T>{
    ty=type;
    constructor(readonly raw:RawOperand<T>,readonly tag:RawOperand<T>["tag"],private readonly payload:Place|null){}
    get place(){
        if(!this.payload)throw Error("expected place");
        return this.payload;
    }
}
function place(local:number,projection:P[],copy:boolean):Operand<T>{
    const place=new Place(local as Local,projection);
    return new InputOperand({tag:copy?"Copy":"Move",place},copy?"Copy":"Move",place);
}
const c:Operand<T>=new InputOperand({tag:"Constant",constant:{} as ConstOperand<T>},"Constant",null);
const root=place(0,[],true);
function check(op:BinOp,a:Operand<T>,b:Operand<T>,expected:BinOp|null){
    const left=new Ref(a),right=new Ref(b),bin=new Mut(op);
    const changed=run(cx,locals,bin,left,right);
    if(changed!==(expected!==null)||!Object.is(bin.v,expected??op)||left.v!==(changed?b:a)||right.v!==(changed?a:b))throw Error("invalid canonicalization "+op);
}
check(BinOp.Lt,c,root,BinOp.Gt);
check(BinOp.Div,c,root,null);
check(BinOp.Eq,root,c,null);
const fields:P[]=[
    P.Deref(),
    P.Field(2 as FieldIdx,ty),
    P.Index(1 as Local),
    P.ConstantIndex(1n<<60n,1n<<61n,false),
    P.Subslice(0n,1n,true),
    P.Downcast(null,0 as VariantIdx),
];
const variant:P=P.Downcast(Interned.new(1),0 as VariantIdx);
check(BinOp.Le,place(1,[],false),root,BinOp.Ge);
check(BinOp.Add,place(0,fields,false),root,BinOp.Add);
check(BinOp.Ne,place(0,[variant],false),place(0,[fields[5]],false),BinOp.Ne);
check(BinOp.Eq,place(0,fields,false),place(0,fields,true),null);
check(BinOp.Eq,place(0,[fields[4]],false),place(0,[fields[5]],true),null);
integral=false;
check(BinOp.Add,c,root,null);
if(count!==4)throw Error("type calls");
const runtime=new InputOperand({tag:"RuntimeChecks",checks:0 as RuntimeChecks},"RuntimeChecks",null);
check(BinOp.Ne,runtime,c,null);
check(BinOp.Eq,c,runtime,null);
check(BinOp.Ne,c,root,BinOp.Ne);
const n=count;
if(n!==4)throw Error("non-integral bypass");
integral=true;
const more:P[]=[P.OpaqueCast(ty),P.UnwrapUnsafeBinder(ty),
    P.PhantomDeref(),P.Wrap(PlaceWrapperTy.MaybeDangling)];
const all=fields.concat(more);
for(let i=0;i<all.length;i++){
    check(BinOp.Eq,place(1,[all[i]],true),place(1,[all[i]],false),null);
    if(i!==0)check(BinOp.Eq,place(1,[all[i]],false),place(1,[all[i-1]],true),BinOp.Eq);
}
function paths(a:P,b:P){
    const x=place(1,[fields[0],a],true),y=place(1,[fields[0],b],false);
    check(BinOp.Gt,x,y,BinOp.Lt);check(BinOp.Gt,y,x,null);
}
paths(fields[1],P.Field(1 as FieldIdx,ty));
paths(fields[2],P.Index(0 as Local));
paths(P.ConstantIndex((1n<<60n)+1n,1n<<61n,false),fields[3]);
paths(P.ConstantIndex(1n<<60n,1n<<61n,true),fields[3]);
paths(P.Subslice(0n,1n<<60n,false),fields[4]);
paths(P.Downcast(Interned.new(257),0 as VariantIdx),variant);
paths(P.Downcast(null,4 as VariantIdx),fields[5]);
for(const op of [BinOp.Sub,BinOp.SubUnchecked,BinOp.SubWithOverflow,BinOp.Div,BinOp.Rem,BinOp.Shl,
    BinOp.ShlUnchecked,BinOp.Shr,BinOp.ShrUnchecked,BinOp.Cmp,BinOp.Offset])check(op,c,root,null);
for(const op of [BinOp.Add,BinOp.AddUnchecked,BinOp.AddWithOverflow,BinOp.Mul,BinOp.MulUnchecked,
    BinOp.MulWithOverflow,BinOp.BitXor,BinOp.BitAnd,BinOp.BitOr])check(op,c,root,op);
check(BinOp.Ge,c,root,BinOp.Le);
console.log("canonical");
