import {MirBorrowckCtxt} from "../output/rustc_borrowck/src/used_muts";
import {FxIndexSet,type Context,type MovePathIndex,type MoveOutIndex} from "../output/rustc_borrowck/src/used_muts.imports";
import {SourceInfo,type Body,type Location,type Local,type Span,type Ty,type Place} from "../output/rustc_middle/src/mir/mod.walk";
import type {CallSource,UnwindAction,WithRetag} from "types/rustc_middle/mir/syntax";
import {OwnedVec} from "../src/collections";
import {captureDebug} from "../src/linked";
const span={} as Span,ty={} as Ty<unknown>,source_info=SourceInfo.outermost(span);
const one=1 as Local,two=2 as Local,three=3 as Local,four=4 as Local;
const local:Place<unknown>={local:one,projection:[]},second:Place<unknown>={local:two,projection:[]};
const body:Body<unknown>={
 span,coroutine:null,source_scopes:[{span,parent_scope:null,inlined:null,inlined_parent_scope:null}],
 required_consts:null,var_debug_info:OwnedVec.new(),user_type_annotations:[{span,inferred_ty:ty}],
 local_decls:Array.from({length:8},()=>({ty,user_ty:null,source_info})),
 basic_blocks:[{
   statements:[
    {source_info,kind:{kind:"StorageLive",StorageLive:four},debuginfos:[]},
    {source_info,kind:{kind:"Assign",Assign:{lhs:local,rvalue:{kind:"Use",Use:[{tag:"Move",payload:second},{} as WithRetag]}}},debuginfos:[]},
    {source_info,kind:{kind:"PlaceMention",PlaceMention:local},debuginfos:[]},
   ],
   after_last_stmt_debuginfos:[],
   terminator:{source_info,kind:{tag:"Call",func:{tag:"Copy",payload:local},args:[],destination:second,target:null,
     unwind:{} as UnwindAction,call_source:{} as CallSource,fn_span:span}}
 }]
};
class InputPlace {
  constructor(readonly local:Local,readonly projection:Place<unknown>["projection"]){}
  as_local(){return this.projection.length===0?this.local:null;}
}
let accessed="";
const context:Context<unknown>={
 body,used_mut:new FxIndexSet(),
 move_data:{
  move_out_loc_map:{index(p:Location){
    accessed+=p.statement_index+" ";
    return (p.statement_index===1?[0,1]:[2]) as MoveOutIndex[];
  }},
  move_outs:[{path:0 as MovePathIndex},{path:1 as MovePathIndex},{path:2 as MovePathIndex}],
  move_paths:[
   {place:new InputPlace(three,[])},
   {place:new InputPlace(four,[{kind:"Index",Index:one}])},
   {place:new InputPlace(two,[])},
  ],
 },
};
context.used_mut.insert(0 as Local);
const temp=new FxIndexSet<Local>(),remain=new FxIndexSet<Local>();
for(const n of [one,two])temp.insert(n);
for(const n of [one,two,three,four,5 as Local,6 as Local])remain.insert(n);
const messages:{pattern:string;args:unknown[]}[]=[];
captureDebug(messages);
new MirBorrowckCtxt(context).gather_used_muts(temp,remain);
captureDebug();
console.log(context.used_mut.keys().join(","),accessed.trim());
console.log(messages.length);
