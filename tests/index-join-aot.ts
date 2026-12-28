import {collect} from "../output/rustc_metadata/src/eii";
import type {TyCtxt,HasAttrs,LocalDefId,DefId,EiiDecl,EiiImpl,EiiImplResolution} from "../output/rustc_metadata/src/@eii";
import {CopiedRows,Key,Pair,IdIndexMap} from "../src/collection-id-index";
type Attr=ReturnType<HasAttrs["get_attrs"]>[number];
class Id implements HasAttrs {
  constructor(readonly index:number,readonly attrs:Attr[],readonly krate=0){}
  get local_def_index(){return this.index;}
  get_attrs(){return this.attrs;}
  as_local(){return this.krate===0?{local_def_index:this.index}:null;}
  into(){if(this.krate!==0)throw Error();return new Key(0,this.index);}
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

  impl_unsafe_span=null;
  constructor(private ref:EiiImplResolution,readonly is_default=false){}
  get resolution(){return this.ref;}
}
function decl(foreign_item:DefId,name:string):Attr{
  return new Parsed(new D(new Decl(foreign_item,{span,name})));
}
function imp(resolution:EiiImplResolution,d=false):Attr{
  return new Parsed(new I(new Impl(resolution,d)));
}
class Resolution<K extends "Macro"|"Known">{
  constructor(readonly tag:K,readonly id:Id){}
}
class Failure{readonly tag="Error" as const; constructor(readonly error:number){}}
const first=new Id(1,[],1),second=new Id(1,[]);
class Context implements TyCtxt<void>{
  constructor(readonly rows:Id[]){}
  hir_crate_items(){return this;}
  eiis(){return new CopiedRows<LocalDefId>(this.rows);}
  DEF_ID_DEBUG(id:DefId){if(!("krate" in id)||!("index" in id))throw Error();return "DefId("+id.krate+":"+id.index+")";}
  dcx(){return this;}
  span_delayed_bug(where:typeof span,message:string){console.log(where.lo,message);}
}
import {CopySlice} from "../src/collection-chain";
import {CrateType} from "../output/rustc_structures/src/crate_type";
import {onTrace} from "../src/flow";
import {check_externally_implementable_items} from "../output/rustc_passes/src/eii";
import type {Diagnostic,TyCtxt as Check} from "../output/rustc_passes/src/@eii";
const other=new Id(2,[]),third=new Id(3,[]);
const local=collect(new Context([
  new Id(11,[imp(new Resolution("Macro",new Id(21,[decl(first,"外部🦀")],1)))]),
  new Id(12,[imp(new Resolution("Known",second),true)]),
  new Id(13,[{tag:1},{tag:2},{tag:0,v0:5}]),
  new Id(14,[decl(second,"區域")]),
  new Id(15,[decl(other,"缺少")]),
  new Id(16,[decl(third,"重複")]),
  new Id(17,[imp(new Resolution("Known",third),true)]),
  new Id(18,[imp(new Resolution("Known",third),true)]),
  new Id(19,[imp(new Failure(1))]),
]),undefined);
function foreign(krate:number){
  const map:ReturnType<typeof collect>=IdIndexMap.default();
  const impls=IdIndexMap.default<DefId,EiiImpl>();
  impls.insert(new Key(krate,11),new Impl(new Resolution("Macro",new Id(21,[decl(first,"外部🦀")],1))));
  const item=new Decl(first,{name:"外部🦀",span});
  map.entry(first).or_insert(new Pair<EiiDecl,typeof impls>(item,impls));
  return map;
}
const one=foreign(1),two=foreign(2),three=foreign(3);
class C implements Check<void>{
  readonly diagnostics:Check<void>["diagnostics"]={
    DuplicateEiiImpls:{
      diag: "multiple implementations of `#[{$name}]`",
      first_span: "first implemented here in crate `{$first_crate}`",
      second_span: "also implemented here in crate `{$second_crate}`",
      additional_crates: "in addition to these two, { $num_additional_crates ->\n        [one] another implementation was found in crate {$additional_crate_names}\n        *[other] more implementations were also found in the following crates: {$additional_crate_names}\n    }",
      help: "an \"externally implementable item\" can only have a single implementation in the final artifact. When multiple implementations are found, also in different crates, they conflict",
    },
    EiiWithoutImpl:{
      diag: "`#[{$name}]` {$kind} required, but not found",
      span: "expected because `#[{$name}]` was declared here in crate `{$decl_crate_name}`",
      help: "expected at least one implementation in crate `{$current_crate_name}` or any of its dependencies",
    },
  };
  constructor(private kind:CrateType,private numbers:number[]){}
  dcx(){return this;}
  crate_types(){return [this.kind];}
  crates(){return new CopySlice(this.numbers);}
  externally_implementable_items(n:number){return n===0?local:n===1?one:n===2?two:three;}
  defId(id:DefId){return new Id(id.index,[],id.krate);}
  def_span(id:DefId){return new Bytes(id.krate,id.index);}
  def_ident_span(d:DefId){return this;}
  unwrap(){return span;}
  crate_name(n:number){return "c"+String(n);}
  def_kind(d:DefId){return this;}
  descr(d:DefId){return "function";}
  span_delayed_bug(s:Bytes,msg:string){console.log(s.lo,msg);}
  emit_err(d:Diagnostic){
    if("kind" in d)console.log(d.template.diag.replace("{$name}",d.name).replace("{$kind}",d.kind));
    else console.log(d.template.diag.replace("{$name}",d.name),d.first_crate,d.second_crate,d.num_additional_crates,d.additional_crate_names);
  }
}
const stop=onTrace(e=>console.log(JSON.stringify(e.value)));
check_externally_implementable_items(new C(CrateType.Executable,[1,2,3]));
check_externally_implementable_items(new C(CrateType.Rlib,[]));
stop();
