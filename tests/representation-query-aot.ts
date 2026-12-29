import {provide} from "../output/rustc_ty_utils/src/representability";
import {ty,DefKind,DenseBitSet,Args,Tys,Fields,type Providers,type DefId,type LocalDefId,type Ty,type GenericArg} from "../output/rustc_ty_utils/src/representability.inputs";

class Key {
  constructor(readonly local_def_index:number){}
  as_local(){return this.local_def_index<0?null:this;}
  expect_local(){if(!this.as_local())throw Error("external field");return this;}
}
class Adt {
  constructor(readonly key:Key,readonly fields:Key[]){}
  did(){return this.key;}
  variants(){return [{fields:new Fields(this.fields.map(did=>({did})))}];}
}
class Type {
  private constructor(readonly tag:number,readonly adt:Adt|null,readonly args:Args|null,readonly ty:Type|null,readonly tys:Tys|null,readonly param:{index:number}|null){}
  static param(index:number){return new Type(ty.Param,null,null,null,null,{index});}
  static adt(value:Adt,args:Arg[]){return new Type(ty.Adt,value,new Args(args),null,null,null);}
  static tuple(items:Type[]){return new Type(ty.Tuple,null,null,null,new Tys(items),null);}
  static array(item:Type){return new Type(ty.Array,null,null,item,null,null);}
  static bool(){return new Type(ty.Bool,null,null,null,null,null);}
  kind(){return this as ReturnType<Ty["kind"]>;}
}
class Arg {
  static type(t:Type){return new Arg(ty.GenericArgKind.Type,t);}
  static lifetime(){return new Arg(ty.GenericArgKind.Lifetime,null);}
  static constant(){return new Arg(ty.GenericArgKind.Const,null);}
  private constructor(readonly tag:number,readonly ty:Type|null){}
  kind(){return this as ReturnType<GenericArg["kind"]>;}
}
const arg=(t:Type)=>Arg.type(t);
const param=(index:number)=>Type.param(index);
const adtTy=(adt:Adt,args:Arg[])=>Type.adt(adt,args);
const a=new Key(1),b=new Key(2),c=new Key(3),f=new Key(4),g=new Key(5),h=new Key(6);
const local=new Adt(a,[f]),inner=new Adt(b,[g]),external=new Adt(new Key(-1),[]);
const tuple=Type.tuple([
  adtTy(inner,[arg(param(0)),arg(param(65))]),
  Type.array(adtTy(external,[
    Arg.lifetime(),arg(param(3)),arg(param(4)),Arg.constant()
  ])),
  param(42),Type.bool()
]);
class Bound {
  constructor(private readonly t:Type){}
  instantiate_identity(){return this;}
  skip_norm_wip(){return this.t;}
}
const slots:Providers&{keep:string}={keep:"🌲"};
provide(slots);
class Context{
  log="";
  active=false;
  root=tuple;
  def_kind(id:LocalDefId){
    const i=id.local_def_index;
    return {tag:i===1?DefKind.Enum:i===2?DefKind.Struct:i===3?DefKind.Union:i<7?DefKind.Field:DefKind.Fn,debug:()=>"Fn 🦀"};
  }
  adt_def(id:LocalDefId){return id===a?local:id===b?inner:new Adt(c,[h]);}
  generics_of(id:LocalDefId){return {own_params:{len:()=>id===a?66:2}};}
  type_of(id:LocalDefId|DefId){return new Bound(id===f?this.root:id===g?param(1):Type.bool());}
  params_in_repr(id:DefId):DenseBitSet<number>{
    const key=id.as_local();
    if(key!==null)return slots.params_in_repr!(this,key);
    const bits=DenseBitSet.new_empty<number>(4);
    bits.insert(2);
    return bits;
  }
  ensure_ok(){return this;}
  check_representability(id:LocalDefId){
    if(id===a&&this.active)throw Error("cycle");
    this.log+=id.local_def_index;
    if(id===a)this.active=true;
    try{slots.check_representability!(this,id);}finally{if(id===a)this.active=false;}
  }
  check_representability_adt_ty(t:Ty){
    this.log+="A";
    slots.check_representability_adt_ty!(this,t);
  }
}
const cx=new Context();
cx.check_representability(a);
cx.check_representability(c);
const result=slots.params_in_repr!(cx,a);
console.log(slots.keep,cx.log,result.contains(0),result.contains(3),result.contains(4),result.contains(42),result.contains(65));
try{cx.check_representability_adt_ty(param(0));}catch(e){console.log(String(e));}
try{cx.check_representability(new Key(7));}catch(e){console.log(String(e));}
cx.root=adtTy(local,[]);
try{cx.check_representability(a);}catch(e){console.log(String(e),cx.active);}
