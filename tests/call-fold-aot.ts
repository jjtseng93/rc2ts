import {LowerSliceLenCalls} from "../output/rustc_mir_transform/src/lower_slice_len";
import {type Body,type TyCtxt,CallSource,type DefId,UnOp} from "../output/rustc_mir_transform/src/lower_slice_len.imports";
import {PassCtx,specialize} from "../output/rustc_mir_transform/src";
import {LanguageItems,LangItem} from "../output/rustc_attr_ir/src/lang_items";
import {BasicBlockData} from "../output/rustc_middle/src/mir";
import {BasicBlocks} from "../output/rustc_middle/src/mir/basic_blocks.api";
import {Arc,ThinVec} from "../src/collections";
import {Vec} from "../src/flow";
const items=LanguageItems.new();
const tcx={sess:{opts:{unstable_opts:{mir_enable_passes:new Vec<[string,boolean]>([])}}},lang_items(){return items;}} as unknown as TyCtxt<unknown>;
const pass=new LowerSliceLenCalls();
const enabled=specialize(LowerSliceLenCalls);
if(enabled(pass,new PassCtx(tcx.sess,0))||!enabled(pass,new PassCtx(tcx.sess,1)))throw Error("policy");
let copied:Operand|undefined;
let requests=0,clones=0;
class Operand {
 readonly tag="Move";
 constructor(readonly data:{local:number;projection:readonly []}){}
 clone(){clones++;return copied=new Operand(this.data);}
}
const arg={node:new Operand({local:5,projection:[]}),span:101n};
const destination={local:6,projection:[]};
const source_info={span:7n,scope:9};
// Only methods on the supplied operands belong to the fixture.
// The registry, statement constructor and pass use translated code.
class Fn {
 readonly tag="Constant";
 constructor(readonly data:DefId|null){}
 const_fn_def(){requests++;return this.data?[this.data,[]] as const:null;}
}
class Exit {
 readonly source_info=source_info;
 current;
 constructor(tag:string,func:Fn,args:(typeof arg)[],target:number|null,call_source:CallSource){
   this.current={tag,func,args,destination,target,call_source,unwind:{tag:"Continue"},fn_span:100n,loop_hint_attrs:ThinVec.new()};
 }
 get kind(){return this.current;}
 set kind(k:{tag:string;target:number|null;loop_hint_attrs:ThinVec<unknown>}){
   if(k.tag!=="Goto")throw Error("unexpected kind");
   this.current.tag=k.tag;this.current.target=k.target;this.current.loop_hint_attrs=k.loop_hint_attrs;
 }
}
function row(krate:number,index:number,n=1,call_source=CallSource.Normal,target:number|null=0,tag="Call"){
 const args=[];
 for(let i=0;i<n;i++)args.push(arg);
 const func=new Fn(index<0?null:{krate,index});
 const term=new Exit(tag,func,args,target,call_source);
 return BasicBlockData.new(term as unknown as BasicBlockData<unknown>["terminator"],false);
}
const table=[row(0,3),row(1,2),row(1,3,0),row(1,3,2),row(1,3,1,CallSource.Misc),row(1,3,1,CallSource.Normal,null),row(1,-1),row(1,3),row(1,3,1,CallSource.Normal,1,"Return")];
const basic_blocks=BasicBlocks.new(table);
const body={basic_blocks} as unknown as Body<unknown>;
const cache=basic_blocks.cfg_cache();
pass.run_pass(tcx,body);
console.log(requests,clones);
items.set(LangItem.SliceLen,{krate:1,index:3});
pass.run_pass(tcx,body);
const next=basic_blocks.cfg_cache();
if(!Arc.ptr_eq(cache,next))throw Error("cache changed");
cache.release();next.release();
console.log(requests,clones);
for(let i=0;i<table.length;i++){
 const block=table[i],t=block.terminator as unknown as {kind:{tag:string,target:number,loop_hint_attrs:{is_empty():boolean}}};
 if(i!==7){if(!block.statements.is_empty()||t.kind.tag!==(i===8?"Return":"Call"))throw Error("unexpected change");continue;}
 if(t.kind.tag!=="Goto"||t.kind.target!==0||!t.kind.loop_hint_attrs.is_empty())throw Error("wrong exit");
 if(block.statements.as_slice().length!==1)throw Error("statement count");
 const [stmt]=block.statements.as_slice();
 if(!Object.is(stmt.source_info,source_info)||stmt.kind.tag!=="Assign")throw Error("statement");
 const {first:dst,second:value}=stmt.kind.data;
 if(!Object.is(dst,destination)||value.tag!=="UnaryOp")throw Error("assignment");
 const {first:op,second:node}=value.data;
 if(node.tag!=="Move"||!Object.is(node.data,arg.node.data)||op!==UnOp.PtrMetadata||Object.is(node,arg.node)||!Object.is(node,copied))throw Error("metadata");
 console.log(t.kind.tag,t.kind.target,stmt.kind.tag,value.tag,node.tag);
}
