import type {RecordIndex,RecordScope} from "./record-index";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {source,requireCode} from "./jit-lanes";
import {read} from "./choice-head";
import {matchArms} from "./fragment";
import {tags} from "./cranelift-factories";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {stringToken} from "./record-code";
import {checkSimilarity} from "./similarity";

function sectionNames(scope:RecordScope,required:string[]){
    const t=source(scope);
    const begin=requireCode(t,"pub enum SectionId{"),end=groupEnd(t,begin-1);
    const names=new Set(t.slice(begin,end-1).filter(k=>k!==","));
    const start=requireCode(t,"impl SectionId{pub fn name(self)->&'static str{match self{"),last=groupEnd(t,start-1);
    const arms=matchArms(t.slice(start,last-1)).map(({pattern,value})=>{
        const name=read(pattern,"SectionId::@name").name[0],text=stringToken(value[0]);
        need(names.delete(name)&&text!==undefined&&value.length===1,"section name");
        return "        case SectionId."+name+": return "+JSON.stringify(text)+";";
    });
    need(!names.size,"section name coverage");
    const ts=tags(scope,"SectionId",required)+`
export function section_name(self:SectionId):string{
        switch(self){
${arms.join("\n")}
            default:throw Error("unknown section");
        }
}
`;
    const rs=[...t.slice(begin-4,end),"impl SectionId{pub fn name(self)->&'static str{match self{",...t.slice(start,last),"} }"];
    checkSimilarity(scope.id,rs.join(" "),ts);
    return ts;
}

