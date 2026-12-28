import type {mir,Ty,TyCtxt,Place,Op,Cast,Spanned,MentionedItem} from "../output/rustc_mir_transform/src/mentioned_items.api";
import type * as m from "../output/rustc_middle/src/mir/mod.walk";
import type {CallSource,UnwindAction,InlineAsmMacro} from "types/rustc_middle/mir/syntax";
import type {InlineAsmOptions} from "types/rustc_ast/ast";
import type {ConstValue} from "types/rustc_middle/mir";
import {MentionedItems} from "../output/rustc_mir_transform/src/mentioned_items";
import {ty,PointerCoercion} from "../output/rustc_mir_transform/src/mentioned_items.api";
import {SourceInfo} from "../output/rustc_middle/src/mir/mod.walk";
import {OwnedVec} from "../src/collections";

type T=1;
const span={lo:10} as m.Span&{lo:number}, source_info=SourceInfo.outermost(span);
class Type {
  constructor(public k:ty,public inner:Ty<T>|null=null){}
  builtin_deref(explicit:boolean){if(!explicit)throw Error("unexpected deref"); derefs++; return this.inner;}
  kind(){return this.k;}
}
function mk(k:ty,inner:Ty<T>|null=null){return new Type(k,inner) as Type&Ty<T>;}
const fn=mk(ty.FnDef),elem=mk(ty.Ref,mk(ty.Array)),dest=mk(ty.Ref,mk(ty.Dynamic));
const ptr=mk(ty.FnPtr),closure=mk(ty.Closure);
let derefs=0;
function place(index:number,t:Ty<T>):Place<T>{return {local:index as m.Local,projection:[],ty(){return {ty:t};}};}
const locals:Ty<T>[]=[mk(ty.Tuple),fn,elem,dest,ptr,closure];
const local=place(1,fn);
function operand(t:Ty<T>):Op<T>{return {tag:"Copy",payload:place(locals.indexOf(t),t),ty(){return t;}};}
function info(lo:number){return SourceInfo.outermost({lo} as m.Span&{lo:number});}
function cast(at:number,tag:PointerCoercion,source:Ty<T>,target:Ty<T>):mir.Body<T>["basic_blocks"][number]["statements"][number]{
  return {source_info:info(at),kind:{kind:"Assign",Assign:{lhs:place(locals.push(target)-1,target),rvalue:{kind:"Cast",Cast:[{tag:"PointerCoercion",PointerCoercion:[{tag},0]} as Cast,operand(source),target]}}},debuginfos:[]};
}
// Use the shared patch queue's inactive slots. The first block holds
// the casts, and each terminator gets a separate 100-byte display range.
type Term=mir.Terminator<T>["kind"]&{
  place?:Place<T>,func?:Op<T>,operands?:readonly m.InlineAsmOperand<T>[],
  target?:m.BasicBlock|null,loop_hint_attrs?:undefined
};
const casts=6;
function block(at:number,kind:Term,statements:mir.Body<T>["basic_blocks"][number]["statements"]=[]){
  return {statements,after_last_stmt_debuginfos:[],terminator:{source_info:info(at),kind}};
}
const asmConst:m.Const<T>&{ty():Ty<T>}={tag:"Val",data:[{} as ConstValue,fn],ty(){return fn;}};
let recorded:Spanned<MentionedItem<T>>[]=[];
const body:mir.Body<T>={
 span,coroutine:null,source_scopes:[{span,parent_scope:null,inlined:null,inlined_parent_scope:null}],
 required_consts:null,var_debug_info:OwnedVec.new(),user_type_annotations:[{span,inferred_ty:fn}],
 basic_blocks:[
   block(100,{tag:"Call",target:1 as m.BasicBlock,loop_hint_attrs:undefined,place:undefined,operands:undefined,
     func:operand(fn),args:[],destination:local,unwind:{} as UnwindAction,call_source:{} as CallSource,fn_span:span},[
     cast(0,PointerCoercion.Unsize,elem,mk(ty.Ref,mk(ty.Str))),
     cast(1,PointerCoercion.Unsize,elem,mk(ty.Ref,mk(ty.Slice))),
     cast(2,PointerCoercion.Unsize,elem,dest),
     cast(3,PointerCoercion.ClosureFnPointer,closure,ptr),
     cast(4,PointerCoercion.ReifyFnPointer,fn,ptr),
     cast(5,PointerCoercion.UnsafeFnPointer,ptr,ptr),
   ]),
   block(200,{tag:"Drop",target:2 as m.BasicBlock,loop_hint_attrs:undefined,place:local,operands:undefined,func:undefined,unwind:{} as UnwindAction,replace:false,drop:4 as m.BasicBlock}),
   block(300,{tag:"InlineAsm",target:undefined,loop_hint_attrs:undefined,place:undefined,
     operands:[{tag:"Const",value:{span,user_ty:null,const_:asmConst}},{tag:"SymFn",value:{span,user_ty:null,const_:asmConst}}],
     func:undefined,template:[],asm_macro:{} as InlineAsmMacro,line_spans:[],targets:[3 as m.BasicBlock],unwind:{} as UnwindAction,options:{} as InlineAsmOptions}),
   block(400,{tag:"TailCall",target:undefined,loop_hint_attrs:undefined,place:undefined,operands:undefined,
     func:operand(fn),args:[],fn_span:span}),
   block(500,{tag:"Return",target:undefined,loop_hint_attrs:undefined,place:undefined,operands:undefined,func:undefined}),
 ],
 local_decls:Array.from({length:locals.length},(_,i)=>({ty:locals[i],user_ty:null,source_info})),
 source_info(location){return info(location.block===0&&location.statement_index<casts?location.statement_index:100*(location.block+1));},
 set_mentioned_items(items){recorded=items;},
};
export function collect(){
  derefs=0;
  recorded=[];
  new MentionedItems<T>().run_pass({} as TyCtxt<T>,body);
  if(derefs!==6)throw Error("missing dereference");
  let out="";
  for(const {node,span:site} of recorded){
    if("source_ty" in node&&"target_ty" in node){
      if(node.source_ty!==elem||node.target_ty!==dest)throw Error("cast types");
    }else if(!("data" in node)||node.data!==(node.tag==="Closure"?closure:fn))throw Error("mentioned type");
    out+=node.tag+":"+(site as typeof span).lo+" ";
  }
  return out.trim();
}
if(import.meta.main)console.log(collect());
