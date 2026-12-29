import {read} from "./choice-head";
import {componentBindings} from "./component-bindings";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {sliceSelections} from "./slice-selections";
import {visitorSource} from "./visitor-source";

// Recursive query traversal over interned types. Preserve the insertion
// before recursion, and leave duplicate removal to the outer collector.
function grammar(items:Row){
  return {a:read(items,`fn @true_significant_drop_ty<'tcx>(
    tcx: TyCtxt<'tcx>,
    ty: Ty<'tcx>,
) -> Option<SmallVec<[Ty<'tcx>; 2]>> {
    if let ty::Adt(def, args) = ty.kind() {
        let mut did = def.did();
        let mut @name_rev = vec![];
        loop {
            let key = tcx.def_key(did);
            match key.disambiguated_data.data {
                rustc_hir::definitions::DefPathData::CrateRoot => {
                    @name_rev.push(tcx.crate_name(did.krate));
                }
                rustc_hir::definitions::DefPathData::TypeNs(symbol) => {
                    @name_rev.push(symbol);
                }
                _ => return None,
            }
            if let Some(parent) = key.parent {
                did = DefId { krate: did.krate, index: parent };
            } else {
                break;
            }
        }
        let @name_str: Vec<_> = @name_rev.iter().rev().map(|x| x.as_str()).collect();
        debug!(?@name_str);
        match @name_str[..] @@patterns
    } else {
        None
    }
}
#[instrument(level = "trace", skip(tcx, typing_env))]
pub fn @extract_component_raw<'tcx>(
    tcx: TyCtxt<'tcx>,
    typing_env: ty::TypingEnv<'tcx>,
    ty: Ty<'tcx>,
    ty_seen: &mut UnordSet<Ty<'tcx>>,
) -> SmallVec<[Ty<'tcx>; 4]> {
    let ty = tcx.try_normalize_erasing_regions(typing_env, Unnormalized::new_wip(ty)).unwrap_or(ty);
    let tys = tcx.list_significant_drop_tys(typing_env.as_query_input(ty));
    debug!(?ty, "components");
    let mut @out_tys = smallvec![];
    for ty in tys {
        if let Some(tys) = @true_significant_drop_ty(tcx, ty) {
            for ty in tys {
                if ty_seen.insert(ty) {
                    @out_tys.extend(@extract_component_raw(tcx, typing_env, ty, ty_seen));
                }
            }
        } else {
            if ty_seen.insert(ty) {
                @out_tys.push(ty);
            }
        }
    }
    @out_tys
}
#[instrument(level = "trace", skip(tcx, typing_env))]
pub fn @extract_component_with_significant_dtor<'tcx>(
    tcx: TyCtxt<'tcx>,
    typing_env: ty::TypingEnv<'tcx>,
    ty: Ty<'tcx>,
) -> SmallVec<[Ty<'tcx>; 4]> {
    let mut tys = @extract_component_raw(tcx, typing_env, ty, &mut Default::default());
    let mut @deduplicate = FxHashSet::default();
    tys.retain(|oty| @deduplicate.insert(*oty));
    tys.into_iter().collect()
}
#[instrument(level = "trace", skip(tcx))]
pub fn @ty_dtor_span<'tcx>(tcx: TyCtxt<'tcx>, ty: Ty<'tcx>) -> Option<Span> {
    match ty.kind() {
        ty::Bool
        | ty::Char
        | ty::Int(_)
        | ty::Uint(_)
        | ty::Float(_)
        | ty::Error(_)
        | ty::Str
        | ty::Never
        | ty::RawPtr(_, _)
        | ty::Ref(_, _, _)
        | ty::FnPtr(_, _)
        | ty::Tuple(_)
        | ty::Dynamic(_, _)
        | ty::Alias(_, _)
        | ty::Bound(_, _)
        | ty::Pat(_, _)
        | ty::Placeholder(_)
        | ty::Infer(_)
        | ty::Slice(_)
        | ty::Array(_, _)
        | ty::UnsafeBinder(_) => None,
        ty::Adt(@adt_def, _) => {
            if let Some(dtor) = tcx.adt_destructor(@adt_def.did()) {
                Some(tcx.def_span(tcx.parent(dtor.did)))
            } else {
                Some(tcx.def_span(@adt_def.did()))
            }
        }
        ty::Coroutine(did, _)
        | ty::CoroutineWitness(did, _)
        | ty::CoroutineClosure(did, _)
        | ty::Closure(did, _)
        | ty::FnDef(did, _)
        | ty::Foreign(did) => Some(tcx.def_span(did)),
        ty::Param(_) => None,
        ty::View(..) => unimplemented!(),
    }
}
`)};
}

