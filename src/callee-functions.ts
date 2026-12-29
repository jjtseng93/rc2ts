import {calleeInputs} from "./callee-inputs";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  return {a:read(t,`pub(crate) fn @get_fn<'ll, 'tcx>(@cx: &CodegenCx<'ll, 'tcx>, @instance: Instance<'tcx>) -> Value<'ll> {
    let tcx = @cx.tcx();

    debug!("get_fn(instance={:?})", @instance);

    assert!(!@instance.args.has_infer());
    assert!(!@instance.args.has_escaping_bound_vars());

    if let Some(&@llfn) = @cx.instances.borrow().get(&@instance) {
        return @llfn;
    }

    let @sym = tcx.symbol_name(@instance).name;
    debug!("get_fn({:?}: {:?}) => {}", @instance, @instance.ty(@cx.tcx(), @cx.typing_env()), @sym);

    let @fn_abi = @cx.fn_abi_of_instance(@instance, ty::List::empty());

    let @llfn = if let Some(@llfn) = @cx.get_declared_value(@sym) {
        @llfn
    } else {
        let @instance_def_id = @instance.def_id();
        let @llfn = if tcx.sess.target.arch == Arch::X86
            && let Some(@dllimport) = crate::common::get_dllimport(tcx, @instance_def_id, @sym)
        {

            let @using_dlltool = common::is_using_dlltool(&tcx.sess.target);
            let @llfn = @cx.declare_fn(
                &common::i686_decorated_name(@dllimport, @using_dlltool, true, !@using_dlltool),
                @fn_abi,
                Some(@instance),
            );

            llvm::set_dllimport_storage_class(@llfn);
            @llfn
        } else {
            @cx.declare_fn(@sym, @fn_abi, Some(@instance))
        };
        debug!("get_fn: not casting pointer!");

        llvm::set_linkage(@llfn, llvm::Linkage::ExternalLinkage);
        let @is_generic = @instance.args.non_erasable_generics().next().is_some();

        let @is_hidden = if @is_generic {

            if !(@cx.tcx.sess.opts.share_generics()
                || tcx.codegen_instance_attrs(@instance.def).inline == InlineAttr::Never)
            {

                true
            } else {
                if let Some(@instance_def_id) = @instance_def_id.as_local() {

                    @cx.tcx.is_unreachable_local_definition(@instance_def_id)
                        || !@cx.tcx.local_crate_exports_generics()
                } else {

                    @instance.upstream_monomorphization(tcx).is_none()
                        && !@cx.tcx.local_crate_exports_generics()
                }
            }
        } else {

            @cx.tcx.is_codegened_item(@instance_def_id)
                && (!@instance_def_id.is_local()
                    || !@cx.tcx.is_reachable_non_generic(@instance_def_id))
        };
        if @is_hidden {
            llvm::set_visibility(@llfn, llvm::Visibility::Hidden);
        }

        if @cx.use_dll_storage_attrs
            && let Some(@library) = tcx.native_library(@instance_def_id)
            && @library.kind.is_dllimport()
            && !matches!(tcx.sess.target.env, Env::Gnu | Env::Uclibc)
        {
            llvm::set_dllimport_storage_class(@llfn);
        }

        @cx.assume_dso_local(@llfn, true);

        @llfn
    };

    @cx.instances.borrow_mut().insert(@instance, @llfn);

    @llfn
}`)};
}

