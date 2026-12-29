import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {abiTestInputs} from "./abi-test-inputs";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// A checked function-item/alias ABI report, including the pre-query
// well-formedness guard and the short-circuit ABI comparison.
function grammar(t:Row){
  return {a:read(t,`pub fn @test_abi(tcx: TyCtxt<'_>) {
    if !tcx.features().rustc_attrs() {

        return;
    }
    for @id in tcx.hir_crate_items(()).definitions() {
        let Some((attr_span, @attr_kind)) =
            find_attr!(tcx, @id, RustcAbi{ attr_span, kind } => (*attr_span, *kind))
        else {
            continue;
        };
        match tcx.def_kind(@id) {
            DefKind::Fn | DefKind::AssocFn => {
                @dump_abi_of_fn_item(tcx, @id, attr_span, @attr_kind);
            }
            DefKind::TyAlias => {
                @dump_abi_of_fn_type(tcx, @id, attr_span, @attr_kind);
            }
            _ => {
                tcx.dcx().emit_err(AbiInvalidAttribute { span: tcx.def_span(@id) });
            }
        }
    }
}

fn @unwrap_fn_abi<'tcx>(
    abi: Result<&'tcx FnAbi<'tcx, Ty<'tcx>>, &'tcx FnAbiError<'tcx>>,
    tcx: TyCtxt<'tcx>,
    @item_def_id: LocalDefId,
) -> &'tcx FnAbi<'tcx, Ty<'tcx>> {
    match abi {
        Ok(abi) => abi,
        Err(FnAbiError::Layout(@layout_error)) => {
            tcx.dcx().span_fatal(tcx.def_span(@item_def_id), @layout_error.to_string());
        }
    }
}

fn @dump_abi_of_fn_item(
    tcx: TyCtxt<'_>,
    @item_def_id: LocalDefId,
    attr_span: Span,
    @attr_kind: RustcAbiAttrKind,
) {
    let typing_env = ty::TypingEnv::post_analysis_no_rigid_aliases(tcx, @item_def_id);
    let args = GenericArgs::identity_for_item(tcx, @item_def_id);
    let instance = match Instance::try_resolve(tcx, typing_env, @item_def_id.into(), args) {
        Ok(Some(instance)) => instance,
        Ok(None) => {

            let ty = tcx.type_of(@item_def_id).instantiate_identity().skip_norm_wip();
            tcx.dcx().span_fatal(tcx.def_span(@item_def_id), LayoutError::Unknown(ty).to_string());
        }
        Err(_guaranteed) => return,
    };
    let abi = @unwrap_fn_abi(
        tcx.fn_abi_of_instance(
            typing_env.as_query_input((instance, ty::List::empty())),
        ),
        tcx,
        @item_def_id,
    );


    match @attr_kind {
        RustcAbiAttrKind::Debug => {
            let fn_name = tcx.item_name(@item_def_id);
            tcx.dcx().emit_err(AbiOf {
                span: tcx.def_span(@item_def_id),
                fn_name,

                fn_abi: format!("{:#?}", abi),
            });
        }
        _ => {
            tcx.dcx().emit_err(UnrecognizedArgument { span: attr_span });
        }
    }
}

fn @test_abi_eq<'tcx>(@abi1: &'tcx FnAbi<'tcx, Ty<'tcx>>, @abi2: &'tcx FnAbi<'tcx, Ty<'tcx>>) -> bool {
    if @abi1.conv != @abi2.conv
        || @abi1.args.len() != @abi2.args.len()
        || @abi1.c_variadic != @abi2.c_variadic
        || @abi1.fixed_count != @abi2.fixed_count
        || @abi1.can_unwind != @abi2.can_unwind
    {
        return false;
    }

    @abi1.ret.eq_abi(&@abi2.ret)
        && @abi1.args.iter().zip(@abi2.args.iter()).all(|(arg1, arg2)| arg1.eq_abi(arg2))
}

fn @dump_abi_of_fn_type(
    tcx: TyCtxt<'_>,
    @item_def_id: LocalDefId,
    attr_span: Span,
    @attr_kind: RustcAbiAttrKind,
) {
    let typing_env = ty::TypingEnv::post_analysis_no_rigid_aliases(tcx, @item_def_id);
    let ty = tcx.type_of(@item_def_id).instantiate_identity().skip_norm_wip();
    let span = tcx.def_span(@item_def_id);
    if !ensure_wf(tcx, typing_env, ty, @item_def_id, span) {
        return;
    }

    match @attr_kind {
        RustcAbiAttrKind::Debug => {
            let ty::FnPtr(@sig_tys, @hdr) = ty.kind() else {
                span_bug!(
                    attr_span,
                    "\`#[rustc_abi(debug)]\` on a type alias requires function pointer type"
                );
            };
            let abi =
                @unwrap_fn_abi(
                    tcx.fn_abi_of_fn_ptr(typing_env.as_query_input((
                        @sig_tys.with(@hdr),
                        ty::List::empty(),
                    ))),
                    tcx,
                    @item_def_id,
                );

            let fn_name = tcx.item_name(@item_def_id);
            tcx.dcx().emit_err(AbiOf { span, fn_name, fn_abi: format!("{:#?}", abi) });
        }
        RustcAbiAttrKind::AssertEq => {
            let ty::Tuple(fields) = ty.kind() else {
                span_bug!(
                    attr_span,
                    "\`#[rustc_abi(assert_eq)]\` on a type alias requires pair type"
                );
            };
            let [@field1, @field2] = **fields else {
                span_bug!(
                    attr_span,
                    "\`#[rustc_abi(assert_eq)]\` on a type alias requires pair type"
                );
            };
            let ty::FnPtr(@sig_tys1, @hdr1) = @field1.kind() else {
                span_bug!(
                    attr_span,
                    "\`#[rustc_abi(assert_eq)]\` on a type alias requires pair of function pointer types"
                );
            };
            let @abi1 = @unwrap_fn_abi(
                tcx.fn_abi_of_fn_ptr(typing_env.as_query_input((
                    @sig_tys1.with(@hdr1),
                    ty::List::empty(),
                ))),
                tcx,
                @item_def_id,
            );
            let ty::FnPtr(@sig_tys2, @hdr2) = @field2.kind() else {
                span_bug!(
                    attr_span,
                    "\`#[rustc_abi(assert_eq)]\` on a type alias requires pair of function pointer types"
                );
            };
            let @abi2 = @unwrap_fn_abi(
                tcx.fn_abi_of_fn_ptr(typing_env.as_query_input((
                    @sig_tys2.with(@hdr2),
                    ty::List::empty(),
                ))),
                tcx,
                @item_def_id,
            );

            if !@test_abi_eq(@abi1, @abi2) {
                tcx.dcx().emit_err(AbiNe {
                    span,
                    left: format!("{:#?}", @abi1),
                    right: format!("{:#?}", @abi2),
                });
            }
        }
    }
}`)};
}

