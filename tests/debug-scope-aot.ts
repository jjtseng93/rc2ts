import {Calls,moduleHandle} from "./foreign-builder-aot";
import {DIBuilderBox} from "../output/rustc_codegen_llvm/src/debuginfo/di_builder";
import {is_node_local_to_unit,create_DIArray,debug_context,DIB,get_namespace_for_item,WidePtrKind,wide_pointer_kind} from "../output/rustc_codegen_llvm/src/debuginfo/utils";
import {item_namespace,mangled_name_of_instance} from "../output/rustc_codegen_llvm/src/debuginfo/namespace";
import {ty,String,type TyKind,type Ty,type DIScope,type DefId,type Instance,type CodegenCx} from "../output/rustc_codegen_llvm/src/debuginfo/utils.debug";
import {push_item_name,type CoroutineKind,type DefKey} from "../output/rustc_codegen_ssa/src/debuginfo/type_names.item";
import {onTrace} from "../src/flow";

class Text {
  constructor(readonly name:string){}
  as_str(){return this.name;}
}
class Key {
  constructor(readonly index:number){}
  name():{tag:"Named";name:Text}|{tag:"Anon";namespace:Text}{
    if(this.index===1)return {tag:"Named",name:new Text("模組👩🏾‍💻")};
    return {tag:"Anon",namespace:new Text("匿名")};
  }
  get tag():"CrateRoot"|"Closure"|"Other"{return this.index===0?"CrateRoot":this.index===2?"Closure":"Other";}
}
class Kind {
  constructor(readonly tag:TyKind){}
  kind(){return this.tag;}
}
class Context {
  types={u8:new Kind(ty.Uint)};
  interners={intern_raw_ptr:(t:Ty<void>,m:"Not"|"Mut")=>{
    if(m!=="Not")throw Error("mutable pointer");
    this.ptrs++;
    return new Kind(t.kind());
  }};
  ptrs=0;
  seen=0;
  sess={target:{is_like_msvc:false}};
  coroutine:CoroutineKind|null={tag:"Desugared",desugaring:"AsyncGen",source:"Closure"};
  coroutine_kind(_id:DefId){return this.coroutine;}
  is_reachable_non_generic(id:DefId){return id.index===1;}
  def_key(id:DefId):DefKey{
    this.seen++;
    const index=id.index;
    return {parent:index===0?null:index-1,disambiguated_data:{
      data:new Key(index),
      disambiguator:index+3
    }};
  }
  parent(id:DefId){return {krate:id.krate,index:id.index-1};}
  crate_name(n:number){return new Text(n===1?"庫🦀":"二");}
  symbol_name(instance:Instance<void>){return {name:instance.def===this?"符號🦀":"!"};}
  struct_tail_for_codegen(t:Ty<void>,env:{context?:void}){
    if(env!==this.env)throw Error("typing_env");
    return t;
  }
  env={context:undefined};
}
class NamespaceMap {
  values=new Map<bigint,DIScope>();
  key(id:DefId){return (BigInt(id.krate)<<32n)|BigInt(id.index);}
  get(id:DefId){return this.values.get(this.key(id));}
  insert(id:DefId,value:DIScope){this.values.set(this.key(id),value);}
  borrow(){return this;}
  borrow_mut(){return this;}
}
class Debug {
  namespace_map=new NamespaceMap();
  constructor(readonly builder:DIBuilderBox<void>){}
  as_ref(){return this;}
  unwrap(){return this;}
}
class Cx implements CodegenCx<void,void>{
  tcx=new Context();
  unsized=false;
  badSize=false;
  constructor(readonly dbg_cx:Debug){}
  is_sized(){return !this.unsized;}
  is_unsized(){return this.unsized;}
  layout_of(t:Ty<void>){this.unsized=t.kind()!==ty.Uint;return this;}
  typing_env(){return this.tcx.env;}
  size_of(t:Ty<void>){return this.badSize&&t.kind()===ty.Foreign?16n:8n;}
}
export function exercise(){
  const api=new Calls();
  using owner=DIBuilderBox.new(moduleHandle,api);
  const cx=new Cx(new Debug(owner)),tcx=cx.tcx;
  if(debug_context(cx)!==cx.dbg_cx||DIB(cx)!==api.builder)throw Error("unwrap");
  if(mangled_name_of_instance(cx,{def:tcx,args:{}}).name!=="符號🦀")throw Error("mangled name");
  if(!is_node_local_to_unit(cx,{krate:1,index:0})||is_node_local_to_unit(cx,{krate:1,index:1}))throw Error("reachability");
  const node={krate:1,index:3};
  const ns=item_namespace(cx,node),seen=tcx.seen;
  if(ns!==get_namespace_for_item(cx,{krate:1,index:4})||tcx.seen!==seen)throw Error("cache hit");
  if(ns===item_namespace(cx,{krate:2,index:3}))throw Error("different crates alias");
  const entries=api.namespaces;
  if(entries.length!==8||entries[0].parent!==null||entries[3].parent!==entries[2].result||
    entries[0].name!=="庫🦀"||entries[1].name!=="模組👩🏾‍💻"||entries[2].name!=="{async_gen_closure#5}"||
    entries[3].name!=="{匿名#6}"||entries[4].name!=="二")throw Error("namespace");
  if(!create_DIArray(DIB(cx),[ns,null])||!create_DIArray(DIB(cx),[]))throw Error("array");
  tcx.sess.target.is_like_msvc=true;
  const output=String.with_capacity(64);
  push_item_name(tcx,node,true,output);
  if(output.value!=="庫🦀::模組👩🏾‍💻::async_gen_closure$5::匿名$6")throw Error(output.value);
  const values:number[]=[];
  const off=onTrace(()=>values.push(1));
  if(wide_pointer_kind(cx,tcx.types.u8)!==null||wide_pointer_kind(cx,new Kind(ty.Slice))!==WidePtrKind.Slice||
    wide_pointer_kind(cx,new Kind(ty.Str))!==WidePtrKind.Slice||wide_pointer_kind(cx,new Kind(ty.Dynamic))!==WidePtrKind.Dyn||
    wide_pointer_kind(cx,new Kind(ty.Foreign))!==null||tcx.ptrs!==2)throw Error("width");
  off();
  if(values.length!==5)throw Error("trace");
  cx.badSize=true;
  let errors=0;
  try{wide_pointer_kind(cx,new Kind(ty.Foreign));}catch{errors++;}
  try{wide_pointer_kind(cx,new Kind(ty.Tuple));}catch{errors++;}
  if(errors!==2)throw Error("missing panic");
}
exercise();