export function relocationInputs(ctx:RecordIndex,checked:boolean,ids:string[],mach:string,segment:string,frame:string,kind:string[],encoding:string){
    const s=ctx.scope;
    function dep(name:string,kind:string,registry="object-0.40.0"){
        const path=name.split("::"),b=s.find(path);
        need(b?.kind===kind&&b.name===path.at(-1)&&b.owner.registry===registry,"relocation import "+name);
        return b.owner;
    }
    const gimli=dep("SectionId","enum","gimli-0.33.0");
    const section=sectionNames(gimli,ids);
    const common=dep("SectionKind","enum"),write=dep("Relocation","struct");
    const types=[
        tags(dep("object::BinaryFormat","enum"),"BinaryFormat",[mach]),
        tags(common,"SectionKind",kind),
        tags(dep("RelocationEncoding","enum"),"RelocationEncoding",[encoding]),
        tags(dep("StandardSection","enum"),"StandardSection",[frame]),
        tags(dep("StandardSegment","enum"),"StandardSegment",[segment]),
    ];
    const flags=dep("RelocationFlags","enum");
    requireCode(source(flags),"pub enum RelocationFlags{Generic{kind:RelocationKind,encoding:RelocationEncoding,size:u8,},");
    types.push(tags(common,"RelocationKind",[]));
    for(const ordinal of ["SectionId","SymbolId"]){
        requireCode(source(dep("object::write::"+ordinal,"struct")),"pub struct "+ordinal+"(usize);");
    }
    const writer=source(write);
    for(const syntax of [
        "pub struct Relocation{pub offset:u64,pub symbol:SymbolId,pub addend:i64,pub flags:RelocationFlags,}",
        "pub fn format(&self)->BinaryFormat","pub fn segment_name(&self,segment:StandardSegment)->&'static [u8]",
        "pub fn section_mut(&mut self,section:SectionId)->&mut Section<'a>",
        "pub fn section_id(&mut self,section:StandardSection)->SectionId",
        "pub fn add_section(&mut self,segment:Vec<u8>,name:Vec<u8>,kind:SectionKind)->SectionId",
        "pub fn section_symbol(&mut self,section_id:SectionId)->SymbolId",
        "pub fn symbol_section_and_offset(&mut self,symbol_id:SymbolId)->Option<(SymbolId,u64)>",
        "pub fn add_relocation(&mut self,section:SectionId,relocation:Relocation)->Result<()>",
        "pub fn set_data<T>(&mut self,data:T,align:u64)where T:Into<Cow<'a,[u8]>>,",
    ])requireCode(writer,syntax);
    const product=source(dep("ObjectProduct","struct","cranelift-object-0.138.0"));
    requireCode(product,"pub struct ObjectProduct{pub object:Object<'static>,");
    for(const [id,name] of [["FuncId","function"],["DataId","data"]]){
        const module=source(dep(id,"struct","cranelift-module-0.138.0"));
        requireCode(module,"pub struct "+id+'(u32); entity_impl!('+id+',"'+id.toLowerCase()+'");');
        const ns=id==="FuncId"?"0":"1";
        requireCode(module,"impl From<"+id+"> for ModuleRelocTarget{fn from(id:"+id+")->Self{Self::User{namespace:"+ns+",index:id.0,}}}");
        requireCode(product,"pub fn "+name+"_symbol(&self,id:"+id+")->SymbolId");
    }
    dep("FxHashMap","type","rustc-hash-2.1.4");
    const owner=definition(s,"DebugReloc","struct","rustc_codegen_cranelift::debuginfo::emit");
    definition(s,"DebugRelocName","enum",owner.id);
    signature(owner,`pub(crate) struct DebugReloc{
        pub(crate) offset:u32,pub(crate) size:u8,pub(crate) name:DebugRelocName,
        pub(crate) addend:i64,pub(crate) kind:object::RelocationKind,
    }`);
    signature(owner,"pub(crate) enum DebugRelocName{Section(SectionId),Symbol(usize),}");
    need(owner.find(["SectionId"])?.owner.id===gimli.id&&owner.find(["object","RelocationKind"])?.owner.id===common.id,"debug relocation owner");
    return ctx.provide(s,"api",`import {IntegerOps} from "@rc2ts/relocation";
export {bytes,u32,u64,FxHashMap,type Vec,type bool} from "@rc2ts/relocation";
export type u8=number;
export const u8=new IntegerOps(${checked});
export const i64=new IntegerOps(${checked});
${types.join("\n")}
${section}
export enum DebugRelocName {Section,Symbol}
export type DebugName={tag:DebugRelocName.Section,id:SectionId}|{tag:DebugRelocName.Symbol,id:bigint};
export interface DebugReloc{
    offset:number;
    size:u8;
    name:DebugName;
    addend:bigint;
    kind:RelocationKind;
}
import Format=BinaryFormat;
export namespace object{
    export import BinaryFormat = Format;
    export namespace write{
        export class SectionId{constructor(readonly section:bigint){}}
        export class SymbolId{constructor(readonly symbol:bigint){}}
    }
}
export class DataId{
    private constructor(readonly data:number){}
    static from_u32(value:number){
        if((value>>>0)!==value||(${checked}&&value===0xffffffff))throw RangeError("invalid entity index");
        return new DataId(value);
    }
    as_u32(){return this.data;}
    into(){return {User:{namespace:1,index:this.data}};}
}
export class FuncId{
    private constructor(readonly func:number){}
    static from_u32(value:number){
        if((value>>>0)!==value||(${checked}&&value===0xffffffff))throw RangeError("invalid entity index");
        return new FuncId(value);
    }
    as_u32(){return this.func;}
    into(){return {User:{namespace:0,index:this.func}};}
}
type Id=object.write.SectionId;
type Sym=object.write.SymbolId;
type Generic={kind:RelocationKind,encoding:RelocationEncoding,size:u8};
export const RelocationFlags={
    Generic(fields:Generic){return {Generic:fields};}
};
export interface Relocation{
    offset:bigint;symbol:Sym;addend:bigint;flags:{Generic:Generic};
}
export interface ObjectWriter{
    format():BinaryFormat;
    segment_name(segment:StandardSegment):Uint8Array;
    section_id(section:StandardSection):Id;
    section_mut(id:Id):{set_data(data:Uint8Array,align:bigint):void};
    section_symbol(id:Id):Sym;
    add_section(segment:Uint8Array,name:Uint8Array,kind:SectionKind):Id;
    add_relocation(id:Id,relocation:Relocation):{unwrap():void};
    symbol_section_and_offset(id:Sym):{unwrap_or(other:[Sym,bigint]):[Sym,bigint]};
}
export interface ObjectProduct{
    object:ObjectWriter;
    function_symbol(id:FuncId):Sym;
    data_symbol(id:DataId):Sym;
}
`);
}