export function abiReports(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["RustcAbiAttrKind","fn_abi_of_instance","fn_abi_of_fn_ptr","eq_abi","find_attr"].every(x=>tokens.includes(x)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  distinct([...Object.values(a).map(v=>v[0]),"tcx","ty","ty_","span","typing_env","result","kind","attr","attr_span","args","abi","instance","fn_name",
    "a","b","i","k1","k2","fields","RustcAbi","RustcAbiAttrKind","find_attr","DefKind","LocalDefId","FnAbiError","LayoutError","GenericArgs","Instance",
    "Ty","TyCtxt","Span","span_bug","FnAbi","AbiInvalidAttribute","AbiNe","AbiOf","UnrecognizedArgument","format","Result","ensure_wf"]);
  const {inputs,provider}=abiTestInputs(ctx,d);
  return emit`${notes(0,"use")}import {RustcAbiAttrKind,find_attr,RustcAbi,DefKind,LocalDefId,FnAbiError,LayoutError,ty,GenericArgs,Instance,Ty,TyCtxt,Span,span_bug,FnAbi,AbiInvalidAttribute,AbiNe,AbiOf,UnrecognizedArgument,format,Result} from "${inputs}"
import {ensure_wf} from "${provider}"

${notes(0,"pub","fn","test_abi")}export function @test_abi(tcx:TyCtxt){
${notes(4,"return",";")}    if(!tcx.features().rustc_attrs())return
    for(const @id of tcx.hir_crate_items().definitions()){
        const attr=find_attr(tcx,@id,RustcAbi)
        if(!attr)continue
        const {attr_span,kind:@attr_kind}=attr
        switch(tcx.def_kind(@id).tag){
            case DefKind.Fn:case DefKind.AssocFn:
                @dump_abi_of_fn_item(tcx,@id,attr_span,@attr_kind)
                break
            case DefKind.TyAlias:
                @dump_abi_of_fn_type(tcx,@id,attr_span,@attr_kind)
                break
            default:tcx.dcx().emit_err(AbiInvalidAttribute({span:tcx.def_span(@id)}))
        }
    }
}
${notes(0,"fn","unwrap_fn_abi")}function @unwrap_fn_abi(abi:Result<FnAbi,FnAbiError>,tcx:TyCtxt,@item_def_id:LocalDefId):FnAbi{
    if(abi.ok)return abi.value
    const @layout_error=abi.error
    return tcx.dcx().span_fatal(tcx.def_span(@item_def_id),@layout_error.to_string())
}
${notes(0,"fn","dump_abi_of_fn_item")}function @dump_abi_of_fn_item(tcx:TyCtxt,@item_def_id:LocalDefId,attr_span:Span,@attr_kind:RustcAbiAttrKind){
    const typing_env=ty.TypingEnv.post_analysis_no_rigid_aliases(tcx,@item_def_id)
    const args=GenericArgs.identity_for_item(tcx,@item_def_id)
    const result=Instance.try_resolve(tcx,typing_env,@item_def_id.into(),args)
    if(!result.ok)return
    const instance=result.value
    if(!instance){
${notes(8,"let","ty")}        const ty=tcx.type_of(@item_def_id).instantiate_identity().skip_norm_wip()
        return tcx.dcx().span_fatal(tcx.def_span(@item_def_id),LayoutError.Unknown(ty).to_string())
    }
${notes(4,"ty","::","List")}    const abi=@unwrap_fn_abi(
        tcx.fn_abi_of_instance(
            typing_env.as_query_input([instance,ty.List.empty()] as const)
        ),tcx,@item_def_id)
${notes(4,"match","attr_kind")}    switch(@attr_kind){
        case RustcAbiAttrKind.Debug:{
            const fn_name=tcx.item_name(@item_def_id)
            tcx.dcx().emit_err(AbiOf({
                span:tcx.def_span(@item_def_id),
                fn_name,
${notes(16,"fn_abi",":")}                fn_abi:format("{:#?}",abi)
            }))
            break
        }
        default:tcx.dcx().emit_err(UnrecognizedArgument({span:attr_span}))
    }
}
${notes(0,"fn","test_abi_eq")}function @test_abi_eq(@abi1:FnAbi,@abi2:FnAbi):boolean{
    const a=@abi1.conv,b=@abi2.conv
    if((typeof a==="number"||typeof b==="number"?a!==b:a.tag!==b.tag||a.v0!==b.v0)||
       @abi1.args.length!==@abi2.args.length||
       @abi1.c_variadic!==@abi2.c_variadic||
       @abi1.fixed_count!==@abi2.fixed_count||
       @abi1.can_unwind!==@abi2.can_unwind){
        return false
    }
    if(!@abi1.ret.eq_abi(@abi2.ret))return false
    for(let i=0;i<@abi1.args.length;i++)if(!@abi1.args.at(i)!.eq_abi(@abi2.args.at(i)!))return false
    return true
}
${notes(0,"fn","dump_abi_of_fn_type")}function @dump_abi_of_fn_type(tcx:TyCtxt,@item_def_id:LocalDefId,attr_span:Span,@attr_kind:RustcAbiAttrKind){
    const typing_env=ty.TypingEnv.post_analysis_no_rigid_aliases(tcx,@item_def_id)
    const ty_=tcx.type_of(@item_def_id).instantiate_identity().skip_norm_wip()
    const span=tcx.def_span(@item_def_id)
    if(!ensure_wf(tcx,typing_env,ty_,@item_def_id,span))return
    switch(@attr_kind){
        case RustcAbiAttrKind.Debug:{
            const kind=ty_.kind()
            if(kind.tag!==ty.FnPtr)return span_bug(attr_span,"\`#[rustc_abi(debug)]\` on a type alias requires function pointer type")
            const {sig_tys:@sig_tys,hdr:@hdr}=kind
${notes(12,"ty","::","List")}            const abi=@unwrap_fn_abi(
                tcx.fn_abi_of_fn_ptr(
                    typing_env.as_query_input([@sig_tys.with(@hdr),ty.List.empty()] as const)
                ),tcx,@item_def_id)
            const fn_name=tcx.item_name(@item_def_id)
            tcx.dcx().emit_err(AbiOf({span,fn_name,fn_abi:format("{:#?}",abi)}))
            break
        }
        case RustcAbiAttrKind.AssertEq:{
            const kind=ty_.kind()
            if(kind.tag!==ty.Tuple)return span_bug(attr_span,"\`#[rustc_abi(assert_eq)]\` on a type alias requires pair type")
            const {fields}=kind
            if(fields.length!==2)return span_bug(attr_span,"\`#[rustc_abi(assert_eq)]\` on a type alias requires pair type")
            const [@field1,@field2]=fields
            const k1=@field1!.kind()
            if(k1.tag!==ty.FnPtr)return span_bug(attr_span,"\`#[rustc_abi(assert_eq)]\` on a type alias requires pair of function pointer types")
            const {sig_tys:@sig_tys1,hdr:@hdr1}=k1
${notes(12,"ty","::","List")}            const @abi1=@unwrap_fn_abi(
                tcx.fn_abi_of_fn_ptr(
                    typing_env.as_query_input([@sig_tys1.with(@hdr1),ty.List.empty()] as const)
                ),tcx,@item_def_id)
            const k2=@field2!.kind()
            if(k2.tag!==ty.FnPtr)return span_bug(attr_span,"\`#[rustc_abi(assert_eq)]\` on a type alias requires pair of function pointer types")
            const {sig_tys:@sig_tys2,hdr:@hdr2}=k2
${notes(12,"ty","::","List")}            const @abi2=@unwrap_fn_abi(
                tcx.fn_abi_of_fn_ptr(
                    typing_env.as_query_input([@sig_tys2.with(@hdr2),ty.List.empty()] as const)
                ),tcx,@item_def_id)
            if(!@test_abi_eq(@abi1,@abi2)){
                tcx.dcx().emit_err(AbiNe({span,left:format("{:#?}",@abi1),right:format("{:#?}",@abi2)}))
            }
        }
    }
}
${notes(0)}`;
}
