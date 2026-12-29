import {globalSectionInputs} from "./global-section-inputs";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  return {a:read(t,`pub(crate) fn @insert_reference_to_gdb_debug_scripts_section_global(@bx: &mut Builder<'_, '_, '_>) {
    if @needs_gdb_debug_scripts_section(@bx) {
        let @gdb_debug_scripts_section = @get_or_insert_gdb_debug_scripts_section_global(@bx);
        @bx.volatile_load(@bx.type_i8(), @gdb_debug_scripts_section, Align::ONE);
    }
}

pub(crate) fn @get_or_insert_gdb_debug_scripts_section_global<'ll>(
    @cx: &CodegenCx<'ll, '_>,
) -> Value<'ll> {
    let @c_section_var_name = c"__rustc_debug_gdb_scripts_section__";
    let @section_var_name = @c_section_var_name.to_str().unwrap();

    let @section_var = unsafe { llvm::LLVMGetNamedGlobal(@cx.llmod, @c_section_var_name.as_ptr()) };

    @section_var.unwrap_or_else(|| {
        let mut @section_contents = Vec::new();

        @section_contents.extend_from_slice(b"\\x01gdb_load_rust_pretty_printers.py\\0");

        let @visualizers = collect_debugger_visualizers_transitive(
            @cx.tcx,
            DebuggerVisualizerType::GdbPrettyPrinter,
        );
        let crate_name = @cx.tcx.crate_name(LOCAL_CRATE);
        for (index, @visualizer) in @visualizers.iter().enumerate() {
            @section_contents.extend_from_slice(b"\\x04");
            let @vis_name = format!("pretty-printer-{crate_name}-{index}\\n");
            @section_contents.extend_from_slice(@vis_name.as_bytes());
            @section_contents.extend_from_slice(&@visualizer.src);

            @section_contents.extend_from_slice(b"\\0");
        }

        unsafe {
            let @section_contents = @section_contents.as_slice();
            let @llvm_type = @cx.type_byte_array(Size::from_bytes(@section_contents.len()));

            let @section_var = @cx
                .define_global(@section_var_name, @llvm_type)
                .unwrap_or_else(|| bug!("symbol \`{}\` is already defined", @section_var_name));
            llvm::set_section(@section_var, c".debug_gdb_scripts");
            llvm::set_initializer(@section_var, @cx.const_bytes(@section_contents));
            llvm::LLVMSetGlobalConstant(@section_var, llvm::TRUE);
            llvm::set_unnamed_address(@section_var, llvm::UnnamedAddr::Global);
            llvm::set_linkage(@section_var, llvm::Linkage::LinkOnceODRLinkage);
            llvm::LLVMSetAlignment(@section_var, 1);
            @section_var
        }
    })
}

pub(crate) fn @needs_gdb_debug_scripts_section(@cx: &CodegenCx<'_, '_>) -> bool {
    let @embed_visualizers = @cx.tcx.crate_types().iter().any(|&@crate_type| match @crate_type {
        CrateType::Executable
        | CrateType::Dylib
        | CrateType::Cdylib
        | CrateType::StaticLib
        | CrateType::Sdylib => {
            true
        }
        CrateType::ProcMacro => {
            false
        }
        CrateType::Rlib => {
            false
        }
    });

    @cx.sess().opts.debuginfo != DebugInfo::None
        && @cx.sess().target.emit_debug_gdb_scripts
        && @embed_visualizers
}`)};
}

