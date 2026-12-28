import {refs} from "../output/rustc_middle/src/ty/codec/ref_decodable";
import type {Interner,TyDecoder,Inputs,ty,Ty} from "../output/rustc_middle/src/ty/codec/@ref_decodable";
import {read_usize_leb128} from "../output/rustc_serialize/src/leb128";
import {MemDecoder,MAGIC_END_BYTES} from "../output/rustc_serialize/src/opaque.byte";
import {Bytes} from "../src/host-byte-ptr";
import {ByteVec} from "../src/host-byte-vec";
import {unwrap} from "../src/compat";

class InternerImpl implements Interner<bigint>{
  mk_type_list_from_iter(i:Iterable<Ty<bigint>>){return [...i];}
  mk_poly_existential_predicates_from_iter(i:Iterable<ty.PolyExistentialPredicate<bigint>>){return [...i];}
  mk_bound_variable_kinds_from_iter(i:Iterable<ty.BoundVariableKind<bigint>>){return [...i];}
  mk_patterns_from_iter(i:Iterable<ty.Pattern<bigint>>){return [...i];}
  mk_const_list_from_iter(i:Iterable<ty.Const<bigint>>){return [...i];}
  mk_clauses_from_iter(i:Iterable<ty.Clause<bigint>>){
    return {values:[...i],header:{flags:0,outer_exclusive_binder:0}};
  }
}
class Reader implements TyDecoder<bigint>{
  Ty=dict.Ty;Pat=dict.Pat;Cl=dict.Cl;Ct=dict.Ct;Bv=dict.Bv;Pred=dict.Pred;
  context=new InternerImpl();
  constructor(readonly mem:MemDecoder){}
  read_usize(){return read_usize_leb128(this.mem);}
  interner(){return this.context;}
}
const retained:object[]=[];
function alloc<T extends object>(t:T){retained.push(t);return t;}
// A compact symbol stream from a caller's type table. The external
// implementations consume one id, except binders which read two.
const arena:Inputs<bigint>={
  Body:new class {decode(d:TyDecoder<bigint>){return alloc({kind:"Body" as const,value:d.read_usize()});}},
  Impl:new class {decode(d:TyDecoder<bigint>){return alloc({kind:"ImplSource" as const,value:d.read_usize(),nested:[]});}},
  Graph:new class {decode(d:TyDecoder<bigint>){return alloc({kind:"Graph" as const,value:d.read_usize()});}},
  Results:new class {decode(d:TyDecoder<bigint>){return alloc({kind:"TypeckResults" as const,value:d.read_usize()});}},
};
const dict:Pick<TyDecoder<bigint>,"Ty"|"Bv"|"Ct"|"Cl"|"Pat"|"Pred">={
  Ty:new class {decode(d:TyDecoder<bigint>){return {kind:"Ty" as const,value:d.read_usize()};}},
  Pred:new class {decode(d:TyDecoder<bigint>){
    const bound_vars=[{kind:"BoundVariableKind" as const,value:d.read_usize()}];
    return {bound_vars,value:{kind:"ExistentialPredicate" as const,value:d.read_usize()}};
  }},
  Bv:new class {decode(d:TyDecoder<bigint>){return {kind:"BoundVariableKind" as const,value:d.read_usize()};}},
  Pat:new class {decode(d:TyDecoder<bigint>){return {kind:"Pattern" as const,value:d.read_usize()};}},
  Ct:new class {decode(d:TyDecoder<bigint>){return {kind:"Const" as const,value:d.read_usize()};}},
  Cl:new class {decode(d:TyDecoder<bigint>){return {kind:"Clause" as const,value:d.read_usize()};}},
};
const {Body:body,Impl:source,Graph:graph,Ty:types,Bv:vars,Ct:constants,Pat:pats,Pred:preds,Cl:clauses,Results:checks}=refs(arena);
const bytes=new ByteVec();
bytes.extend(new Bytes(new Uint8Array([1,2,3, 2,4,5, 1,6, 0, 1,7, 1,8,9, 1,10, 0x80,1])));
bytes.extend(MAGIC_END_BYTES);
const d=new Reader(unwrap(MemDecoder.new(bytes.bytes(),0n)));
console.log(body.decode(d).value,source.decode(d).value,graph.decode(d).value);
console.log(Bun.deepEquals(types.decode(d),[{kind:"Ty",value:4n},{kind:"Ty",value:5n}]));
console.log(Bun.deepEquals(vars.decode(d),[{kind:"BoundVariableKind",value:6n}]));
console.log(Bun.deepEquals(constants.decode(d),[]));
console.log(Bun.deepEquals(pats.decode(d),[{kind:"Pattern",value:7n}]));
console.log(Bun.deepEquals(preds.decode(d),[{bound_vars:[{kind:"BoundVariableKind",value:8n}],value:{kind:"ExistentialPredicate",value:9n}}]));
console.log(Bun.deepEquals(clauses.decode(d),{values:[{kind:"Clause",value:10n}],header:{flags:0,outer_exclusive_binder:0}}));
console.log(checks.decode(d).value,retained.length,d.mem.remaining());
