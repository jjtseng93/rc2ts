import {read} from "./choice-head";
import {sections,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {sameImports} from "./use-groups";
import {visitorSource} from "./visitor-source";
import {witnessInputs} from "./witness-inputs";

// The source type namespace and the closure binding ty coexist in Rust.
// Keep both names visible in TS, including inside the region fold.
export function witnessQueries(tokens:Row,get:()=>RecordIndex,checked:boolean){
  const {imports,items}=sections(tokens);
  if(items.length!==2||!sameImports(imports,`use rustc_infer::infer::TyCtxtInferExt;
use rustc_infer::infer::canonical::QueryRegionConstraint;
use rustc_infer::infer::canonical::query_response::make_query_region_constraints;
use rustc_infer::traits::{Obligation, ObligationCause};
use rustc_middle::ty::{self, Ty, TyCtxt, TypeVisitableExt, fold_regions};
use rustc_span::def_id::DefId;
use rustc_trait_selection::traits::{ObligationCtxt, with_replaced_escaping_bound_vars};`))return;
  const {a,notes,emit}=visitorSource(tokens,body=>({a:read(body,`pub(crate) fn @coroutine_hidden_types<'@l>(
    @tcx: TyCtxt<'@l>,
    @def_id: DefId,
) -> ty::EarlyBinder<'@l, ty::Binder<'@l, ty::CoroutineWitnessTypes<TyCtxt<'@l>>>> {
    let @coroutine_layout = @tcx.mir_coroutine_witnesses(@def_id);
    let mut @vars = vec![];
    let @bound_tys = @tcx.mk_type_list_from_iter(
        @coroutine_layout
            .as_ref()
            .map_or_else(|| [].iter(), |@row| @row.field_tys.iter())
            .filter(|@field| !@field.ignore_for_traits)
            .map(|@decl| {
                let @temp = fold_regions(@tcx, @decl.ty, |@re, @debruijn| {
                    assert_eq!(@re, @tcx.lifetimes.re_erased);
                    let var = ty::BoundVar::from_usize(@vars.len());
                    @vars.push(ty::BoundVariableKind::Region(ty::BoundRegionKind::Anon));
                    ty::Region::new_bound(
                        @tcx,
                        @debruijn,
                        ty::BoundRegion { var, kind: ty::BoundRegionKind::Anon },
                    )
                });
                @temp
            }),
    );
    let assumptions = @compute_assumptions(@tcx, @def_id, @bound_tys);
    ty::EarlyBinder::bind(
        @tcx,
        ty::Binder::bind_with_vars(
            ty::CoroutineWitnessTypes { types: @bound_tys, assumptions },
            @tcx.mk_bound_variable_kinds(&@vars),
        ),
    )
}


fn @compute_assumptions<'@innerLifetime>(
    @innerTcx: TyCtxt<'@innerLifetime>,
    @innerDef: DefId,
    @typesList: &'@innerLifetime ty::List<Ty<'@innerLifetime>>,
) -> &'@innerLifetime ty::List<ty::ArgOutlivesClause<'@innerLifetime>> {
    if !@innerTcx.sess.opts.unstable_opts.higher_ranked_assumptions {
        return &ty::List::empty();
    }
    let @infcx = @innerTcx
        .infer_ctxt()
        .build(ty::TypingMode::Typeck { defining_opaque_types_and_generators: ty::List::empty() });
    with_replaced_escaping_bound_vars(&@infcx, &mut vec![None], @typesList, |@replaced| {
        let @param_env = @innerTcx.param_env(@innerDef);
        let @ocx = ObligationCtxt::new(&@infcx);
        @ocx.register_obligations(@replaced.iter().map(|@item| {
            Obligation::new(
                @innerTcx,
                ObligationCause::dummy(),
                @param_env,
                ty::ClauseKind::WellFormed(@item.into()),
            )
        }));
        let @_errors = @ocx.evaluate_obligations_error_on_ambiguity();
        let @type_outlives_constraints = @infcx.take_registered_type_outlives_constraints();
        let @region_assumptions = @infcx.take_registered_region_assumptions();
        let @region_constraints = @infcx.take_and_reset_region_constraints();
        let @constraints = @infcx.deeply_resolve_via_unification_table(
            make_query_region_constraints(
                @type_outlives_constraints,
                &@region_constraints,
                @region_assumptions,
                None,
            )
            .constraints,
        );
        @innerTcx.mk_outlives_from_iter(
            @constraints
                .into_iter()
                .flat_map(|QueryRegionConstraint { constraint, .. }| constraint.iter_outlives())
                .filter(|@o| !@o.has_infer()),
        )
    })
}`)}));
  const names=(keys:string)=>keys.split(" ").map(k=>a[k][0]);
  const main=["types","fold_regions","SliceIter","assumptions",...names("tcx def_id coroutine_layout vars bound_tys compute_assumptions coroutine_hidden_types")];
  distinct(names("field"));
  distinct([...main,...names("temp decl re debruijn")]);
  distinct(["types","ArrayIter","IntoIter","Obligation","ObligationCause","make_query_region_constraints","with_replaced_escaping_bound_vars",
    ...names("innerTcx innerDef typesList infcx ocx item param_env _errors type_outlives_constraints region_assumptions region_constraints constraints o")]);
  distinct(["types","ArrayIter","IntoIter","Obligation","ObligationCause",...names("innerTcx innerDef replaced infcx ocx item param_env")]);
  const api=witnessInputs(get(),a.coroutine_hidden_types[0],checked);
  return notes(0,"use")+`import {TyCtxtInferExt,QueryRegionConstraint,make_query_region_constraints,Obligation,ObligationCause,
    ty as types,Ty,TyCtxt,TypeVisitableExt,fold_regions,DefId,ObligationCtxt,with_replaced_escaping_bound_vars,SliceIter,ArrayIter,IntoIter} from "${api}";

`+notes(0,"pub")+emit`export function @coroutine_hidden_types<@l>(
    @tcx:TyCtxt<@l>,
    @def_id:DefId,
):types.EarlyBinder<@l,types.Binder<@l,types.CoroutineWitnessTypes<TyCtxt<@l>>>>{
    let @coroutine_layout=@tcx.mir_coroutine_witnesses(@def_id);
    let @vars:types.BoundVariableKind[]=[];
    let @bound_tys=@tcx.mk_type_list_from_iter(
        new SliceIter(@coroutine_layout?.field_tys??[])
            .filter(@field=>!@field.ignore_for_traits)
            .map(@decl=>{
                let @temp=fold_regions(@tcx,@decl.ty,(@re,@debruijn)=>{
                    if(@re!==@tcx.lifetimes.re_erased)throw Error("expected an erased region");
                    let $var=types.BoundVar.from_usize(@vars.length);
                    @vars.push(types.BoundVariableKind.Region(types.BoundRegionKind.Anon));
                    return types.Region.new_bound(
                        @tcx,
                        @debruijn,
                        {var:$var,kind:types.BoundRegionKind.Anon},
                    )
                });
                return @temp
            }),
    );

    let assumptions=@compute_assumptions(@tcx,@def_id,@bound_tys);

    return @tcx.EarlyBinder.bind(
        @tcx,
        @tcx.Binder.bind_with_vars(
            {types:@bound_tys,assumptions},
            @tcx.mk_bound_variable_kinds(@vars),
        ),
    )
}

${notes(0,"fn","compute_assumptions")}function @compute_assumptions<@innerLifetime>(
    @innerTcx:TyCtxt<@innerLifetime>,
    @innerDef:DefId,
    @typesList:types.List<Ty<@innerLifetime>>,
):types.List<types.ArgOutlivesClause<@innerLifetime>>{
    if(!@innerTcx.sess.opts.unstable_opts.higher_ranked_assumptions){
        return types.List.empty();
    }

    let @infcx=@innerTcx
        .infer_ctxt()
        .build(types.TypingMode.Typeck({defining_opaque_types_and_generators:types.List.empty()}));
    return with_replaced_escaping_bound_vars(@infcx,[null],@typesList,@replaced=>{
        let @param_env=@innerTcx.param_env(@innerDef);
        let @ocx=@infcx.ObligationCtxt.new(@infcx);

        @ocx.register_obligations(new ArrayIter(@replaced).map(@item=>{
            return Obligation.new(
                @innerTcx,
                ObligationCause.dummy<@innerLifetime>(),
                @param_env,
                @innerTcx.ClauseKind.WellFormed(@item.into()),
                @innerTcx.from_clause,
            )
        }));
        let @_errors=@ocx.evaluate_obligations_error_on_ambiguity();

        let @type_outlives_constraints=@infcx.take_registered_type_outlives_constraints();
        let @region_assumptions=@infcx.take_registered_region_assumptions();
        let @region_constraints=@infcx.take_and_reset_region_constraints();

        let @constraints=@infcx.deeply_resolve_via_unification_table(
            make_query_region_constraints(
                @type_outlives_constraints,
                @region_constraints,
                @region_assumptions,
                null,
                @innerTcx,
            )
            .constraints,
        );

        return @innerTcx.mk_outlives_from_iter(
            new IntoIter(@constraints)
                .flat_map(({constraint})=>constraint.iter_outlives())
${notes(16,".","filter","(","|","o")}                .filter(@o=>!@o.has_infer()),
        )
    })
}
`+notes(0);
}
