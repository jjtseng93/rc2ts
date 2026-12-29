import {bind,print,read} from "./choice-head";
import {dropInputs} from "./drop-query-inputs";
import {sections,distinct} from "./expansion-bridge";
import {verifyEvent} from "./linked-schema";
import {stringToken} from "./record-code";
import type {Row} from "./item-syntax";
import {visitorSource} from "./visitor-source";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {sameImports} from "./use-groups";

export function dropQueries(tokens:Row,source:ReturnType<typeof sections>,get:()=>RecordIndex){
  const {imports,items}=source;
  if(items.length!==4)return;
  const [register,query,adt,filter]=items;
  const key=bind(register.body,"pub(crate) fn @provide(@p:&mut Providers){*@p=Providers{@field,@adt,..*@p};}");
  if(!key)return;
  const a=read(query.body,`fn @field<'@t>(
    @cx:TyCtxt<'@t>,@input:CanonicalDropckOutlivesGoal<'@t>,
  )->Result<&'@t Canonical<'@t,QueryResponse<'@t,DropckOutlivesResult<'@t>>>,NoSolution>{
    debug!(@@message0,@input);
    @cx.infer_ctxt().enter_canonical_trait_query(&@input,|@ocx,@goal|{
        compute_dropck_outlives_inner(@ocx,@goal,DUMMY_SP)
    })
  }`,key);
  const b=read(adt.body,`pub(crate) fn @adt(@cx:TyCtxt<'_>,@id:DefId)->&DropckConstraint<'_>{
    let @def=@cx.adt_def(@id);
    let @span=@cx.def_span(@id);
    let @env=ty::TypingEnv::non_body_analysis(@cx,@id);
    debug!(@@message1,@def);
    if @def.is_manually_drop(){
        bug!(@@reason);
    }else if @def.is_phantom_data(){
        let @args=GenericArgs::identity_for_item(@cx,@id);
        assert_eq!(@args.len(),1);
        let @phantom=DropckConstraint{
            outlives:vec![],dtorck_types:vec![@args.type_at(0)],overflows:vec![],
        };
        debug!(@@message2,@def,@phantom);
        return @cx.arena.alloc(@phantom);
    }
    let mut @result=DropckConstraint::empty();
    for @field in @def.all_fields(){
        let @fty=@cx.type_of(@field.did).instantiate_identity().skip_norm_wip();
        dtorck_constraint_for_ty_inner(@cx,@env,@span,0,@fty,&mut @result);
    }
    @result.outlives.extend(@cx.destructor_constraints(@def));
    @dedup(&mut @result);
    debug!(@@message3,@def,@result);
    @cx.arena.alloc(@result)
  }`,{adt:key.adt});
  const c=read(filter.body,`fn @dedup(@c:&mut DropckConstraint<'_>){
    let mut @out=FxHashSet::default();
    let mut @types=FxHashSet::default();
    @c.outlives.retain(|&@v| @out.replace(@v).is_none());
    @c.dtorck_types.retain(|&@ty| @types.replace(@ty).is_none());
  }`,{dedup:b.dedup});
  need(sameImports(imports,`use rustc_data_structures::fx::FxHashSet;
use rustc_infer::infer::TyCtxtInferExt;
use rustc_infer::infer::canonical::{Canonical, QueryResponse};
use rustc_middle::query::Providers;
use rustc_middle::traits::query::{DropckConstraint, DropckOutlivesResult};
use rustc_middle::ty::{self, GenericArgs, TyCtxt};
use rustc_span::def_id::DefId;
use rustc_span::{DUMMY_SP, bug};
use rustc_trait_selection::infer::InferCtxtBuilderExt;
use rustc_trait_selection::traits::query::dropck_outlives::{
    compute_dropck_outlives_inner, dtorck_constraint_for_ty_inner,
};
use rustc_trait_selection::traits::query::{CanonicalDropckOutlivesGoal, NoSolution};
use tracing::debug;`),"drop provider imports");
  distinct([key.provide[0],key.field[0],key.adt[0],b.dedup[0]]);
  distinct([key.p[0],key.field[0],key.adt[0]]);
  distinct(["debug","DUMMY_SP","compute_dropck_outlives_inner",a.cx[0],a.input[0],a.ocx[0],a.goal[0]]);
  const locals=["ty","GenericArgs","dtorck_constraint_for_ty_inner","debug","bug","assert_eq","DropckConstraint",
    ...["cx","id","def","span","env","dedup"].map(k=>b[k][0])];
  distinct([...locals,b.args[0],b.phantom[0]]);
  distinct([...locals,b.result[0],b.field[0],b.fty[0]]);
  distinct(["FxHashSet",c.c[0],c.out[0],c.types[0]]);
  need(c.v[0]!==c.out[0]&&c.ty[0]!==c.types[0],"hash set shadowed by retained item");
  const ctx=get(),reason=stringToken(b.reason[0]);
  need(reason!==undefined&&!/[{}]/.test(reason),"literal internal error");
  const logs=[[a.input],[b.def],[b.def,b.phantom],[b.def,b.result]].map((args,i)=>{
    const msg=(i?b:a)["message"+i],text=stringToken(msg[0]);
    need(text!==undefined&&text.split(/\{:#?\?\}/).length===args.length+1,"dtorck trace");
    verifyEvent(ctx.scope,"debug",[...msg,...args.flatMap(v=>[",",...v])]);
    return JSON.stringify(text);
  });
  const p=dropInputs(ctx,key.field[0],key.adt[0]);
  const one=print(a,`function @field<@t>(
    @cx:TyCtxt<@t>,
    @input:CanonicalDropckOutlivesGoal<@t>,
):Result<Canonical<@t,QueryResponse<@t,DropckOutlivesResult<@t>>>,NoSolution>{
    debug(#0)?.(@input);
    return @cx.infer_ctxt().enter_canonical_trait_query(@input,(@ocx,@goal)=>{
        return compute_dropck_outlives_inner(@ocx,@goal,DUMMY_SP)
    })
}`);
  const two=print(b,`export function @adt<tcx>(@cx:TyCtxt<tcx>,@id:DefId):DropckConstraint<tcx>{
    let @def=@cx.adt_def(@id);
    let @span=@cx.def_span(@id);
    const {ty,GenericArgs,dtorck_constraint_for_ty_inner}=@cx;
    let @env=ty.TypingEnv.non_body_analysis(@cx,@id);
    debug(#1)?.(@def);
    if(@def.is_manually_drop()){
        bug(#4);
    }else if(@def.is_phantom_data()){
#comments        let @args=GenericArgs.identity_for_item(@cx,@id);
        assert_eq(@args.len(),1);
        let @phantom=DropckConstraint.empty<tcx>();
        @phantom.dtorck_types.push(@args.type_at(0));
        debug(#2)?.([@def,@phantom]);
        return @cx.arena.alloc(@phantom);
    }
    let @result=DropckConstraint.empty<tcx>();
    for(let @field of @def.all_fields()){
        let @fty=@cx.type_of(@field.did).instantiate_identity().skip_norm_wip();
        dtorck_constraint_for_ty_inner(@cx,@env,@span,0,@fty,@result);
    }
    @result.outlives.extend(@cx.destructor_constraints(@def));
    @dedup(@result);
    debug(#3)?.([@def,@result]);
    return @cx.arena.alloc(@result)
}`);
  const retain=(path:string,set:string,val:string)=>print(c,`    @c.${path}.retain(@${val}=>{
        if(@${set}.has(@${val}))return false;
        @${set}.add(@${val});
        return true;
    });`);
  const three=print(c,`function @dedup<tcx>(@c:DropckConstraint<tcx>){
    let @out=new FxHashSet<ty.GenericArg<tcx>>();
    let @types=new FxHashSet<ty.Ty<tcx>>();`)+"\n"+
    retain("outlives","out","v")+"\n"+retain("dtorck_types","types","ty")+"\n}";
  const messages=[...logs,JSON.stringify(reason)];
  const useText=(code:string)=>code.replace(/#([0-4])/g,(_,n)=>messages[Number(n)]);
  const {notes}=visitorSource(tokens,()=>({a:{}}));
  return [notes(0,"use")+`import {FxHashSet,assert_eq,Result,DUMMY_SP,bug,debug} from "${p.input}";
import {TyCtxtInferExt} from "${p.build}";
import {Canonical,QueryResponse} from "${p.can}";
import {Providers} from "${p.providers}";
import {DropckConstraint,DropckOutlivesResult} from "${p.constraints}";
import {ty,GenericArgs,TyCtxt} from "${p.context}";
import {DefId} from "${p.id}";
import {InferCtxtBuilderExt} from "${p.ext}";
import {compute_dropck_outlives_inner} from "${p.body}";
import {CanonicalDropckOutlivesGoal,NoSolution} from "${p.goal}";`,"",
    notes(0,"fn",key.provide[0])+print(key,`export function @provide<T>(@p:Providers<T>){
    @p.@field=@field;
    @p.@adt=@adt;
}`),"",
    notes(0,"fn",key.field[0])+useText(one),"",
    notes(0,"fn",key.adt[0])+useText(two).replace("#comments",()=>notes(8,"let",b.args[0])),"",
    notes(0,"fn",b.dedup[0])+three,notes(0)].join("\n");
}