// Interpret the cache and declaration path as a unit. An unrecognized
// visibility predicate cannot be weakened to default visibility.
export function calleeFunctions(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["fn_abi_of_instance","get_dllimport","set_visibility","declare_fn"].every(x=>tokens.includes(x)))return;
  const {a,d,emit,notes}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  distinct([...Object.values(a).map(x=>x[0]),"InlineAttr","common","ty","Instance","Arch","Env","debug","CodegenCx","llvm","Value","assert",
    "get_dllimport","tcx","local","cached","ll","Abi"]);
  const inputs=calleeInputs(ctx,d);
  return emit`${notes(0,"use")}import {InlineAttr,common,ty,Instance,Arch,Env,debug,CodegenCx,llvm,Value,assert,get_dllimport} from "${inputs}"
${notes(0,"pub","(")}export function @get_fn<ll,tcx,Abi extends object>(@cx:CodegenCx<ll,tcx,Abi>,@instance:Instance<tcx>):Value<ll>{
    const tcx=@cx.tcx()
    debug("get_fn(instance={:?})")?.(@instance)
    assert(!@instance.args.has_infer())
    assert(!@instance.args.has_escaping_bound_vars())
    const cached=@cx.instances.borrow().get(@instance)
    if(cached!==undefined)return cached
    const @sym=tcx.symbol_name(@instance).name
    debug("get_fn({:?}: {:?}) => {}")?.([@instance,@instance.ty(@cx.tcx(),@cx.typing_env()),@sym])
    const @fn_abi=@cx.fn_abi_of_instance(@instance,ty.List.empty())
${notes(4,"let","llfn","=")}    let @llfn=@cx.get_declared_value(@sym)
    if(@llfn===null){
${notes(8,"let","instance_def_id")}        const @instance_def_id=@instance.def_id()
        const @dllimport=tcx.sess.target.arch===Arch.X86&&get_dllimport(tcx,@instance_def_id,@sym)
        if(@dllimport){
${notes(12,"let","using_dlltool")}            const @using_dlltool=common.is_using_dlltool(tcx.sess.target)
            @llfn=@cx.declare_fn(
                common.i686_decorated_name(@dllimport,@using_dlltool,true,!@using_dlltool),
                @fn_abi,@instance
            )
${notes(12,"llvm","::","set_dllimport_storage_class")}            llvm.set_dllimport_storage_class(@llfn)
        }else{
            @llfn=@cx.declare_fn(@sym,@fn_abi,@instance)
        }
        debug("get_fn: not casting pointer!")?.([])
${notes(8,"llvm","::","set_linkage")}        llvm.set_linkage(@llfn,llvm.Linkage.ExternalLinkage)
        const @is_generic=@instance.args.non_erasable_generics().next().is_some()
        let @is_hidden
        if(@is_generic){
            if(!(tcx.sess.opts.share_generics()||
                 tcx.codegen_instance_attrs(@instance.def).inline===InlineAttr.Never)){
${notes(16,"true")}                @is_hidden=true
            }else{
                const local=@instance_def_id.as_local()
                if(local!==null){
${notes(20,"cx",".","tcx",".","is_unreachable_local_definition")}                    @is_hidden=tcx.is_unreachable_local_definition(local)||
                        !tcx.local_crate_exports_generics()
                }else{
${notes(20,"instance",".","upstream_monomorphization")}                    @is_hidden=@instance.upstream_monomorphization(tcx)===null&&
                        !tcx.local_crate_exports_generics()
                }
            }
        }else{
${notes(12,"cx",".","tcx",".","is_codegened_item")}            @is_hidden=tcx.is_codegened_item(@instance_def_id)&&
                (!@instance_def_id.is_local()||!tcx.is_reachable_non_generic(@instance_def_id))
        }
        if(@is_hidden){
            llvm.set_visibility(@llfn,llvm.Visibility.Hidden)
        }
${notes(8,"if","cx",".","use_dll_storage_attrs")}        if(@cx.use_dll_storage_attrs){
            const @library=tcx.native_library(@instance_def_id).value
            if(@library&&@library.kind.is_dllimport()&&tcx.sess.target.env!==Env.Gnu&&tcx.sess.target.env!==Env.Uclibc){
                llvm.set_dllimport_storage_class(@llfn)
            }
        }
        @cx.assume_dso_local(@llfn,true)
    }
    @cx.instances.borrow_mut().insert(@instance,@llfn)
    return @llfn
}
${notes(0)}`;
}
