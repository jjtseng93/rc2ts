import type {ConstValue, UnevaluatedConst} from "../output/rustc_middle/src/mir/consts.types";
import {debuginfo_locals} from "../output/rustc_mir_dataflow/src/debuginfo";
import {Indexed,OwnedVec} from "../src/collections";
import {DenseBitSet} from "../src/bit_set";
import type {Body,Local,PlaceElem,SourceScope,Span,Ty,TyConst,VarDebugInfo} from "../output/rustc_middle/src/mir/mod.view";
import type {LocalDecl} from "../output/rustc_middle/src/mir/mod.types";
import type {FieldIdx} from "../output/rustc_abi/src/layout.types";

const ty={} as Ty<unknown>,span={} as Span;
const source_info={span,scope:0 as SourceScope};
const var_debug_info=OwnedVec.new<VarDebugInfo<unknown>>();
const body:Body<unknown>={
    local_decls:Indexed.from_fn_n((_:Local)=>({} as LocalDecl<unknown>),66),
    var_debug_info,
};
const projection:PlaceElem<unknown>[]=[];
projection.push({kind:"Field",Field:[0 as FieldIdx,ty]});
var_debug_info.push({
    name:"欄位🙂",source_info,argument_index:1,composite:{ty,projection},
    value:{kind:"Place",Place:{local:0 as Local,projection:[
      {kind:"Index",Index:32 as Local},{kind:"Deref"},{kind:"Index",Index:63 as Local},{kind:"OpaqueCast",OpaqueCast:ty},
      {kind:"Field",Field:[1 as FieldIdx,ty]},{kind:"UnwrapUnsafeBinder",UnwrapUnsafeBinder:ty},{kind:"Index",Index:64 as Local}
    ]}}
});
var_debug_info.push({
    name:"常數",source_info,argument_index:null,composite:null,
    value:{kind:"Const",Const:{span,user_ty:null,const_:{tag:"Ty",data:[ty,{} as TyConst<unknown>]}}}
});
var_debug_info.push({
    name:"第二筆",source_info,argument_index:null,composite:null,
    value:{kind:"Place",Place:{local:31 as Local,projection:[]}}
});
var_debug_info.push({
    name:"x",source_info,argument_index:null,composite:null,
    value:{kind:"Const",Const:{span,user_ty:null,const_:{tag:"Val",data:[{} as ConstValue,ty]}}}
});
var_debug_info.push({
    name:"y",source_info,argument_index:null,composite:null,
    value:{kind:"Const",Const:{span,user_ty:null,const_:{tag:"Unevaluated",data:[{} as UnevaluatedConst<unknown>,ty]}}}
});
const locals=debuginfo_locals(body);
for(const n of [0,1,31,32,33,63,64,65])console.log(n,locals.contains(n as Local));
for(const n of [31,32,33,63,64,65]){
    const set=DenseBitSet.new_empty(n);
    console.log(n,set.insert(n-1),set.contains(n-1),set.insert(n-1));
}
