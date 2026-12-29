import type {DefId as Id} from "types/rustc_span/def_id";
import {CheckMutRestriction} from "../output/rustc_mir_transform/src/check_mut_restriction";
import {CtorOf,DefKind,TyKind,ty,type AdtDef,type Body,type Diagnostic,type Place,type TyCtxt,type TypeKind} from "../output/rustc_mir_transform/src/check_mut_restriction.api";
import {with_crate_prefix,with_no_trimmed_paths,type DefId} from "../output/rustc_middle/src/ty/mod.flags";
import {SourceInfo,type Span,type Local,type PlaceElem,type Ty} from "../output/rustc_middle/src/mir/mod.walk";
import type {GenericArgs} from "types/rustc_middle/ty/generic_args";
import type {ConstValue} from "types/rustc_middle/mir";
import type {FieldIdx,VariantIdx} from "types/rustc_abi";
import type {Symbol} from "types/rustc_span";
import {OwnedVec} from "../src/collections";

type T=1;
const span=(lo:number)=>({lo} as Span&{lo:number});
const name=(str:string):Symbol=>str;
const info=(lo:number)=>SourceInfo.outermost(span(lo));
const foreign={} as Id;
function id(index:number){
  return {krate:{id:index,as_mod_id():Id{return foreign;}}} as DefId;
}
const here=id(0),parent=id(0),child=id(0),ctor=id(0),variant=id(0),outer=id(0);
const r=ty.RestrictionKind;
export const unrestricted=r.Unrestricted,restricted=r.Restricted(child,span(90)),external=r.Restricted(id(1),span(91));
const record={name:name("顏色"),fields:[
  {name:name("紅"),mut_restriction:r.Restricted(parent,span(80))},
  {name:name("藍"),mut_restriction:restricted},
  {name:name("綠"),mut_restriction:unrestricted},
]};
class FieldAdt implements AdtDef{
  is_enum(){return true;}
  variant(i:VariantIdx){if(i!==0)throw Error("index");return record;}
  variant_descr(){return "variant";}
  variants(){return [record];}
  non_enum_variant(){return record;}
  variant_with_ctor_id(d:Id){if(d!==ctor)throw Error("constructor");return record;}
}
const model=new FieldAdt();
const seen:Diagnostic[]=[];
class FieldCx implements TyCtxt<T>{
  parent(id:Id){if(id===ctor)return variant;if(id===variant)return outer;throw Error("parent");}
  adt_def(d:Id){if(d!==outer)throw Error("ADT");return model;}
  dcx(){return {emit_err(d:Diagnostic){seen.push(d);}};}
  def_kind(d:Id):ReturnType<TyCtxt<T>["def_kind"]>{if(d!==ctor)throw Error("ctor");return {tag:DefKind.Ctor,Ctor:[CtorOf.Variant,{}]};}
  is_descendant_of(d:Id,a:Id){return d===a||d===child&&a===parent;}
  def_path_str(d:Id){
    if(d===foreign)return "other";
    if(!with_crate_prefix()||!with_no_trimmed_paths())throw Error("missing flags");
    if(d!==child)throw Error("scope");
    return "crate::色彩🎨";
  }
}
export const cx=new FieldCx();
class FunctionTy {
    kind():TypeKind{return {tag:TyKind.FnDef,FnDef:[ctor,{}]};}
}
class StructTy {
    kind():TypeKind{return {tag:TyKind.Adt,Adt:[model,{}]};}
}
const adt=new StructTy() as StructTy&Ty<T>;
const fn=new FunctionTy() as FunctionTy&Ty<T>;
const c={tag:"Val" as const,data:[{} as ConstValue,fn] as [ConstValue,Ty<T>],ty(){return fn;}};
const local=0 as Local,i=0 as VariantIdx,j=1 as FieldIdx;
class BaseTy {readonly ty=adt;readonly variant_index=i;}
class FieldRoot{
  readonly local=local;
  constructor(readonly projection:PlaceElem<T>[]){}
  ty(body:Body<1>,tcx:TyCtxt<1>){if(!body.source||tcx!==cx)throw Error("bad ctx");return new BaseTy();}
}
class FieldPlace implements Place<T>{
  readonly local=local;
  constructor(readonly projection:PlaceElem<T>[]){}
  iter_projections(){
    const projection=this.projection;
    const out:[FieldRoot,PlaceElem<T>][]=[];
    for(let index=0;index<projection.length;index++){
      out.push([new FieldRoot(projection.slice(0,index)),projection[index]]);
    }
    return out;
  }
}
const lhs=new FieldPlace([{kind:"Field",Field:[j,adt]},{kind:"Index",Index:local}]);
const plain=new FieldPlace([]);
type Statement=Body<T>["basic_blocks"][number]["statements"][number];
function assign(lo:number,place:Place<T>,field:FieldIdx|null):Statement{
  return {source_info:info(lo),debuginfos:[],kind:{kind:"Assign",Assign:{lhs:place,rvalue:{kind:"Aggregate",Aggregate:[
    {kind:"Adt",Adt:[outer,i,{} as GenericArgs<T>,null,field]},
    [{tag:"Constant",payload:{span:span(lo+1),user_ty:null,const_:c}},{tag:"Copy",payload:lhs}],
  ]}}}};
}

class Instance{
    constructor(readonly allowed:boolean){}
    def_id(){return this.allowed?child:here;}
}
class Exit { readonly source_info=info(70); readonly kind={tag:"Return" as const}; }
class Entry {
  statements=[assign(10,lhs,null),assign(20,plain,j),assign(30,plain,2 as FieldIdx)];
  after_last_stmt_debuginfos=[];
  terminator=new Exit();
}
class CheckedBody implements Body<T>{
    span=span(0);
    tainted_by_errors:object|null;
    source:{instance:Instance};
    coroutine=null;
    required_consts=null;
    user_type_annotations=[{span:span(5),inferred_ty:adt}];
    var_debug_info=OwnedVec.new<never>();
    source_scopes=[{span:span(1),parent_scope:null,inlined:null,inlined_parent_scope:null}];
    local_decls=[{ty:adt,user_ty:null,source_info:info(1)}];
    basic_blocks:Body<T>["basic_blocks"]=[new Entry()];
    constructor(tainted:boolean,allowed:boolean){
        this.tainted_by_errors=tainted?{}:null;
        this.source={instance:new Instance(allowed)};
    }
}
export function run(tainted=false,allowed=false){
  seen.length=0;
  const body=new CheckedBody(tainted,allowed);
  new CheckMutRestriction<T>().run_lint(cx,body);
  return seen;
}
export function report(){
  const out:string[]=[];
  for(const d of run()){
    const s="mut_span" in d?d.mut_span:d.construction_span;
    if(!("lo" in s))throw Error("missing span");
    out.push(String((s as Span&{lo:number}).lo)+":"+d.restriction_path);
  }
  return out.join(",");
}
if(import.meta.main)console.log(report(),run(true).length,run(false,true).length);
