import {collect} from "../output/rustc_metadata/src/eii";
import type {TyCtxt,HasAttrs,LocalDefId,DefId,EiiDecl,EiiImpl,EiiImplResolution} from "../output/rustc_metadata/src/@eii";
import {CopiedRows,Key} from "../src/collection-id-index";
type Attr=ReturnType<HasAttrs["get_attrs"]>[number];
class Id implements HasAttrs {
  constructor(readonly index:number,readonly attrs:Attr[],readonly krate=0){}
  get local_def_index(){return this.index;}
  get_attrs(){return this.attrs;}
  into(){return new Key(this.krate,this.index);}
}
class Bytes{constructor(readonly lo:number,readonly hi:number){}}
const span=new Bytes(6,10);
class Parsed<K>{
  readonly tag=0 as const;
  constructor(readonly v0:K){}
}
class D{
  readonly tag=22 as const;
  constructor(readonly v0:EiiDecl){}
}
class I{
  readonly tag=23 as const;
  constructor(readonly v0:EiiImpl){}
}
class Decl implements EiiDecl{
  impl_unsafe=false;
  constructor(private item:DefId,private symbol:{span:Bytes,name:string}){}
  get foreign_item(){return this.item;}
  get name(){return this.symbol;}
}
class Impl implements EiiImpl{
  get span(){return span;}
  inner_span=span;
  is_default=false;
  impl_unsafe_span=null;
  constructor(private ref:EiiImplResolution){}
  get resolution(){return this.ref;}
}
function decl(foreign_item:DefId,name:string):Attr{
  return new Parsed(new D(new Decl(foreign_item,{span,name})));
}
function imp(resolution:EiiImplResolution):Attr{
  return new Parsed(new I(new Impl(resolution)));
}
class Macro {
  readonly tag="Macro" as const;
  constructor(private value:Id){}
  get id(){return this.value;}
}
class Known {
  readonly tag="Known" as const;
  constructor(private value:DefId){}
  get id(){return this.value;}
}
const first=new Id(1,[]),second=new Id(1,[],2);
class Context implements TyCtxt<void>{
  constructor(readonly rows:Id[]){}
  hir_crate_items(){return this;}
  eiis(){return new CopiedRows<LocalDefId>(this.rows);}
  DEF_ID_DEBUG(id:DefId){if(!("krate" in id)||!("index" in id))throw Error();return "DefId("+id.krate+":"+id.index+")";}
  dcx(){return this;}
  span_delayed_bug(where:typeof span,message:string){console.log(where.lo,message);}
}
const ids=[
  new Id(11,[imp(new Known(new Id(1,[])))]),
  new Id(12,[imp(new Macro(new Id(21,[decl(second,"外部🦀")],3)))]),
  new Id(13,[{tag:1},{tag:2},{tag:0,v0:5},decl(first,"區域"),decl(second,"忽略")]),
  new Id(14,[imp(new Macro(new Id(22,[])))]),
  new Id(15,[imp({tag:"Error",error:1})]),
  new Id(16,[imp(new Known(first))]),
];
const result=collect(new Context(ids),undefined);
for(const {id:k,value:pair} of result.iter()){
  const d=pair.first,impls=pair.second;console.log(k.krate,k.index,d.name.name,impls.len());
  console.log(impls.get(new Key(0,11))!==null,impls.get(new Key(0,12))!==null,impls.get(new Key(0,16))!==null);
}
try{collect(new Context([ids[0]]),undefined);}catch(e){console.log(String(e));}
