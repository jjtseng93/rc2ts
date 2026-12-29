import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {sections,distinct} from "./expansion-bridge";
import {read,print,type Captures} from "./choice-head";
import {need} from "./traversal-model";
import {frameInputs} from "./frame-inputs";

// cfg! controls a runtime branch. Both arms are type checked. The
// cfg-guarded registration routine is included only for a supported ABI.
export function frameWriters(t:Row,get:()=>RecordIndex,cfg:ReadonlySet<string>){
    if(!["FrameTable","MachExceptionHandler","write_eh_frame","__register_frame"].every(k=>t.includes(k)))return;
    need(cfg.has("target_os=linux")&&cfg.has("feature=jit"),"Linux JIT frame registration");
    const m=sections(t);
    read(m.imports,`use cranelift_codegen::MachExceptionHandler;
use cranelift_codegen::ir::Endianness;
use cranelift_codegen::isa::unwind::UnwindInfo;
use cranelift_module::DataId;
use cranelift_object::ObjectProduct;
use gimli::write::{Address, CieId, EhFrame, FrameTable, Section};
use gimli::{Encoding, Format, RunTimeEndian};
use super::emit::{DebugRelocName, address_for_data, address_for_func};
use super::gcc_except_table::{
    Action, ActionKind, ActionTable, CallSite, CallSiteTable, GccExceptTable, TypeInfoTable,
};
use super::object::WriteDebugInfo;
use crate::prelude::*;`);
    const ctx=get(),out=[...m.header];
    let i=0,c:Captures={};
    function item(rust:string,ts:string){
        const d=m.items[i++];
        need(d,"frame declaration");
        c=read(d.body,rust,c);
        out.push(...d.docs,...d.comments,print(c,ts));
    }
    item(`pub(crate) const @EXCEPTION_HANDLER_CLEANUP: u32 = 0;`,`export const @EXCEPTION_HANDLER_CLEANUP=0;`);
    item(`pub(crate) const @EXCEPTION_HANDLER_CATCH: u32 = 1;`,`export const @EXCEPTION_HANDLER_CATCH=1;`);
    item(`pub(crate) struct @UnwindContext {
    endian: RunTimeEndian,
    @frame_table: FrameTable,
    @cie_id: Option<CieId>,
}`,`export class @UnwindContext{
    constructor(
        readonly endian:RunTimeEndian,
        readonly @frame_table:FrameTable,
        readonly @cie_id:Option<CieId>,
        private readonly runtime:Runtime,`);
    item(`impl @UnwindContext {
    pub(crate) fn new(module: &mut dyn Module, @eh_personality: &str, @pic_eh_frame: bool) -> Self {
        let endian = match module.isa().endianness() {
            Endianness::Little => RunTimeEndian::Little,
            Endianness::Big => RunTimeEndian::Big,
        };
        let mut @frame_table = FrameTable::default();
        let @cie_id = if let Some(mut cie) = module.isa().create_systemv_cie() {
            let @ptr_encoding = if @pic_eh_frame {
                gimli::DwEhPe(gimli::DW_EH_PE_pcrel.0 | gimli::DW_EH_PE_sdata4.0)
            } else {
                gimli::DW_EH_PE_absptr
            };
            cie.fde_address_encoding = @ptr_encoding;
            if cfg!(feature = "unwinding") {
                let @code_ptr_encoding = if @pic_eh_frame {
                    if module.isa().triple().architecture == target_lexicon::Architecture::X86_64 {
                        gimli::DwEhPe(
                            gimli::DW_EH_PE_indirect.0
                                | gimli::DW_EH_PE_pcrel.0
                                | gimli::DW_EH_PE_sdata4.0,
                        )
                    } else if let target_lexicon::Architecture::Aarch64(_) =
                        module.isa().triple().architecture
                    {
                        gimli::DwEhPe(
                            gimli::DW_EH_PE_indirect.0
                                | gimli::DW_EH_PE_pcrel.0
                                | gimli::DW_EH_PE_sdata8.0,
                        )
                    } else {
                        todo!()
                    }
                } else {
                    gimli::DwEhPe(gimli::DW_EH_PE_indirect.0 | gimli::DW_EH_PE_absptr.0)
                };
                cie.lsda_encoding = Some(@ptr_encoding);
                let personality = module
                    .declare_function(
                        @eh_personality,
                        Linkage::Import,
                        &Signature {
                            params: vec![
                                AbiParam::new(types::I32),
                                AbiParam::new(types::I32),
                                AbiParam::new(types::I64),
                                AbiParam::new(module.target_config().pointer_type()),
                                AbiParam::new(module.target_config().pointer_type()),
                            ],
                            returns: vec![AbiParam::new(types::I32)],
                            call_conv: module.target_config().default_call_conv,
                        },
                    )
                    .unwrap();
                let @personality_ref = module
                    .declare_data(&format!(@@symbolFormat), Linkage::Local, false, false)
                    .unwrap();
                let mut @personality_ref_data = DataDescription::new();
                let pointer_bytes = usize::from(module.target_config().pointer_bytes());
                @personality_ref_data.define(vec![0; pointer_bytes].into_boxed_slice());
                let personality_func_ref =
                    module.declare_func_in_data(personality, &mut @personality_ref_data);
                @personality_ref_data.write_function_addr(0, personality_func_ref);
                module.define_data(@personality_ref, &@personality_ref_data).unwrap();
                cie.personality = Some((@code_ptr_encoding, address_for_data(@personality_ref)));
            }
            Some(@frame_table.add_cie(cie))
        } else {
            None
        };
        @UnwindContext { endian, @frame_table, @cie_id }
    }
    pub(crate) fn @add_function(
        &mut self,
        module: &mut dyn Module,
        func_id: FuncId,
        context: &Context,
    ) {
        let triple = module.isa().triple();
        if matches!(triple.operating_system, target_lexicon::OperatingSystem::MacOSX { .. })
            && triple.architecture == target_lexicon::Architecture::X86_64
        {
            return;
        }
        let Some(unwind_info) =
            context.compiled_code().unwrap().create_unwind_info(module.isa()).unwrap()
        else {
            return;
        };
        match unwind_info {
            UnwindInfo::SystemV(unwind_info) => {
                let mut fde = unwind_info.to_fde(address_for_func(func_id));
                if cfg!(feature = "unwinding") {
                    let lsda = module.declare_anonymous_data(false, false).unwrap();
                    let encoding = Encoding {
                        format: Format::Dwarf32,
                        version: 1,
                        address_size: module.isa().frontend_config().pointer_bytes(),
                    };
                    let mut @gcc_except_table_data = GccExceptTable {
                        call_sites: CallSiteTable(vec![]),
                        actions: ActionTable::new(),
                        type_info: TypeInfoTable::new(gimli::DW_EH_PE_udata4),
                    };
                    let catch_type = @gcc_except_table_data.type_info.add(Address::Constant(0));
                    let catch_action = @gcc_except_table_data
                        .actions
                        .add(Action { kind: ActionKind::Catch(catch_type), next_action: None });
                    for call_site in context.compiled_code().unwrap().buffer.call_sites() {
                        if call_site.exception_handlers.is_empty() {
                            @gcc_except_table_data.call_sites.0.push(CallSite {
                                start: u64::from(call_site.ret_addr - 1),
                                length: 1,
                                landing_pad: 0,
                                action_entry: None,
                            });
                        }
                        for &handler in call_site.exception_handlers {
                            match handler {
                                MachExceptionHandler::Tag(tag, landingpad) => {
                                    let landing_pad = u64::from(landingpad.as_offset());
                                    let action_entry = match tag.as_u32() {
                                        @EXCEPTION_HANDLER_CLEANUP => None,
                                        @EXCEPTION_HANDLER_CATCH => Some(catch_action),
                                        _ => unreachable!(),
                                    };
                                    @gcc_except_table_data.call_sites.0.push(CallSite {
                                        start: u64::from(call_site.ret_addr - 1),
                                        length: 1,
                                        landing_pad,
                                        action_entry,
                                    });
                                }
                                _ => unreachable!(),
                            }
                        }
                    }
                    let mut gcc_except_table = super::emit::WriterRelocate::new(self.endian);
                    @gcc_except_table_data.write(&mut gcc_except_table, encoding).unwrap();
                    let mut data = DataDescription::new();
                    data.define(gcc_except_table.writer.into_vec().into_boxed_slice());
                    data.set_custom_section(".gcc_except_table");
                    for reloc in &gcc_except_table.relocs {
                        match reloc.name {
                            DebugRelocName::Section(_id) => unreachable!(),
                            DebugRelocName::Symbol(id) => {
                                let id = id.try_into().unwrap();
                                if id & 1 << 31 == 0 {
                                    let func_ref = module
                                        .declare_func_in_data(FuncId::from_u32(id), &mut data);
                                    data.write_function_addr(reloc.offset, func_ref);
                                } else {
                                    let gv = module.declare_data_in_data(
                                        DataId::from_u32(id & !(1 << 31)),
                                        &mut data,
                                    );
                                    data.write_data_addr(reloc.offset, gv, 0);
                                }
                            }
                        };
                    }
                    module.define_data(lsda, &data).unwrap();
                    fde.lsda = Some(address_for_data(lsda));
                }
                self.@frame_table.add_fde(self.@cie_id.unwrap(), fde);
            }
            UnwindInfo::WindowsX64(_) | UnwindInfo::WindowsArm64(_) => {
            }
            unwind_info => unimplemented!("{:?}", unwind_info),
        }
    }
    pub(crate) fn @emit(self, product: &mut ObjectProduct) {
        let mut eh_frame = EhFrame::from(super::emit::WriterRelocate::new(self.endian));
        self.@frame_table.write_eh_frame(&mut eh_frame).unwrap();
        if !eh_frame.0.writer.slice().is_empty() {
            let id = eh_frame.id();
            let section_id = product.add_debug_section(id, eh_frame.0.writer.into_vec());
            let mut section_map = FxHashMap::default();
            section_map.insert(id, section_id);
            let use_section_symbol = product.object.format() != object::BinaryFormat::MachO;
            for reloc in &eh_frame.0.relocs {
                product.add_debug_reloc(&section_map, &section_id, reloc, use_section_symbol);
            }
        }
    }
    pub(crate) unsafe fn @register_jit(self, @jit_module: &cranelift_jit::JITModule) {
        use std::mem::ManuallyDrop;
        let mut eh_frame = EhFrame::from(super::emit::WriterRelocate::new(self.endian));
        self.@frame_table.write_eh_frame(&mut eh_frame).unwrap();
        if eh_frame.0.writer.slice().is_empty() {
            return;
        }
        let mut eh_frame = eh_frame.0.relocate_for_jit(@jit_module);
        eh_frame.extend(&[0, 0, 0, 0]);
        let eh_frame = ManuallyDrop::new(eh_frame);
        {
            unsafe { __register_frame(eh_frame.as_ptr()) };
        }
    }
}`,`    ){}
    static new(module:Module,@eh_personality:str,@pic_eh_frame:bool,runtime:Runtime){
        const {FrameTable,DataDescription,AbiParam,types}=runtime;
        let endian=module.isa().endianness()===Endianness.Little;
        let @frame_table=FrameTable.default();
        let cie=module.isa().create_systemv_cie();
        let @cie_id;
        if(cie!==None){
            let @ptr_encoding=@pic_eh_frame?
                new gimli.DwEhPe(gimli.DW_EH_PE_pcrel._0|gimli.DW_EH_PE_sdata4._0):
                gimli.DW_EH_PE_absptr;
            cie.fde_address_encoding=@ptr_encoding;
            if(unwinding){
                let @code_ptr_encoding;
                if(@pic_eh_frame){
                    if(module.isa().triple().architecture===target_lexicon.Architecture.X86_64){
                        @code_ptr_encoding=new gimli.DwEhPe(
                            gimli.DW_EH_PE_indirect._0|gimli.DW_EH_PE_pcrel._0|gimli.DW_EH_PE_sdata4._0,
                        );
                    }else if(module.isa().triple().architecture===target_lexicon.Architecture.Aarch64){
                        @code_ptr_encoding=new gimli.DwEhPe(
                            gimli.DW_EH_PE_indirect._0|gimli.DW_EH_PE_pcrel._0|gimli.DW_EH_PE_sdata8._0,
                        );
                    }else{
                        throw Error("not yet implemented");
                    }
                }else{
                    @code_ptr_encoding=new gimli.DwEhPe(gimli.DW_EH_PE_indirect._0|gimli.DW_EH_PE_absptr._0);
                }
                cie.lsda_encoding=Some(@ptr_encoding);
                let personality=module
                    .declare_function(
                        @eh_personality,
                        Linkage.Import,
                        {
                            params:[
                                AbiParam.new(types.I32),
                                AbiParam.new(types.I32),
                                AbiParam.new(types.I64),
                                AbiParam.new(module.target_config().pointer_type()),
                                AbiParam.new(module.target_config().pointer_type()),
                            ],
                            returns:[AbiParam.new(types.I32)],
                            call_conv:module.target_config().default_call_conv,
                        } satisfies Signature,
                    )
                    .unwrap();
                let @personality_ref=module
                    .declare_data("DW.ref."+@eh_personality,Linkage.Local,false,false)
                    .unwrap();
                let @personality_ref_data=DataDescription.new();
                let pointer_bytes=module.target_config().pointer_bytes();
                @personality_ref_data.define(new Uint8Array(pointer_bytes));
                let personality_func_ref=module.declare_func_in_data(personality,@personality_ref_data);
                @personality_ref_data.write_function_addr(0,personality_func_ref);
                module.define_data(@personality_ref,@personality_ref_data).unwrap();
                cie.personality=Some<[gimli.DwEhPe,Address]>([@code_ptr_encoding,address_for_data(@personality_ref)]);
            }
            @cie_id=Some(@frame_table.add_cie(cie));
        }else{
            @cie_id=None;
        }
        return new @UnwindContext(endian,@frame_table,@cie_id,runtime);
    }
    @add_function(module:Module,func_id:FuncId,context:Context){
        let self=this;
        let triple=module.isa().triple();
        if(triple.operating_system===target_lexicon.OperatingSystem.MacOSX
            &&triple.architecture===target_lexicon.Architecture.X86_64){
            return;
        }
        let info=context.compiled_code().unwrap().create_unwind_info(module.isa()).unwrap();
        if(info===None)return;
        switch(info.kind){
        case UnwindInfo.SystemV:{
            let unwind_info=info.value;
            let fde=unwind_info.to_fde(address_for_func(func_id));
            if(unwinding){
                let lsda=module.declare_anonymous_data(false,false).unwrap();
                let encoding:Encoding={
                    format:Format.Dwarf32,
                    version:1,
                    address_size:module.isa().frontend_config().pointer_bytes(),
                };
                let @gcc_except_table_data=new GccExceptTable(
                    new CallSiteTable([]),ActionTable.new(),TypeInfoTable.new(gimli.DW_EH_PE_udata4),
                );
                let catch_type=@gcc_except_table_data.type_info.add({Constant:0n});
                let catch_action=@gcc_except_table_data.actions.add(new Action(ActionKind.Catch(catch_type),None));
                for(let call_site of context.compiled_code().unwrap().buffer.call_sites()){
                    if(!call_site.exception_handlers.length){
                        @gcc_except_table_data.call_sites._0.push(new CallSite(ret_start(call_site.ret_addr),1n,0n,None));
                    }
                    for(let handler of call_site.exception_handlers){
                        if(handler.kind!==MachExceptionHandler.Tag)unreachable();
                        let {tag,landingpad}=handler;
                        let landing_pad=u64(landingpad.as_offset());
                        let action_entry;
                        switch(tag.as_u32()){
                        case @EXCEPTION_HANDLER_CLEANUP:action_entry=None;break;
                        case @EXCEPTION_HANDLER_CATCH:action_entry=Some(catch_action);break;
                        default:unreachable();
                        }
                        @gcc_except_table_data.call_sites._0.push(new CallSite(
                            ret_start(call_site.ret_addr),1n,landing_pad,action_entry,
                        ));
                    }
                }
                let gcc_except_table=WriterRelocate.new(self.endian);
                unwrap(()=>@gcc_except_table_data.write(Writer.relocating(gcc_except_table),encoding));
                let data=self.runtime.DataDescription.new();
                data.define(gcc_except_table.writer.into_vec());
                data.set_custom_section(".gcc_except_table");
                for(let reloc of gcc_except_table.relocs){
                    if(reloc.name.tag===DebugRelocName.Section)unreachable();
                    let id=u32.try_from(reloc.name.id).unwrap();
                    if((id&1<<31)==0){
                        let func_ref=module.declare_func_in_data(FuncId.from_u32(id),data);
                        data.write_function_addr(reloc.offset,func_ref);
                    }else{
                        let gv=module.declare_data_in_data(DataId.from_u32(id&~(1<<31)),data);
                        data.write_data_addr(reloc.offset,gv,0n);
                    }
                }
                module.define_data(lsda,data).unwrap();
                fde.lsda=Some(address_for_data(lsda));
            }
            if(self.@cie_id===None)throw Error("missing CIE");
            self.@frame_table.add_fde(self.@cie_id,fde);
            break;
        }
        case UnwindInfo.WindowsX64:case UnwindInfo.WindowsArm64:break;
        default:unimplemented(info);
        }
    }
    @emit(product:ObjectProduct){
        let self=this;
        let eh_frame=EhFrame.from(WriterRelocate.new(self.endian));
        self.@frame_table.write_eh_frame(eh_frame).unwrap();
        if(eh_frame._0.writer.slice().length){
            let id=eh_frame.id();
            let section_id=WriteDebugInfo.add_debug_section(product,id,eh_frame._0.writer.into_vec());
            let section_map=new FxHashMap<SectionId,[object.write.SectionId,object.write.SymbolId]>();
            section_map.insert(id,section_id);
            let use_section_symbol=product.object.format()!=object.BinaryFormat.MachO;
            for(let reloc of eh_frame._0.relocs){
                WriteDebugInfo.add_debug_reloc(product,section_map,section_id,reloc,use_section_symbol);
            }
        }
    }
    @register_jit(@jit_module:cranelift_jit.JITModule,libunwind:Libunwind){
        let self=this;
        let frame=EhFrame.from(WriterRelocate.new(self.endian));
        self.@frame_table.write_eh_frame(frame).unwrap();
        if(!frame._0.writer.slice().length)return;
        let eh_frame=frame._0.relocate_for_jit(@jit_module);
        if(libunwind.abi!=="C"||typeof libunwind.__register_frame!=="function")throw Error("missing C frame registrar");
        let table=ManuallyDrop.new(eh_frame,[0,0,0,0]);
        libunwind.__register_frame(table.as_ptr());
    }
}`);
    item(`unsafe extern "C" { fn __register_frame(fde:*const u8); }`,
        `export interface Libunwind{readonly abi:"C";__register_frame(fde:Uint8Array):void;}`);
    need(c.symbolFormat.length===1&&stringToken(c.symbolFormat[0])==="DW.ref.{"+c.eh_personality[0]+"}","personality reference name");
    need(i===m.items.length,"extra frame items");
    distinct([c.EXCEPTION_HANDLER_CLEANUP[0],c.EXCEPTION_HANDLER_CATCH[0]]);
    distinct([c.add_function[0],c.emit[0],c.register_jit[0]]);
    const {api,emit,object,tables}=frameInputs(ctx,cfg);
    out.splice(m.header.length,0,`import {MachExceptionHandler,Endianness,UnwindInfo,CieId,EhFrame,FrameTable,Linkage,target_lexicon,Runtime,Context,Module,Signature,unwinding,Option,Some,None,bool,str,ManuallyDrop,unreachable,unimplemented,ret_start,unwrap} from "${api}";
import {DataId,ObjectProduct,FuncId,SectionId,object,FxHashMap,u32} from "${ctx.relative(object,"api")}";
import {Address,Encoding,Format,gimli,u64,Writer} from "@rc2ts/frame";
import {RunTimeEndian,cranelift_jit} from "@rc2ts/frame";
import {DebugRelocName,address_for_data,address_for_func,WriterRelocate} from "${emit}";
import {Action,ActionKind,ActionTable,CallSite,CallSiteTable,GccExceptTable,TypeInfoTable} from "${tables}";
import {WriteDebugInfo} from "${ctx.relative(object)}";`);
    return [...out,...m.footer].join("\n")+"\n";
}
