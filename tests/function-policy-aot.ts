import {provide} from "../output/rustc_const_eval/src/const_eval/fn_queries";
import {
  type Constness,type ImplItem,type Providers,type TyCtxt,type DefId,type LocalDefId,
  ExprKind,ForeignItemKind,ImplItemImplKind,ImplItemKind,ItemKind,Node,TraitItemKind,VariantData,
  RustcNonConstTraitMethod,
} from "../output/rustc_const_eval/src/const_eval/fn_queries.imports";
import {HirId} from "../output/rustc_hir_id/src/lib.partial";

class QueryTable implements Providers{
  constness!:Providers["constness"];
  is_promotable_const_fn!:Providers["is_promotable_const_fn"];
}
const p=new QueryTable();
provide(p);
const not:Constness={tag:"NotConst"};
const always:Constness={tag:"Const",always:true};
const conditional:Constness={tag:"Const",always:false};
class Info{
  constructor(readonly constness:Constness){}
}
class Sig{
  constructor(readonly header:Info){}
}
class Input<K extends Node,T,E,D,F,I,R>{
  constructor(readonly tag:K,readonly item:T,readonly e:E,readonly data:D,readonly foreign_item:F,readonly impl_item:I,readonly trait_item:R){}
  debug(pretty:boolean){return pretty?"🦀 {:?}":"item";}
}
class Member implements ImplItem{
  readonly kind:{tag:ImplItemKind.Fn,sig:Sig};
  readonly impl_kind:{tag:ImplItemImplKind};
  constructor(origin:ImplItemImplKind,policy:Constness){
    this.kind={tag:ImplItemKind.Fn,sig:new Sig(new Info(policy))};
    this.impl_kind={tag:origin};
  }
}
class TraitMember{
  readonly kind={tag:TraitItemKind.Fn};
  constructor(private marked:boolean){}
  hir_id(){
    const id=HirId.make_owner({local_def_index:4});
    return Object.assign(id,{get_attrs:()=>this.marked?[{tag:0 as const,v0:RustcNonConstTraitMethod}]:[]});
  }
}
type HIR=ReturnType<TyCtxt["hir_node_by_def_id"]>;
class Session implements TyCtxt{
  constructor(private node:HIR,private valid=true){}
  hir_node_by_def_id(){return this.node;}
  local_parent(id:LocalDefId){return {local_def_index:id.local_def_index-1};}
  hir_body_const_context(parent:LocalDefId){return this.valid?parent:null;}
  def_span(id:LocalDefId){return {lo:id.local_def_index,hi:id.local_def_index+1};}
  def_kind(){return this;}
  debug(pretty:boolean){return pretty?"bad":"Static";}
  impl_trait_header(){return new Info(always);}
  trait_def(){return new Info(conditional);}
  constness(id:LocalDefId){if(id.local_def_index!==3)throw Error("wrong parent");return always;}
  is_const_fn(id:DefId){return id.index>0;}
  lookup_const_stability(id:DefId){
    if(id.index===0)throw Error("lookup must be lazy");
    return id.index===1?null:{promotable:id.index>2};
  }
  fn_sig(id:DefId){
    if(id.index<3)throw Error("unexpected signature");
    return this;
  }
  skip_binder(){return this;}
  safety(){return this;}
  is_safe(){return this.valid;}
  dcx(){return this;}
  span_err(span:{lo:number},message:string){console.log(span.lo,message);}
  span_bug(span:{lo:number},message:string):never{throw Error(span.lo+" "+message);}
}
const ctor=new Input(Node.Ctor,null,null,{tag:VariantData.Tuple},null,null,null);
function test(node:HIR,valid=true){
  const c=p.constness(new Session(node,valid),{local_def_index:4});
  console.log("always" in c?String(c.always):c.tag);
}
test(ctor);
test(new Input(Node.ForeignItem,null,null,null,{kind:{tag:ForeignItemKind.Fn}},null,null));
const closure=new Input(Node.Expr,null,{kind:{tag:ExprKind.Closure as const,c:new Info(always)}},null,null,null,null);
test(closure,true);
test(closure,false);
test(new Input(Node.Item,{kind:{tag:ItemKind.Impl as const,impl_:new Info(conditional)}},null,null,null,null,null));
test(new Input(Node.Item,{kind:{tag:ItemKind.Fn as const,sig:new Sig(new Info(not))}},null,null,null,null,null));
test(new Input(Node.ImplItem,null,null,null,null,new Member(ImplItemImplKind.Trait,not),null));
test(new Input(Node.ImplItem,null,null,null,null,new Member(ImplItemImplKind.Inherent,not),null));
test(new Input(Node.ImplItem,null,null,null,null,new Member(ImplItemImplKind.Inherent,conditional),null));
test(new Input(Node.TraitItem,null,null,null,null,null,new TraitMember(true)));
test(new Input(Node.TraitItem,null,null,null,null,null,new TraitMember(false)));
try{test(new Input(Node.ForeignItem,null,null,null,{kind:{tag:ForeignItemKind.Static}},null,null));}catch(e){console.log(String(e));}
for(let index=0;index<5;index++){
  try{console.log(p.is_promotable_const_fn(new Session(ctor,index!==4),{krate:0,index}));}
  catch(e){console.log(String(e));}
}
