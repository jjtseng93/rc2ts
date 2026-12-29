import {impl} from "../output/rustc_middle/src/ty/consts/kind";
import {type TyCtxt, type ty} from "../output/rustc_middle/src/ty/consts/kind.api";
import {BinOp} from "../output/rustc_middle/src/mir/syntax.BinOp.enum"
import {UnOp} from "../output/rustc_middle/src/mir/syntax.UnOp.enum"
import {CastKind} from "../output/rustc_middle/src/ty/abstract_const"
class Value<K extends "ty"|"const">{
 constructor(readonly type_kind:K,readonly value:string){}
 into(){return new Arg(this)}
}
class Arg{
 constructor(readonly node:Value<"ty"|"const">){}
 expect_ty(){if(this.node.type_kind!=="ty")throw Error("expected ty");return this.node as Value<"ty">}
 expect_const(){if(this.node.type_kind!=="const")throw Error("expected const");return this.node as Value<"const">}
}
class Args {constructor(readonly list:readonly ty.GenericArg<number>[]){}
 as_slice(){return this.list}
}
class Ctxt implements TyCtxt<number>{
 mk_args_from_iter<T extends ty.GenericArg<number>>(iter:{collect():readonly T[]}){return new Args(iter.collect())}
}
const tcx=new Ctxt(),t=new Value("ty","🎲"),v=new Value("const","甲"),w=new Value("const","乙"),m=impl<number>();
const b=m.new_binop(tcx,BinOp.Add,t,t,v,w),u=m.new_unop(tcx,UnOp.Neg,t,v),c=m.new_call(tcx,t,v,[w,v]),k=m.new_cast(tcx,CastKind.As,t,w,t);
console.log(m.binop_args(b)[2]===v,m.unop_args(u)[1]===v,m.call_args(c)[2][0]===w,m.cast_args(k)[1]===w)

const bad=m.new(u.kind,new Args([]))
try{m.unop_args(bad)}catch{console.log("bad")}
const none=m.new_call(tcx,t,w,[])
console.log(m.call_args(none)[2].length,m.args(k)===k.args(),b.kind.value===BinOp.Add,u.kind.value===UnOp.Neg,k.kind.value===CastKind.As)
const malformed=m.new(b.kind,new Args([v.into(),v.into(),t.into(),t.into()]))
try{m.binop_args(malformed)}catch{console.log("wrong types")}
try{m.cast_args(u)}catch{console.log("wrong kind")}
