import {BasicBlock} from "../output/rustc_middle/src/mir/mod.Locations";
const region={} as Region<unknown>;
import type {InlineAsmRegOrRegClass} from "types/rustc_target/asm";
import type {InlineAsmMacro,UnwindAction,MutBorrowKind} from "types/rustc_middle/mir/syntax";
import type {InlineAsmOptions} from "types/rustc_ast/ast";
import {Body,Region,Local,SourceInfo,Span,Ty,TyConst,Place} from "../output/rustc_middle/src/mir/mod.walk";
import {OwnedVec} from "../src/collections";
const span={} as Span,ty={} as Ty<unknown>,source_info=SourceInfo.outermost(span);
const one=1 as Local,other=2 as Local;
const ref:Place<unknown>={local:one,projection:[]};
const reg={} as InlineAsmRegOrRegClass;
const body:Body<unknown>={
 span,coroutine:{yield_ty:ty,resume_ty:null},source_scopes:Array.from({length:1},()=>({span,parent_scope:null,inlined:null,inlined_parent_scope:null})),
 required_consts:null,var_debug_info:OwnedVec.new(),user_type_annotations:Array.from({length:1},()=>({span,inferred_ty:ty})),
 local_decls:Array.from({length:3},()=>({ty,user_ty:null,source_info})),
 basic_blocks:Array.from({length:2},(_,i)=>({
   statements:[
    {source_info,kind:{kind:"StorageLive",StorageLive:one},debuginfos:[]},
    {source_info,kind:{kind:"Assign",Assign:{lhs:ref,rvalue:{kind:"Ref",Ref:[region,{tag:"Mut",kind:{} as MutBorrowKind},ref]}}},debuginfos:[]},
    {source_info,kind:{kind:"PlaceMention",PlaceMention:{local:other,projection:[{kind:"Index",Index:one}]}},debuginfos:[]},
    {source_info,kind:{kind:"StorageDead",StorageDead:other},debuginfos:[]}
   ],
   after_last_stmt_debuginfos:[{kind:"InvalidAssign",InvalidAssign:one}],
   terminator:{source_info,kind:i===0?{tag:"Drop",place:ref,target:BasicBlock.new(1),unwind:{} as UnwindAction,replace:false,drop:null}:{tag:"InlineAsm",asm_macro:{} as InlineAsmMacro,template:[],options:{} as InlineAsmOptions,line_spans:[span],targets:[],unwind:{} as UnwindAction,operands:[
     {tag:"Const",value:{span,user_ty:null,const_:{tag:"Ty",data:[ty,{} as TyConst<unknown>]}}},
     {tag:"In",reg,value:{tag:"Move",payload:ref}},
     {tag:"Out",reg,late:false,place:null},
     {tag:"InOut",reg,late:true,in_value:{tag:"Copy",payload:ref},out_place:{local:other,projection:[]}},
     {tag:"Out",reg,late:false,place:ref},
     {tag:"InOut",reg,late:false,in_value:{tag:"Copy",payload:ref},out_place:null}
   ]}}
 }))
};
import {emit_access_facts} from "../output/rustc_borrowck/src/polonius/legacy/accesses";
import {PoloniusLocationTable,type PoloniusFacts,type MoveData,type RegionVid,type MovePathIndex} from "../output/rustc_borrowck/src/polonius/legacy/accesses.imports";
import {IndexedRows} from "../src/collections";
const statements=[];
for(const block of body.basic_blocks){
 const n=block.statements.length;
 statements.push({statements:{len(){return n;}}});
}
const table=PoloniusLocationTable.new({basic_blocks:new IndexedRows(statements,BasicBlock)});
const move:MoveData<unknown>={rev_lookup:{find(place){return place.local===other?{tag:"Parent",data:5 as MovePathIndex}:{tag:"Exact",data:2 as MovePathIndex};}}};
const facts:PoloniusFacts={var_defined_at:[],var_used_at:[],var_dropped_at:[],use_of_var_derefs_origin:[],path_accessed_at_base:[]};
const tcx={for_each_free_region(t:Ty<unknown>,f:(v:Region<unknown>)=>void){if(t===ty)f(region);}};
const universe={to_region_vid(v:Region<unknown>){if(v!==region)throw Error("region");return 3 as RegionVid;}};
emit_access_facts(tcx,facts,body,table,move,universe);
console.log(facts.var_dropped_at.join(),facts.var_defined_at.join(),facts.var_used_at.join(),facts.path_accessed_at_base.join(),facts.use_of_var_derefs_origin.join());