export function componentQueries(tokens:Row,index?:(()=>RecordIndex)){
  if(!index||!["list_significant_drop_tys","try_normalize_erasing_regions","adt_destructor","def_key"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar);
  distinct([...Object.entries(a).filter(([k])=>k!=="patterns").map(([,v])=>v[0]),
    "k","t","ty","ty_","tcx","x","arg","args","is","debug","instrument","ty_seen","typing_env","did","data","parent","dtor",
    "def","key","Some","None","Ty","TyCtxt","SmallVec","smallvec","Span","DefId","Unnormalized","FxHashSet","UnordSet","Option","tys"]);
  const api=componentBindings(index(),d,[a.extract_component_raw[0],a.extract_component_with_significant_dtor[0],a.ty_dtor_span[0]]);
  const header=notes(0,"use"),helper=notes(0,"fn","true_significant_drop_ty");
  const arms=sliceSelections(a.patterns,notes);
  return header+emit`import {Some,None,Option,FxHashSet,UnordSet,DefId,Span,SmallVec,smallvec,debug,instrument,Ty,TyCtxt,Unnormalized} from "${api}";
import * as ty from "${api}";
${helper}function @true_significant_drop_ty<tcx>(tcx:TyCtxt<tcx>,t:Ty<tcx>):Option<SmallVec<Ty<tcx>,2>>{
    let k=t.kind();
    if(k.tag===ty.Adt){
        let {def,args}=k;
        let did=def.did();
        let @name_rev=ty.vec();
        for(;;){
            let key=tcx.def_key(did);
            let data=key.disambiguated_data.data;
            switch(data.tag){
                case ty.CrateRoot: @name_rev.push(tcx.crate_name(did.krate));break;
                case ty.TypeNs:@name_rev.push(data.symbol);break;
                default:return None;
            }
            let parent=key.parent;
            if(parent!==None){
                did={krate:did.krate,index:parent};
            }else{
                break;
            }
        }
        let @name_str=@name_rev.iter().rev().map(x=>x.as_str()).collect();
        debug("")?.(@name_str);
        let is=ty.matches(@name_str);
${arms}
    }else {
        return None;
    }
}
${notes(0,"fn","extract_component_raw")}export function @extract_component_raw<tcx>(tcx:TyCtxt<tcx>,typing_env:ty.TypingEnv<tcx>,ty_:Ty<tcx>,ty_seen:UnordSet<Ty<tcx>>):SmallVec<Ty<tcx>,4>{
    let x=instrument(0,ty_,ty_seen);
    try{
    ${notes(4,"try_normalize_erasing_regions")}    let t=tcx.try_normalize_erasing_regions(typing_env,Unnormalized.new_wip(ty_)).unwrap_or(ty_);
        let tys=tcx.list_significant_drop_tys(ty.TypingEnv.as_query_input(typing_env,t));
        debug("components")?.(t);
        let @out_tys=smallvec<Ty<tcx>,4>();
        for(let ty of tys){
            let tys=@true_significant_drop_ty(tcx,ty);
            if(tys!==None){
    ${notes(12,"for","ty","in","tys","{")}           for(let ty of tys.rows){
                   if(ty_seen.insert(ty)){
                      @out_tys.extend(@extract_component_raw(tcx,typing_env,ty,ty_seen));
                   }
               }
            }else{
               if(ty_seen.insert(ty)){
                  @out_tys.push(ty);
               }
            }
        }
        return @out_tys;
    }finally{x()}
}
${notes(0,"fn","extract_component_with_significant_dtor")}export function @extract_component_with_significant_dtor<tcx>(tcx:TyCtxt<tcx>,typing_env:ty.TypingEnv<tcx>,ty:Ty<tcx>):SmallVec<Ty<tcx>,4>{
    let x=instrument(1,ty);
    try{
        let tys=@extract_component_raw(tcx,typing_env,ty,UnordSet.default());
        let @deduplicate=FxHashSet.default<Ty<tcx>>();
        tys.retain(oty=>@deduplicate.insert(oty));
        return tys.into_iter().collect();
    }finally{x()}
}
${notes(0,"fn","ty_dtor_span")}export function @ty_dtor_span<tcx>(tcx:TyCtxt<tcx>,t:Ty<tcx>):Option<Span>{
    let x=instrument(2,t);
    try{
        let k=t.kind();
        switch(k.tag){
            case ty.Bool:
            case ty.Char:
            case ty.Int:
            case ty.Uint:
            case ty.Float:
            case ty.Error:
            case ty.Str:
            case ty.Never:
            case ty.RawPtr:
            case ty.Ref:
            case ty.FnPtr:
            case ty.Tuple:
            case ty.Dynamic:
            case ty.Alias:
            case ty.Bound:
            case ty.Pat:
            case ty.Placeholder:
            case ty.Infer:
            case ty.Slice:
            case ty.Array:
            case ty.UnsafeBinder:return None;
            case ty.Adt:{
                let @adt_def=k.def;
                let dtor=tcx.adt_destructor(@adt_def.did());
                if(dtor){
                    return Some(tcx.def_span(tcx.parent(dtor.did)));
                }else{
                    return Some(tcx.def_span(@adt_def.did()));
                }
            }
            case ty.Coroutine:
            case ty.CoroutineWitness:
            case ty.CoroutineClosure:
            case ty.Closure:
            case ty.FnDef:
            case ty.Foreign:return Some(tcx.def_span(k.did));
            case ty.Param:return None;
    ${notes(8,"ty","::","View")}        case ty.View:return ty.unimplemented();
        }
    }finally{x()}
}`+"\n"+notes(0);
}
