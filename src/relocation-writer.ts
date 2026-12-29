import {sections,distinct} from "./expansion-bridge";
import {read,print} from "./choice-head";
import {stringToken} from "./record-code";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {relocationInputs} from "./relocation-inputs";

function number(row:Row){
    const x=Number(row[0]);
    need(row.length===1&&/^\d+$/.test(row[0])&&Number.isSafeInteger(x)&&x>0,"positive writer constant");
    return x;
}

export function relocationWriter(t:Row,get:()=>RecordIndex,checked:boolean){
    if(!["ObjectProduct","SectionId","RelocationFlags","section_symbol","add_relocation"].every(n=>t.includes(n)))return;
    const m=sections(t);
    read(m.imports,`use cranelift_module::{DataId, FuncId};
    use cranelift_object::ObjectProduct;
    use gimli::SectionId;
    use object::write::{Relocation, StandardSection, StandardSegment};
    use object::{RelocationEncoding, RelocationFlags, SectionKind};
    use rustc_data_structures::fx::FxHashMap;
    use crate::debuginfo::{DebugReloc, DebugRelocName};`);
    need(m.items.length===2,"writer trait and impl");
    const [trait,impl]=m.items;
    const a=read(trait.body,`pub(super) trait @trait {
        type SectionId: Copy;
        fn @add(&mut self, name: SectionId, data: Vec<u8>) -> Self::SectionId;
        fn @relocate(
            &mut self,
            @mapping: &FxHashMap<SectionId, Self::SectionId>,
            from: &Self::SectionId,
            reloc: &DebugReloc,
            @preferSection: bool,
        );
    }`);
    const b=read(impl.body,`impl @trait for ObjectProduct {
        type SectionId = (object::write::SectionId, object::write::SymbolId);
        fn @add(
            &mut self,
            id: SectionId,
            data: Vec<u8>,
        ) -> (object::write::SectionId, object::write::SymbolId) {
            let (section_id, align);
            if id == SectionId::@frame {
                section_id = self.object.section_id(StandardSection::@standard);
                align = @@frameAlign;
            } else {
                let name = if self.object.format() == object::BinaryFormat::@format {
                    id.name().replace('.', @@encodingPrefix)
                } else {
                    id.name().to_string()
                }
                .into_bytes();
                let segment = self.object.segment_name(StandardSegment::@segment).to_vec();
                section_id = self.object.add_section(
                    segment,
                    name,
                    if id == SectionId::@strings || id == SectionId::@lineStrings {
                        SectionKind::@stringKind
                    } else {
                        SectionKind::@otherKind
                    },
                );
                align = @@otherAlign;
            }
            self.object.section_mut(section_id).set_data(data, align);
            let symbol_id = self.object.section_symbol(section_id);
            (section_id, symbol_id)
        }
        fn @relocate(
            &mut self,
            @mapping: &FxHashMap<SectionId, Self::SectionId>,
            from: &Self::SectionId,
            reloc: &DebugReloc,
            @preferSection: bool,
        ) {
            let (symbol, symbol_offset) = match reloc.name {
                DebugRelocName::Section(id) => (@mapping.get(&id).unwrap().1, 0),
                DebugRelocName::Symbol(id) => {
                    let id = id.try_into().unwrap();
                    let symbol_id = if id & 1 << 31 == 0 {
                        self.function_symbol(FuncId::from_u32(id))
                    } else {
                        self.data_symbol(DataId::from_u32(id & !(1 << 31)))
                    };
                    if @preferSection {
                        self.object.symbol_section_and_offset(symbol_id).unwrap_or((symbol_id, 0))
                    } else {
                        (symbol_id, 0)
                    }
                }
            };
            self.object
                .add_relocation(
                    from.0,
                    Relocation {
                        offset: u64::from(reloc.offset),
                        symbol,
                        flags: RelocationFlags::Generic {
                            kind: reloc.kind,
                            encoding: RelocationEncoding::@encoding,
                            size: reloc.size * @@scale,
                        },
                        addend: i64::try_from(symbol_offset).unwrap() + reloc.addend,
                    },
                )
                .unwrap();
        }
    }`,a);
    distinct([b.trait[0],"Id","SectionId","ObjectProduct","Relocation","DebugReloc","StandardSegment",
        "StandardSection","RelocationEncoding","RelocationFlags","SectionKind","FxHashMap","DataId","FuncId","DebugRelocName",
        "Vec","bytes","u8","u32","u64","bool","i64","object"]);
    distinct([b.add[0],b.relocate[0]]);
    distinct([b.mapping[0],b.preferSection[0],"reloc","self","from","symbol","symbol_offset","id","symbol_id",
        "DebugRelocName","RelocationFlags","RelocationEncoding","u32","u64","DataId","FuncId","u8","i64"]);
    const frameAlign=number(b.frameAlign),otherAlign=number(b.otherAlign),scale=number(b.scale);
    const prefix=stringToken(b.encodingPrefix[0]);
    need(prefix!==undefined&&b.encodingPrefix.length===1&&scale<=255,"valid prefix and multiplier");
    const api=relocationInputs(get(),checked,[b.frame[0],b.strings[0],b.lineStrings[0]],b.format[0],b.segment[0],
        b.standard[0],[b.stringKind[0],b.otherKind[0]],b.encoding[0]);
    return [...m.header,`import {DataId,FuncId,ObjectProduct,SectionId,section_name,Relocation,StandardSection,StandardSegment,RelocationEncoding,RelocationFlags,SectionKind,FxHashMap,DebugReloc,DebugRelocName,object,Vec,u8,bool,bytes,u32,u64,i64} from "${api}";`,
        ...trait.docs,...trait.comments,print(b,`export interface @trait<Id>{
    @add(self:ObjectProduct,name:SectionId,data:Vec<u8>):Id;
    @relocate(self:ObjectProduct,@mapping:FxHashMap<SectionId,Id>,from:Id,reloc:DebugReloc,@preferSection:bool):void;
}`),
        ...impl.docs,...impl.comments,print(b,`type Id=[object.write.SectionId,object.write.SymbolId];
export const @trait:@trait<Id>={
    @add(
        self:ObjectProduct,
        id:SectionId,
        data:Vec<u8>,
    ):[object.write.SectionId,object.write.SymbolId]{
        let section_id,align;
        if(id==SectionId.@frame){
            section_id=self.object.section_id(StandardSection.@standard);
            align=${frameAlign}n;
        }else{
            let name=bytes(self.object.format()==object.BinaryFormat.@format?
                section_name(id).split(".").join(`)+JSON.stringify(prefix)+print(b,`):section_name(id).toString());
            let segment=self.object.segment_name(StandardSegment.@segment).slice();
            section_id=self.object.add_section(
                segment,
                name,
                id==SectionId.@strings||id==SectionId.@lineStrings?
                    SectionKind.@stringKind:SectionKind.@otherKind,
            );
            align=${otherAlign}n;
        }
        self.object.section_mut(section_id).set_data(data,align);
        let symbol_id=self.object.section_symbol(section_id);
        return [section_id,symbol_id];
    },
    @relocate(
        self:ObjectProduct,
        @mapping:FxHashMap<SectionId,Id>,
        from:Id,
        reloc:DebugReloc,
        @preferSection:bool,
    ){
        let symbol,symbol_offset;
        if(reloc.name.tag==DebugRelocName.Section){
            let id=reloc.name.id;
            symbol=@mapping.get(id).unwrap()[1];
            symbol_offset=0n;
        }else{
            let id=u32.try_from(reloc.name.id).unwrap();
            let symbol_id=(id&1<<31)==0?
                self.function_symbol(FuncId.from_u32(id)):
                self.data_symbol(DataId.from_u32(id&~(1<<31)));
            [symbol,symbol_offset]=@preferSection?
                self.object.symbol_section_and_offset(symbol_id).unwrap_or([symbol_id,0n]):
                [symbol_id,0n];
        }
        self.object.add_relocation(
            from[0],
            {
                offset:u64.from(reloc.offset),
                symbol,
                flags:RelocationFlags.Generic({
                    kind:reloc.kind,
                    encoding:RelocationEncoding.@encoding,
                    size:u8.mul(reloc.size,${scale}),
                }),
                addend:i64.add(i64.try_from(symbol_offset).unwrap(),reloc.addend),
            } satisfies Relocation,
        ).unwrap();
    }
}
`),...m.footer].join("\n");
}