export function globalSection(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["LLVMGetNamedGlobal","LLVMSetAlignment","volatile_load","define_global"].every(x=>tokens.includes(x)))return;
  const {a,d,emit,notes}=visitorSource(tokens,grammar);
  distinct([...Object.values(a).map(x=>x[0]),"Align","Size","DebuggerVisualizerType","collect_debugger_visualizers_transitive","LOCAL_CRATE",
    "DebugInfo","bug","CrateType","Builder","CodegenCx","llvm","Value","Vec","prior","ll","bytes","index","crate_name"]);
  const inputs=globalSectionInputs(resolve.recordIndex(),d);
  return emit`${notes(0,"use")}import {Align,Size,DebuggerVisualizerType,collect_debugger_visualizers_transitive,LOCAL_CRATE,DebugInfo,bug,CrateType,Builder,CodegenCx,llvm,Value,Vec} from "${inputs}"
${notes(0,"pub","(")}export function @insert_reference_to_gdb_debug_scripts_section_global(@bx:Builder){
    if(@needs_gdb_debug_scripts_section(@bx)){
        const @gdb_debug_scripts_section=@get_or_insert_gdb_debug_scripts_section_global(@bx)
${notes(8,"bx",".","volatile_load")}        @bx.volatile_load(@bx.type_i8(),@gdb_debug_scripts_section,Align.ONE)
    }
}
${notes(0,"pub","(")}export function @get_or_insert_gdb_debug_scripts_section_global<ll>(@cx:CodegenCx<ll>):Value<ll>{
    const @c_section_var_name="__rustc_debug_gdb_scripts_section__"
    const @section_var_name=@c_section_var_name
    const prior=llvm.LLVMGetNamedGlobal(@cx.llmod,@c_section_var_name)
    if(prior!==null)return prior
    {
        const @section_contents=new Vec()
${notes(8,"section_contents",".","extend_from_slice")}        @section_contents.extend_from_slice("\\x01gdb_load_rust_pretty_printers.py\\0")
${notes(8,"let","visualizers")}        const @visualizers=collect_debugger_visualizers_transitive(
            @cx.tcx,
            DebuggerVisualizerType.GdbPrettyPrinter,
        )
        const crate_name=@cx.tcx.crate_name(LOCAL_CRATE)
        for(let index=0;index<@visualizers.length;index++){
            const @visualizer=@visualizers[index|0]
${notes(12,"section_contents",".","extend_from_slice")}            @section_contents.extend_from_slice("\\x04")
${notes(12,"let","vis_name")}            const @vis_name="pretty-printer-"+crate_name+"-"+index+"\\n"
            @section_contents.extend_from_slice(@vis_name)
            @section_contents.extend_from_slice(@visualizer.src)
            @section_contents.extend_from_slice("\\0")
        }
${notes(8,"let","llvm_type")}        const bytes=@section_contents.as_slice()
        const @llvm_type=@cx.type_byte_array(Size.from_bytes(bytes.length))
        const @section_var=@cx
            .define_global(@section_var_name,@llvm_type)
            ??bug("symbol \`{}\` is already defined",@section_var_name)
        llvm.set_section(@section_var,".debug_gdb_scripts")
        llvm.set_initializer(@section_var,@cx.const_bytes(bytes))
        llvm.LLVMSetGlobalConstant(@section_var,llvm.TRUE)
        llvm.set_unnamed_address(@section_var,llvm.UnnamedAddr.Global)
        llvm.set_linkage(@section_var,llvm.Linkage.LinkOnceODRLinkage)
${notes(8,"llvm","::","LLVMSetAlignment")}        llvm.LLVMSetAlignment(@section_var,1)
        return @section_var
    }
}
${notes(0,"pub","(")}export function @needs_gdb_debug_scripts_section(@cx:CodegenCx):boolean{
${notes(4,"let","embed_visualizers")}    const @embed_visualizers=@cx.tcx.crate_types().some(@crate_type=>{
        switch(@crate_type){
            case CrateType.Executable:
            case CrateType.Dylib:
            case CrateType.Cdylib:
            case CrateType.StaticLib:
${notes(12,"true")}            case CrateType.Sdylib:return true
${notes(12,"false")}            case CrateType.ProcMacro:return false
${notes(12,"false")}            case CrateType.Rlib:return false
        }
    })
    return @cx.sess().opts.debuginfo!==DebugInfo.None
        &&@cx.sess().target.emit_debug_gdb_scripts
        &&@embed_visualizers
}
${notes(0)}`;
}
