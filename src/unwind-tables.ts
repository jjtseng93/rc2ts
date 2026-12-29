import {read,print,type Captures} from "./choice-head";
import {sections,distinct} from "./expansion-bridge";
import {gimliInputs} from "./gimli-inputs";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {stringToken} from "./record-code";

// The repeated encoded_size methods all use a length-only writer. Only
// write_eh_pointer can fail in this sink, so the corresponding unwrap
// must retain the panic boundary even though ? propagates by throw.
function measuring(arg="",ty=""){
    const parameter=arg?", "+arg+": "+ty:"",input=arg?", "+arg:"";
    const call="this.write(len.w"+input+")";
    return {
        rust:`fn encoded_size(&self${parameter})->u64{
            let mut len=@LenWriter(0);
            self.write(&mut len${input}).unwrap();
            len.0 as u64
        }`,
        ts:`encoded_size(${parameter.slice(2)}):u64{
        let len=new @LenWriter(0);
        ${ty==="Encoding"?"gimli.write.unwrap(()=>"+call+")":call};
        return u64(len._0);
    }`,
    };
}

export function unwindTables(t:Row,get:()=>RecordIndex){
    if(!["DW_EH_PE_omit","DW_EH_PE_uleb128","write_eh_pointer","uleb128_size"].every(word=>t.includes(word)))return;
    const m=sections(t);
    read(m.imports,`use gimli::write::{Address, Writer};
use gimli::{DW_EH_PE_omit, DW_EH_PE_uleb128, Encoding, LittleEndian};`);
    gimliInputs(get().scope);
    const out=[...m.header,`import {Address,Writer,Sink,DW_EH_PE_omit,DW_EH_PE_uleb128,Encoding,LittleEndian,gimli,Vec,Option,None,u64,i64,usize,assert} from "@rc2ts/gimli";`];
    let i=0,names:Captures={};
    function item(syntax:string){
        const d=m.items[i++];
        need(d,"writer declaration");
        names=read(d.body,syntax,names);
        out.push(...d.docs,...d.comments);
    }
    const count=measuring(),offset=measuring("action_table_offset","u64"),pointer=measuring("encoding","Encoding");

    item(`pub(super) struct @GccExceptTable {
    pub call_sites: @CallSiteTable,
    pub actions: @ActionTable,
    pub type_info: @TypeInfoTable,
}`);
    item(`impl @GccExceptTable {
    pub(super) fn write<W: Writer>(
        &self,
        w: &mut W,
        encoding: Encoding,
    ) -> gimli::write::Result<()> {
        w.write_u8(DW_EH_PE_omit.0)?;
        let type_info_padding = if self.type_info.type_info.is_empty() {
            w.write_u8(DW_EH_PE_omit.0)?;
            None
        } else {
            w.write_u8(self.type_info.ttype_encoding.0)?;
            let class_info_offset_field_offset = w.len() as u64;
            let class_info_offset_no_padding = self.call_sites.encoded_size()
                + self.actions.encoded_size()
                + self.type_info.encoded_size(encoding);
            let type_info_is_aligned = |type_info_padding: u64| {
                (class_info_offset_field_offset
                    + gimli::leb128::write::uleb128_size(
                        class_info_offset_no_padding + type_info_padding,
                    ) as u64
                    + self.call_sites.encoded_size()
                    + self.actions.encoded_size()
                    + type_info_padding)
                    .is_multiple_of(@@alignment)
            };
            let mut type_info_padding = 0;
            while !type_info_is_aligned(type_info_padding) {
                type_info_padding += 1;
            }
            w.write_uleb128(class_info_offset_no_padding + type_info_padding)?;
            Some(type_info_padding)
        };
        self.call_sites.write(w)?;
        self.actions.write(w)?;
        if let Some(type_info_padding) = type_info_padding {
            for _ in 0..type_info_padding {
                w.write_u8(0)?;
            }
            assert!(w.len().is_multiple_of(@@alignment), @@failure);
        } else {
            while !w.len().is_multiple_of(@@alignment) {
                w.write_u8(0)?;
            }
        }
        self.type_info.write(w, encoding)?;
        while !w.len().is_multiple_of(@@alignment) {
            w.write_u8(0)?;
        }
        Ok(())
    }
}`);
    const alignment=Number(names.alignment[0]),failure=stringToken(names.failure[0]);
    need(Number.isSafeInteger(alignment)&&alignment>0&&names.alignment.length===1&&
        failure!==undefined&&names.failure.length===1,"table alignment");
    out.push(print(names,`export class @GccExceptTable{
    constructor(public call_sites:@CallSiteTable,public actions:@ActionTable,public type_info:@TypeInfoTable){}
    write<W extends Writer>(w:W,encoding:Encoding):gimli.write.Result<void>{
        let self=this;
        w.write_u8(DW_EH_PE_omit._0);
        let type_info_padding:Option<u64>=None;
        if(!self.type_info.type_info.length){
            w.write_u8(DW_EH_PE_omit._0);
        }else{
            w.write_u8(self.type_info.ttype_encoding._0);
            let class_info_offset_field_offset=u64(w.len());
            let class_info_offset_no_padding=self.call_sites.encoded_size()+self.actions.encoded_size()+self.type_info.encoded_size(encoding);
            let type_info_is_aligned=(type_info_padding:u64)=>{
                return (class_info_offset_field_offset
                    +gimli.leb128.write.uleb128_size(class_info_offset_no_padding+type_info_padding)
                    +self.call_sites.encoded_size()
                    +self.actions.encoded_size()
                    +type_info_padding)%${alignment}n===0n;
            };
            type_info_padding=0n;
            while(!type_info_is_aligned(type_info_padding)){
                type_info_padding+=1n;
            }
            w.write_uleb128(class_info_offset_no_padding+type_info_padding);
        }
        self.call_sites.write(w);
        self.actions.write(w);
        if(type_info_padding!==None){
            for(let i=0n;i<type_info_padding;i++){
                w.write_u8(0);
            }
            assert(w.len()%${alignment}===0,`)+JSON.stringify(failure)+print(names,`);
        }else{
            while(w.len()%${alignment}!==0)w.write_u8(0);
        }
        self.type_info.write(w,encoding);
        while(w.len()%${alignment}!==0)w.write_u8(0);
    }
}`));
    item(`pub(super) struct @CallSiteTable(pub Vec<@CallSite>);`);
    item(`impl @CallSiteTable {
    ${count.rust}
    fn write<W: Writer>(&self, w: &mut W) -> gimli::write::Result<()> {
        let callsite_table_length = self.0.iter().map(|call_site| call_site.encoded_size()).sum();
        w.write_u8(DW_EH_PE_uleb128.0)?;
        w.write_uleb128(callsite_table_length)?;
        for call_site in &self.0 {
            call_site.write(w)?;
        }
        Ok(())
    }
}`);
    out.push(print(names,`export class @CallSiteTable{
    constructor(public _0:Vec<@CallSite>) {}
    ${count.ts}
    write<W extends Writer>(w:W):gimli.write.Result<void>{
        let self=this;
        let callsite_table_length=0n;
        for(let call_site of self._0)callsite_table_length+=call_site.encoded_size();
        w.write_u8(DW_EH_PE_uleb128._0);
        w.write_uleb128(callsite_table_length);
        for(let call_site of self._0)call_site.write(w);
    }
}`));
    item(`pub(super) struct @CallSite {
    pub @start: u64,
    pub length: u64,
    pub @landing: u64,
    pub action_entry: Option<@ActionOffset>,
}`);
    item(`impl @CallSite {
    ${count.rust}
    fn write<W: Writer>(&self, w: &mut W) -> gimli::write::Result<()> {
        w.write_uleb128(self.@start)?;
        w.write_uleb128(self.length)?;
        w.write_uleb128(self.@landing)?;
        w.write_uleb128(match self.action_entry {
            Some(action_offset) => action_offset.0 + 1,
            None => 0,
        })?;
        Ok(())
    }
}`);
    out.push(print(names,`export class @CallSite{
    constructor(public @start:u64,public length:u64,public @landing:u64,public action_entry:Option<@ActionOffset>) {}
    ${count.ts}
    write<W extends Writer>(w:W):gimli.write.Result<void>{
        let self=this;
        w.write_uleb128(self.@start);
        w.write_uleb128(self.length);
        w.write_uleb128(self.@landing);
        w.write_uleb128(self.action_entry?self.action_entry._0+1n:0n);
    }
}`));
    item(`pub(super) struct @ActionTable {
    actions: Vec<@Action>,
    encoded_length: u64,
}`);
    item(`impl @ActionTable {
    pub(super) fn new() -> @ActionTable {
        @ActionTable { actions: vec![], encoded_length: 0 }
    }
    pub(super) fn add(&mut self, action: @Action) -> @ActionOffset {
        let id = @ActionOffset(self.encoded_length);
        self.encoded_length += action.encoded_size(self.encoded_length);
        self.actions.push(action);
        id
    }
    ${count.rust}
    fn write<W: Writer>(&self, w: &mut W) -> gimli::write::Result<()> {
        let action_table_start = w.len() as u64;
        for action in &self.actions {
            action.write(w, w.len() as u64 - action_table_start)?;
        }
        Ok(())
    }
}`);
    out.push(print(names,`export class @ActionTable{
    private actions:Vec<@Action>=[];
    private encoded_length:u64=0n;
    static new():@ActionTable{return new @ActionTable();}
    add(action:@Action):@ActionOffset{
        let self=this;
        let id=new @ActionOffset(self.encoded_length);
        self.encoded_length+=action.encoded_size(self.encoded_length);
        self.actions.push(action);
        return id;
    }
    ${count.ts}
    write<W extends Writer>(w:W):gimli.write.Result<void>{
        let action_table_start=u64(w.len());
        for(let action of this.actions){
            action.write(w,u64(w.len())-action_table_start);
        }
    }
}`));
    item(`#[derive(Copy, Clone)]
pub(super) struct @ActionOffset(u64);`);
    out.push(print(names,`export class @ActionOffset{constructor(readonly _0:u64){}}`));
    item(`pub(super) struct @Action {
    pub(super) kind: @ActionKind,
    pub(super) next_action: Option<@ActionOffset>,
}`);
    item(`impl @Action {
    ${offset.rust}
    fn write<W: Writer>(&self, w: &mut W, action_table_offset: u64) -> gimli::write::Result<()> {
        let ttype_index = match self.kind {
            @ActionKind::Catch(type_info_id) => type_info_id.0 as i64 + 1,
        };
        w.write_sleb128(ttype_index)?;
        let action_offset_field_offset =
            action_table_offset + gimli::leb128::write::sleb128_size(ttype_index) as u64;
        w.write_sleb128(match self.next_action {
            Some(next_action_offset) => {
                next_action_offset.0 as i64 - action_offset_field_offset as i64
            }
            None => 0,
        })?;
        Ok(())
    }
}`);
    out.push(print(names,`export class @Action{
    constructor(public kind:@ActionKind,public next_action:Option<@ActionOffset>) {}
    ${offset.ts}
    write<W extends Writer>(w:W,action_table_offset:u64):gimli.write.Result<void>{
        let self=this;
        let ttype_index=i64(self.kind.Catch._0)+1n;
        w.write_sleb128(ttype_index);
        let action_offset_field_offset=action_table_offset+gimli.leb128.write.sleb128_size(ttype_index);
        w.write_sleb128(self.next_action?i64(self.next_action._0)-i64(action_offset_field_offset):0n);
    }
}`));
    item(`#[derive(Copy, Clone)]
pub(super) enum @ActionKind {
    Catch(@TypeInfoId),
}`);
    out.push(print(names,`export type @ActionKind={Catch:@TypeInfoId};
export const @ActionKind={Catch:(Catch:@TypeInfoId)=>({Catch})};`));
    item(`pub(super) struct @TypeInfoTable {
    ttype_encoding: gimli::DwEhPe,
    type_info: Vec<Address>,
}`);
    item(`impl @TypeInfoTable {
    pub(super) fn new(ttype_encoding: gimli::DwEhPe) -> @TypeInfoTable {
        @TypeInfoTable { ttype_encoding, type_info: vec![] }
    }
    pub(super) fn add(&mut self, type_info: Address) -> @TypeInfoId {
        let id = @TypeInfoId(self.type_info.len() as u64);
        self.type_info.push(type_info);
        id
    }
    ${pointer.rust}
    fn write<W: Writer>(&self, w: &mut W, encoding: Encoding) -> gimli::write::Result<()> {
        for &type_info in self.type_info.iter().rev() {
            w.write_eh_pointer(type_info, self.ttype_encoding, encoding.address_size)?;
        }
        Ok(())
    }
}`);
    out.push(print(names,`export class @TypeInfoTable{
    readonly type_info:Vec<Address>=[];
    private constructor(readonly ttype_encoding:gimli.DwEhPe){}
    static new(ttype_encoding:gimli.DwEhPe):@TypeInfoTable{
        return new @TypeInfoTable(ttype_encoding);
    }
    add(type_info:Address):@TypeInfoId{
        let self=this;
        let id=new @TypeInfoId(u64(self.type_info.length));
        self.type_info.push(type_info);
        return id;
    }
    ${pointer.ts}
    write<W extends Writer>(w:W,encoding:Encoding):gimli.write.Result<void>{
        let self=this;
        for(let type_info of self.type_info.toReversed()){
            w.write_eh_pointer(type_info,self.ttype_encoding,encoding.address_size);
        }
    }
}`));
    item(`#[derive(Copy, Clone)]
pub(super) struct @TypeInfoId(u64);`);
    out.push(print(names,`export class @TypeInfoId{constructor(readonly _0:u64){}}`));
    item(`struct @LenWriter(usize);`);
    item(`impl Writer for @LenWriter {
    type Endian = LittleEndian;
    fn endian(&self) -> LittleEndian {
        LittleEndian
    }
    fn len(&self) -> usize {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) -> gimli::write::Result<()> {
        self.0 += bytes.len();
        Ok(())
    }
    fn write_at(&mut self, offset: usize, bytes: &[u8]) -> gimli::write::Result<()> {
        assert!(offset + bytes.len() < self.0);
        Ok(())
    }
}
`);
    out.push(print(names,`class @LenWriter implements Sink{
    readonly w=Writer.measure(this);
    constructor(public _0:usize){}
    endian():LittleEndian{return LittleEndian;}
    len():usize{return this._0;}
    write(bytes:Uint8Array):gimli.write.Result<void>{
        this._0+=bytes.length;
    }
    write_at(offset:usize,bytes:Uint8Array):gimli.write.Result<void>{
        assert(offset+bytes.length<this._0);
    }
}`));
    need(i===m.items.length,"unwind table coverage");
    distinct([
        names.GccExceptTable[0], names.CallSiteTable[0], names.CallSite[0], names.ActionTable[0], names.ActionOffset[0], names.Action[0], names.ActionKind[0], names.TypeInfoTable[0], names.TypeInfoId[0], names.LenWriter[0],
        "Address","Writer","Sink","gimli","LittleEndian","Vec","Option","None","Encoding","usize","u64","i64",
        "DW_EH_PE_omit","DW_EH_PE_uleb128","assert",
    ]);
    distinct([names.start[0],names.landing[0],"action_entry","length","encoded_size","write","constructor"]);
    return [...out,...m.footer].join("\n")+"\n";
}
