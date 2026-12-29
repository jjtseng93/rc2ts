import {sections,distinct} from "./expansion-bridge";
import {read,print,inside,type Captures} from "./choice-head";
import {need} from "./traversal-model";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {imageInputs} from "./image-inputs";

export function imageWriters(t:Row,get:()=>RecordIndex,cfg:ReadonlySet<string>){
    if(!["GdbJitImageRegistration","SinglePhaseWriter","define_function_with_control_plane","finalize_definitions"].every(k=>t.includes(k)))return;
    need(cfg.has("target_os=linux")&&cfg.has("feature=jit"),"module images require Linux JIT");
    const m=sections(t);
    read(m.imports,`use cranelift_codegen::Context;
use cranelift_codegen::control::ControlPlane;
use cranelift_codegen::ir::Signature;
use cranelift_codegen::isa::{TargetFrontendConfig, TargetIsa};
use cranelift_module::{
    DataDescription, DataId, FuncId, FuncOrDataId, Linkage, Module, ModuleDeclarations,
    ModuleReloc, ModuleResult,
};
use cranelift_object::{ObjectModule, ObjectProduct};
use wasmtime_internal_jit_debug::gdb_jit_int::GdbJitImageRegistration;

use crate::UnwindContext;`);
    const ctx=get(),out=[...m.header];
    let i=0,c:Captures={};
    function item(rust:string,ts:string){
        const d=m.items[i++];
        need(d,"image declaration");
        c=read(d.body,rust,c);
        out.push(...d.docs,...d.comments,print(c,ts));
    }
    item(`pub(crate) struct @UnwindModule<T> {
    pub(crate) module: T,
    @unwind_context: UnwindContext,
    @jit_debug_symbols: bool,
    @functions: Vec<(FuncId, usize)>,
    @data_objects: Vec<DataId>,
}`,`export class @UnwindModule<T extends Module>{
    private @functions:Vec<[FuncId,usize]>=[];
    private @data_objects:Vec<DataId>=[];
    constructor(readonly module:T,readonly @unwind_context:UnwindContext,readonly @jit_debug_symbols:bool){}`);
    item(`impl<T: Module> @UnwindModule<T> {
    pub(crate) fn new(
        mut module: T,
        @eh_personality: &str,
        @pic_eh_frame: bool,
        @_jit_debug_symbols: bool,
    ) -> Self {
        let @unwind_context = UnwindContext::new(&mut module, @eh_personality, @pic_eh_frame);
        @UnwindModule {
            module,
            @unwind_context,
            #[cfg(feature = "jit")]
            @jit_debug_symbols: @_jit_debug_symbols,
            #[cfg(feature = "jit")]
            @functions: vec![],
            #[cfg(feature = "jit")]
            @data_objects: vec![],
        }
    }
}`,`    static new<T extends Module>(module:T,@eh_personality:str,@pic_eh_frame:bool,@_jit_debug_symbols:bool,runtime:Runtime){
        let @unwind_context=UnwindContext.new(module,@eh_personality,@pic_eh_frame,runtime);
        return new @UnwindModule(module,@unwind_context,@_jit_debug_symbols)
    }`);
    item(`impl @UnwindModule<ObjectModule> {
    pub(crate) fn finish(self) -> ObjectProduct {
        let mut product = self.module.finish();
        self.@unwind_context.emit(&mut product);
        product
    }
}`,`    finish(this:@UnwindModule<ObjectModule>):ObjectProduct{
        let self=this;
        let product=self.module.finish();
        self.@unwind_context.emit(product);
        return product
    }`);
    {
        const d=m.items[i++];
        need(d,"module implementation");
        c=read(d.body,`impl<T: Module> Module for @UnwindModule<T> @@block`,c);
        const parts=sections(inside(c.block)).items;
        const own=parts.splice(-3);
        c=read(own.flatMap(d=>d.body),`
    fn define_function_with_control_plane(
        &mut self,
        func: FuncId,
        ctx: &mut Context,
        ctrl_plane: &mut ControlPlane,
    ) -> ModuleResult<()> {
        self.module.define_function_with_control_plane(func, ctx, ctrl_plane)?;
        self.@unwind_context.add_function(&mut self.module, func, ctx);
        if self.@jit_debug_symbols {
            self.@functions.push((func, ctx.compiled_code().unwrap().code_buffer().len()));
        }
        Ok(())
    }

    fn define_function_bytes(
        &mut self,
        _func_id: FuncId,
        _alignment: u64,
        _bytes: &[u8],
        _relocs: &[ModuleReloc],
    ) -> ModuleResult<()> {
        unimplemented!()
    }

    fn define_data(&mut self, data_id: DataId, data: &DataDescription) -> ModuleResult<()> {
        self.module.define_data(data_id, data)?;
        if self.@jit_debug_symbols {
            self.@data_objects.push(data_id);
        }
        Ok(())
    }
`,c);
        out.push(...d.docs,...d.comments);
        const rules=new Map<string,[string,string]>();
        rules.set("isa",[`fn isa(&self) -> &dyn TargetIsa {
        self.module.isa()
    }`,`    isa():TargetIsa{return this.module.isa()}`]);
        rules.set("declarations",[`fn declarations(&self) -> &ModuleDeclarations {
        self.module.declarations()
    }`,`    declarations():ModuleDeclarations{return this.module.declarations()}`]);
        rules.set("get_name",[`fn get_name(&self, @name: &str) -> Option<FuncOrDataId> {
        self.module.get_name(@name)
    }`,`    get_name(@name:str):Option<FuncOrDataId>{return this.module.get_name(@name)}`]);
        rules.set("target_config",[`fn target_config(&self) -> TargetFrontendConfig {
        self.module.target_config()
    }`,`    target_config():TargetFrontendConfig{return this.module.target_config()}`]);
        rules.set("declare_function",[`fn declare_function(
        &mut self,
        @name: &str,
        @linkage: Linkage,
        @signature: &Signature,
    ) -> ModuleResult<FuncId> {
        self.module.declare_function(@name, @linkage, @signature)
    }`,`    declare_function(@name:str,@linkage:Linkage,@signature:Signature):ModuleResult<FuncId>{
        return this.module.declare_function(@name,@linkage,@signature)
    }`]);
        rules.set("declare_anonymous_function",[`fn declare_anonymous_function(&mut self, @signature: &Signature) -> ModuleResult<FuncId> {
        self.module.declare_anonymous_function(@signature)
    }`,`    declare_anonymous_function(@signature:Signature):ModuleResult<FuncId>{
        return this.module.declare_anonymous_function(@signature)
    }`]);
        rules.set("declare_data",[`fn declare_data(
        &mut self,
        @name: &str,
        @linkage: Linkage,
        @writable: bool,
        @tls: bool,
    ) -> ModuleResult<DataId> {
        self.module.declare_data(@name, @linkage, @writable, @tls)
    }`,`    declare_data(@name:str,@linkage:Linkage,@writable:bool,@tls:bool):ModuleResult<DataId>{
        return this.module.declare_data(@name,@linkage,@writable,@tls)
    }`]);
        rules.set("declare_anonymous_data",[`fn declare_anonymous_data(&mut self, @writable: bool, @tls: bool) -> ModuleResult<DataId> {
        self.module.declare_anonymous_data(@writable, @tls)
    }`,`    declare_anonymous_data(@writable:bool,@tls:bool):ModuleResult<DataId>{
        return this.module.declare_anonymous_data(@writable,@tls)
    }`]);
        for(const part of parts){
            const name=part.body[1],rule=rules.get(name);
            need(rule,"unexpected forwarded method");
            rules.delete(name);
            out.push(print(read(part.body,rule[0]),rule[1]));
        }
        need(!rules.size,"missing forwarded methods");
        out.push(print(c,`    define_function_with_control_plane(func:FuncId,ctx:Context,ctrl_plane:ControlPlane):ModuleResult<void>{
        let self=this;
        let result=self.module.define_function_with_control_plane(func,ctx,ctrl_plane);
        if(result.is_err())return result;
        self.@unwind_context.add_function(self.module,func,ctx);
        if(self.@jit_debug_symbols){
            self.@functions.push([func,ctx.compiled_code().unwrap().code_buffer().length]);
        }
        return result
    }
    define_function_bytes(_func_id:FuncId,_alignment:u64,_bytes:Uint8Array,_relocs:ModuleReloc[]):ModuleResult<void>{
        throw Error("not implemented")
    }
    define_data(data_id:DataId,data:DataDescription):ModuleResult<void>{
        let self=this;
        let result=self.module.define_data(data_id,data);
        if(result.is_err())return result;
        if(self.@jit_debug_symbols){
            self.@data_objects.push(data_id);
        }
        return result
    }`));
    }
    item(`impl @UnwindModule<cranelift_jit::JITModule> {
    pub(crate) fn finalize_definitions(mut self) -> cranelift_jit::JITModule {
        use std::mem;

        self.module.finalize_definitions().unwrap();
        unsafe { self.@unwind_context.register_jit(&self.module) };

        if self.@jit_debug_symbols {
            let symbols = std::iter::chain(
                self.@functions.into_iter().map(|(func_id, size)| {
                    let name =
                        self.module.declarations().get_function_decl(func_id).linkage_name(func_id);
                    let addr =
                        self.module.get_finalized_function(func_id).expose_provenance() as u64;
                    (name, addr, size as u64, object::elf::STT_FUNC)
                }),
                self.@data_objects.into_iter().map(|data_id| {
                    let name =
                        self.module.declarations().get_data_decl(data_id).linkage_name(data_id);
                    let (addr, size) = self.module.get_finalized_data(data_id);
                    (name, addr.expose_provenance() as u64, size as u64, object::elf::STT_OBJECT)
                }),
            )
            .collect::<Vec<_>>();
            mem::forget(@gdbjit_register_syms(&symbols));
        }

        self.module
    }
}`,`    finalize_definitions(this:@UnwindModule<JITModule>,runtime:Runtime):JITModule{
        let self=this;
        self.module.finalize_definitions().unwrap();
        self.@unwind_context.register_jit(self.module,runtime);
        if(self.@jit_debug_symbols){
            let symbols:SymbolRow[]=[];
            for(let [func_id,size] of self.@functions){
                let name=self.module.declarations().get_function_decl(func_id).linkage_name(func_id);
                let addr=self.module.get_finalized_function(func_id);
                symbols.push([name,addr,BigInt(size),elf.STT_FUNC])
            }
            for(let data_id of self.@data_objects){
                let name=self.module.declarations().get_data_decl(data_id).linkage_name(data_id);
                let [addr,size]=self.module.get_finalized_data(data_id);
                symbols.push([name,addr,size,elf.STT_OBJECT])
            }
            mem.forget(@gdbjit_register_syms(symbols,runtime));
        }
        return self.module
    }
}`);
    item(`fn @gdbjit_register_syms(
    symbols: &[(std::borrow::Cow<'_, str>, u64, u64, object::elf::SymbolType)],
) -> GdbJitImageRegistration {
    use object::elf::{
        self, ELFOSABI_GNU, EM_X86_64, ET_EXEC, FileFlags, SymbolOther, SymbolSection,
    };
    use object::write::elf::{FileHeader, SectionHeader, SinglePhaseWriter, Sym};

    let mut @obj_data = vec![];
    let mut writer =
        SinglePhaseWriter::new_single_phase(object::Endianness::Little, true, &mut @obj_data);
    writer
        .write_file_header(&FileHeader {
            os_abi: ELFOSABI_GNU,
            abi_version: 1,
            e_type: ET_EXEC,
            e_machine: EM_X86_64,
            e_entry: 0,
            e_flags: FileFlags::default(),
        })
        .unwrap();
    let (@_phdr_offset, @_phdr_size) = writer.write_program_headers_placeholder(0);


    let @text_section_index = object::write::elf::SectionIndex(1);




    let @_symtab_offset = writer.write_null_symbol();
    for (i, (name, addr, size, type_)) in symbols.iter().enumerate() {
        let @name_id = writer.add_string(name.as_bytes());
        let section = Some(@text_section_index.0 + i as u32);
        writer.write_symbol(&Sym {
            st_name: writer.string_offset(Some(@name_id)),
            section,
            st_info: elf::SymbolInfo::new(elf::STB_LOCAL, *type_),
            st_other: SymbolOther::default(),
            st_shndx: SymbolSection::default(),
            st_value: *addr,
            st_size: *size,
        });
    }
    let @num_local_symtab = 1u32 + symbols.len() as u32;


    let (@_strtab_offset, @_strtab_size) = writer.write_strtab().unwrap();


    let @text_name_id = writer.add_section_name(b".text");
    writer.write_shstrtab().unwrap();


    writer.write_null_section_header();
    for (i, (_name, addr, size, _type)) in symbols.iter().enumerate() {
        let index = writer.write_section_header(&SectionHeader {
            sh_name: writer.section_name_offset(Some(@text_name_id)),
            sh_type: elf::SHT_NOBITS,
            sh_flags: elf::SHF_ALLOC | elf::SHF_EXECINSTR,
            sh_addr: *addr,
            sh_offset: 0,
            sh_size: *size,
            sh_link: 0,
            sh_info: 0,
            sh_addralign: 1,
            sh_entsize: 0,
        });
        debug_assert_eq!(index.0, @text_section_index.0 + i as u32);
    }
    writer.write_strtab_section_header();
    writer.write_symtab_section_header(@num_local_symtab);
    writer.write_shstrtab_section_header();

    let program_headers = [];
    let mut @header_buf = Vec::new();
    writer.write_headers_to(&mut @header_buf, &program_headers).unwrap();
    @obj_data[..@header_buf.len()].copy_from_slice(&@header_buf);

    GdbJitImageRegistration::register(@obj_data)
}`,`type SymbolRow=[str,u64,u64,elf.SymbolType];
function @gdbjit_register_syms(symbols:SymbolRow[],runtime:Runtime):GdbJitImageRegistration{
    const {ELFOSABI_GNU,EM_X86_64,ET_EXEC}=elf;
    const {SinglePhaseWriter,GdbJitImageRegistration}=runtime;
    let @obj_data=new ByteVec();
    let writer=SinglePhaseWriter.new_single_phase(elf.Endianness.Little,true,@obj_data);
    writer.write_file_header({
        os_abi:ELFOSABI_GNU,
        abi_version:1,
        e_type:ET_EXEC,
        e_machine:EM_X86_64,
        e_entry:0n,
        e_flags:FileFlags.default(),
    }).unwrap();
    let [@_phdr_offset,@_phdr_size]=writer.write_program_headers_placeholder(0);
    let @text_section_index=new elf.SectionIndex(1);
    let @_symtab_offset=writer.write_null_symbol();
    for(let [i,[name,addr,size,type_]] of symbols.entries()){
        let @name_id=writer.add_string(Buffer.from(name));
        let section=Some(offset(@text_section_index._0,i));
        writer.write_symbol({
            st_name:writer.string_offset(Some(@name_id)),
            section,
            st_info:elf.SymbolInfo.new(elf.STB_LOCAL,type_),
            st_other:SymbolOther.default(),
            st_shndx:SymbolSection.default(),
            st_value:addr,
            st_size:size,
        });
    }
    let @num_local_symtab=offset(1,symbols.length);
    let [@_strtab_offset,@_strtab_size]=writer.write_strtab().unwrap();
    let @text_name_id=writer.add_section_name(Buffer.from(".text"));
    writer.write_shstrtab().unwrap();
    writer.write_null_section_header();
    for(let [i,[_name,addr,size,_type]] of symbols.entries()){
        let index=writer.write_section_header({
            sh_name:writer.section_name_offset(Some(@text_name_id)),
            sh_type:elf.SHT_NOBITS,
            sh_flags:elf.SHF_ALLOC|elf.SHF_EXECINSTR,
            sh_addr:addr,
            sh_offset:0n,
            sh_size:size,
            sh_link:0,
            sh_info:0,
            sh_addralign:1n,
            sh_entsize:0n,
        });
        if(checks&&index._0!==offset(@text_section_index._0,i))throw Error("section index mismatch");
    }
    writer.write_strtab_section_header();
    writer.write_symtab_section_header(@num_local_symtab);
    writer.write_shstrtab_section_header();
    let program_headers:never[]=[];
    let @header_buf=new ByteVec();
    writer.write_headers_to(@header_buf,program_headers).unwrap();
    copy_from_slice(@obj_data,@header_buf);
    return GdbJitImageRegistration.register(@obj_data)
}`);
    need(i===m.items.length,"extra module declarations");
    distinct([c.unwind_context[0],c.jit_debug_symbols[0],c.functions[0],c.data_objects[0],"module"]);
    const {frame,api}=imageInputs(ctx,cfg);
    out.splice(m.header.length,0,`import {Context,ControlPlane,Signature,TargetFrontendConfig,TargetIsa,DataDescription,DataId,FuncId,FuncOrDataId,Linkage,Module,ModuleDeclarations,ModuleReloc,ModuleResult,ObjectModule,ObjectProduct,GdbJitImageRegistration,Runtime,JITModule,elf,FileFlags,SymbolOther,SymbolSection,Vec,str,bool,u64,usize,Option,Some,mem,checks,offset,ByteVec,copy_from_slice} from "${api}";
import {UnwindContext} from "${frame}";`);
    return [...out,...m.footer].join("\n")+"\n";
}
