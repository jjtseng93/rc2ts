import {is_region_borrow,implAutoBorrowMutability,mutability,from,method_call,AllowTwoPhase,
  type AutoBorrow,type Adjustment,type PointerCoercion} from "../output/rustc_middle/src/ty/adjustment";
import {Adjust,AutoBorrow as Tags,AutoBorrowMutability,PointerCoercion as Coercion,
  type DefId,type AssocItem} from "../output/rustc_middle/src/ty/adjustment.api";
import {LangItem} from "../output/rustc_attr_ir/src/lang_items.LangItem";
import {PointerCoercion as Mir} from "../output/rustc_middle/src/ty/adjustment.tags.PointerCoercion";
import {Adjust as Check,DerefAdjustKind} from "../output/rustc_hir_typeck/src/autoderef.types";

class Item {
  constructor(public def_id:DefId,private fn:boolean){}
  is_fn(){return this.fn}
}
class Items {
  constructor(private entries:Item[]){}
  in_definition_order(){return this}
  find(f:(item:AssocItem)=>boolean){
    const first=this.entries.find(f);
    return {unwrap(){if(!first)throw Error("no fn");return first}};
  }
}
class Context {
  require_lang_item(item:LangItem,span:bigint){
    if(span!==7n)throw Error("span");
    if(item===LangItem.Deref)return {krate:1,index:0};
    if(item===LangItem.DerefMut)return {krate:1,index:1};
    throw Error("lang item");
  }
  associated_items(id:DefId){
    return new Items([new Item(id,false),new Item({krate:id.krate,index:id.index+2},true),new Item(id,true)]);
  }
}
const mode=implAutoBorrowMutability.new(1,AllowTwoPhase.Yes);
const other=implAutoBorrowMutability.new(0,AllowTwoPhase.No);
const borrow:AutoBorrow={tag:Tags.Ref,mutbl:mode};
const target={};
const ref:Adjustment<unknown>={kind:{tag:Adjust.Borrow,borrow},target};
const overloaded={mutbl:1,span:7n} as const;
const d=Check.Deref(DerefAdjustKind.Overloaded(overloaded));
const raw:AutoBorrow={tag:Tags.RawPtr,mutbl:0};
const pinned:AutoBorrow={tag:Tags.Pin,mutbl:1};
const p:PointerCoercion={tag:Coercion.ReifyFnPointer,safety:0};
const ctx=new Context();
console.log(is_region_borrow(ref),is_region_borrow({kind:d,target}),is_region_borrow({kind:{tag:Adjust.Borrow,borrow:raw},target}),
  mode.tag===AutoBorrowMutability.Mut&&mode.allow_two_phase_borrow===AllowTwoPhase.Yes,other.into(),from(mode),
  mutability(borrow),mutability(raw),mutability(pinned),method_call(overloaded,ctx).index,
  method_call({mutbl:0,span:7n},ctx).index,p.tag===Mir.ReifyFnPointer,Coercion.Unsize===Mir.Unsize);
