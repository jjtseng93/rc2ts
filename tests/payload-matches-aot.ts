import {impl,EncodeCrossCrate} from "../output/rustc_attr_ir/src/encode_cross_crate";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind.variants";
import {AttributeKind as ParserAttributes} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import {Linkage} from "../output/rustc_attr_ir/src/data_structures.Linkage.enum";
import type {Span} from "../output/rustc_span/src/span_encoding.types";
import type {Symbol} from "../output/rustc_span/src/symbol.types";

// This input models the public method declared by the caller's dependency.
class LanguageItem {
  calls=0;
  constructor(readonly name:Symbol|null){}
  link_name(){this.calls++;return this.name;}
}

const span={} as Span;
const language=new LanguageItem("符號🦀");
const external=impl(AttributeKind.Lang(language,span));
console.log(external.encode_cross_crate()===EncodeCrossCrate.Yes,language.calls);
console.log(external.is_extern_indicator(),language.calls);
console.log(impl(AttributeKind.Lang(new LanguageItem(""),span)).is_extern_indicator(),
  impl(AttributeKind.Lang(new LanguageItem(null),span)).is_extern_indicator());
console.log(impl(AttributeKind.Linkage(Linkage.Internal,span)).is_extern_indicator(),
  impl(AttributeKind.Linkage(Linkage.External,span)).is_extern_indicator(),
  impl(AttributeKind.Linkage(Linkage.AvailableExternally,span)).is_extern_indicator(),
  impl(AttributeKind.Linkage(Linkage.WeakODR,span)).is_extern_indicator());
console.log(impl(AttributeKind.Cold).encode_cross_crate()===EncodeCrossCrate.No,
  impl(AttributeKind.AlwaysGca).encode_cross_crate()===EncodeCrossCrate.Yes,
  impl(ParserAttributes.AllowInternalUnsafe(span)).is_extern_indicator(),
  impl(AttributeKind.NoMangle(span)).is_extern_indicator(),
  impl(AttributeKind.ExportName({name:"語言項目🔗",span})).is_extern_indicator());
